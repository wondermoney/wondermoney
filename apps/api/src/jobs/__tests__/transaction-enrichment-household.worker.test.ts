import { randomUUID } from 'node:crypto';

import { describe, expect, it, vi } from 'vitest';

import { addCategory, addMerchant, addPartner, addTransaction, type Household, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { pgBossJob } from '@app/__tests__/__helpers__/pgboss-job';
import { handleTransactionEnrichmentGptJob } from '@app/jobs/transaction-enrichment.worker';
import { AppuserTransactionCategory, Source } from '@entity/AppuserTransactionCategory';
import { Category } from '@entity/Category';
import { CategorizationConfidence, Transaction } from '@entity/Transaction';
import { TransactionEnrichment, TransactionEnrichmentStatus } from '@entity/TransactionEnrichment';
import { enqueueTransactionEnrichmentForTenant } from '@service/transaction-enrichment/transaction-enrichment-enqueue.service';
import { incrementMerchantCategoryStat } from '@service/transaction/merchant-category-stats.service';

const writeConfig = {
  dailyTenantBudget: 50,
  enabled: true,
  expirationSeconds: 300,
  mode: 'write' as const,
  modelVersion: 'test-model',
  promptVersion: 'transaction-enrichment-v1',
  retentionSeconds: 1209600,
  retryDelaySeconds: 60,
  retryLimit: 3,
  writeConfidenceThreshold: 0.7,
};

const logger = { info: vi.fn(), warn: vi.fn() };

const requestSuggestion = vi.fn();

const suggestionOf = (category: Category) => ({
  inputHash: 'a'.repeat(64),
  inputId: 'a'.repeat(64),
  modelVersion: writeConfig.modelVersion,
  promptVersion: writeConfig.promptVersion,
  result: { categorySuggestionKey: category.categoryKey, confidence: 0.95, inputId: 'a'.repeat(64), merchantSuggestion: null, reasonCode: 'category_suggested' },
  tokens: { completionTokens: 1, promptTokens: 1, totalTokens: 2 },
});

/**
 * Write-mode enrichment in a household: a category any member chose stands, whoever chose it,
 * and the model never adds a second one next to it.
 */
describe('transaction enrichment in a household', () => {
  const db = useTestDatabase();

  async function runEnrichment(household: Household, transaction: Transaction, suggested: Category, options: { whileThinking?: () => Promise<void> } = {}): Promise<TransactionEnrichment> {
    const em = db.em();
    const enrichment = em.create(TransactionEnrichment, { idempotencyKey: randomUUID(), inputHash: '', modelVersion: writeConfig.modelVersion, promptVersion: writeConfig.promptVersion, tenantKey: household.tenant, transactionKey: transaction }, { partial: true });
    await em.flush();
    requestSuggestion.mockReset().mockImplementation(async () => {
      await options.whileThinking?.();
      return suggestionOf(suggested);
    });
    const job = pgBossJob({ correlationId: 'corr', idempotencyKey: enrichment.idempotencyKey, modelVersion: writeConfig.modelVersion, promptVersion: writeConfig.promptVersion, transactionEnrichmentKey: enrichment.transactionEnrichmentKey }, { id: 'job-1' }) as Parameters<typeof handleTransactionEnrichmentGptJob>[0];
    await handleTransactionEnrichmentGptJob(job, { config: writeConfig, logger, requestSuggestion, reserveBudget: vi.fn().mockResolvedValue(true) });
    return db.em().findOneOrFail(TransactionEnrichment, { transactionEnrichmentKey: enrichment.transactionEnrichmentKey }, { filters: false });
  }

  /** The category keys the model was offered in the last run. */
  const offered = () => (requestSuggestion.mock.calls[0]?.[0] as { categories: { categoryKey: number }[] }).categories.map((category) => category.categoryKey);

  const deleteCategory = async (category: Category) => {
    await db.em().nativeUpdate(Category, { categoryKey: category.categoryKey }, { deletedAt: new Date() });
  };

  const stored = (transaction: Transaction) => db.em().findOneOrFail(Transaction, { transactionKey: transaction.transactionKey }, { filters: false });

  const liveAssignments = (transaction: Transaction) => db.em().find(AppuserTransactionCategory, { deletedAt: null, transactionKey: { transactionKey: transaction.transactionKey } }, { filters: false });

  it("keeps the category a partner chose on the owner's account, and adds none of its own", async () => {
    const em = db.em();
    const household = await seedHousehold(em);
    const partner = await addPartner(em, household);
    const dining = await addCategory(em, household, 'Dining');
    const groceries = await addCategory(em, household, 'Groceries');
    const payment = await addTransaction(em, household, { amount: -20, appuser: partner, category: dining, date: new Date('2026-11-02T12:00:00Z'), status: 'BOOKED' });

    const enrichment = await runEnrichment(household, payment, groceries);

    expect(enrichment.status).toBe(TransactionEnrichmentStatus.SHADOW);
    const assignments = await liveAssignments(payment);
    expect(assignments).toHaveLength(1);
    expect(assignments[0]).toMatchObject({ categoryKey: { categoryKey: dining.categoryKey }, source: Source.USER });
    expect(await db.em().findOneOrFail(Transaction, { transactionKey: payment.transactionKey }, { filters: false })).toMatchObject({ categorizationReason: null });
  });

  it('leaves a transaction a person categorized with high confidence alone, even with no single category on it', async () => {
    const em = db.em();
    const household = await seedHousehold(em);
    const groceries = await addCategory(em, household, 'Groceries');
    const payment = await addTransaction(em, household, { amount: -20, date: new Date('2026-11-02T12:00:00Z'), status: 'BOOKED' });
    payment.categorizationConfidence = CategorizationConfidence.HIGH;
    payment.categorizationReason = 'user_edit';
    await em.flush();

    const enrichment = await runEnrichment(household, payment, groceries);

    expect(enrichment.status).toBe(TransactionEnrichmentStatus.SHADOW);
    expect(await liveAssignments(payment)).toHaveLength(0);
  });

  it('applies a confident suggestion to a transaction nobody categorized', async () => {
    const em = db.em();
    const household = await seedHousehold(em);
    await addPartner(em, household);
    const groceries = await addCategory(em, household, 'Groceries');
    const payment = await addTransaction(em, household, { amount: -20, date: new Date('2026-11-02T12:00:00Z'), status: 'BOOKED' });

    const enrichment = await runEnrichment(household, payment, groceries);

    expect(enrichment.status).toBe(TransactionEnrichmentStatus.COMPLETED);
    const assignments = await liveAssignments(payment);
    expect(assignments).toHaveLength(1);
    expect(assignments[0]).toMatchObject({ appuserKey: { appuserKey: household.appuser.appuserKey }, categoryKey: { categoryKey: groceries.categoryKey }, source: Source.OPENAI });
  });

  /** A member's votes for each category, enough of them for the model to be offered only those. */
  async function voteFor(household: Household, categories: Category[]): Promise<void> {
    const em = db.em();
    for (const category of categories) {
      const merchant = await addMerchant(em, household, `Shop ${category.name}`);
      await incrementMerchantCategoryStat(em, merchant, category, household.appuser);
    }
  }

  async function seedPurchase() {
    const em = db.em();
    const household = await seedHousehold(em);
    const [groceries, trip, dining, rent] = [await addCategory(em, household, 'Groceries'), await addCategory(em, household, 'Old trip'), await addCategory(em, household, 'Dining'), await addCategory(em, household, 'Rent')];
    const payment = await addTransaction(em, household, { amount: -20, date: new Date('2026-11-02T12:00:00Z'), merchant: await addMerchant(em, household, 'Hotel Sol'), status: 'BOOKED' });
    payment.categorizationConfidence = CategorizationConfidence.NONE;
    await em.flush();
    return { dining, em, groceries, household, payment, rent, trip };
  }

  it('offers the model the live categories the member uses, not a deleted one they once used', async () => {
    const { dining, groceries, household, payment, rent, trip } = await seedPurchase();
    await voteFor(household, [groceries, trip, dining, rent]);
    await deleteCategory(trip);

    await runEnrichment(household, payment, groceries);

    expect(offered().sort((a, b) => a - b)).toEqual([groceries.categoryKey, dining.categoryKey, rent.categoryKey]);
  });

  it("offers every live category of the household, and no other household's, when too few of those used are left", async () => {
    const { dining, em, groceries, household, payment, rent, trip } = await seedPurchase();
    const other = await seedHousehold(em);
    const theirs = await addCategory(em, other, 'Theirs');
    await voteFor(household, [groceries, trip, dining, theirs]);
    await deleteCategory(trip);

    await runEnrichment(household, payment, groceries);

    expect(offered().sort((a, b) => a - b)).toEqual([groceries.categoryKey, dining.categoryKey, rent.categoryKey]);
  });

  it('writes nothing when the category was deleted while the model was thinking, and queues the row once more', async () => {
    const { groceries, household, payment, trip } = await seedPurchase();

    const enrichment = await runEnrichment(household, payment, trip, { whileThinking: () => deleteCategory(trip) });

    expect(enrichment).toMatchObject({ eligibilityReason: 'category_unavailable', status: TransactionEnrichmentStatus.SKIPPED, totalTokens: 2 });
    expect(await liveAssignments(payment)).toHaveLength(0);
    expect(await stored(payment)).toMatchObject({ categorizationConfidence: CategorizationConfidence.NONE, categorizationReason: null });

    const queue = async () => {
      const send = vi.fn().mockResolvedValue('job-id');
      await enqueueTransactionEnrichmentForTenant(household.tenant.tenantKey, 'account-initial-sync', { config: writeConfig, em: db.em(), enqueue: { send, sendAfter: vi.fn() }, logger });
      return send.mock.calls.length;
    };
    expect(await queue()).toBe(1);
    expect(await queue()).toBe(0);

    await runEnrichment(household, payment, groceries);
    expect(await liveAssignments(payment)).toMatchObject([{ categoryKey: { categoryKey: groceries.categoryKey } }]);
  });

  it("never writes another household's category", async () => {
    const { em, household, payment } = await seedPurchase();
    const theirs = await addCategory(em, await seedHousehold(em), 'Theirs');

    await runEnrichment(household, payment, theirs);

    expect(await liveAssignments(payment)).toHaveLength(0);
  });

  it('leaves the transaction as it was when the category cannot be stored', async () => {
    const { em, groceries, household, payment } = await seedPurchase();
    // The person once had this category here and removed it: the removed row still holds its place.
    em.create(AppuserTransactionCategory, { appuserKey: household.appuser, categoryKey: groceries, deletedAt: new Date(), source: Source.USER, transactionKey: payment }, { partial: true });
    await em.flush();

    const enrichment = await runEnrichment(household, payment, groceries);

    expect(enrichment.status).toBe(TransactionEnrichmentStatus.FAILED);
    expect(await liveAssignments(payment)).toHaveLength(0);
    expect(await stored(payment)).toMatchObject({ categorizationConfidence: CategorizationConfidence.NONE, categorizationReason: null });
  });
});

describe.runIf(process.env['TEST_POSTGRES_URL'])('transaction enrichment and a category being deleted at that moment', () => {
  const db = useTestDatabase({ postgresUrl: process.env['TEST_POSTGRES_URL'] });

  it('waits for the deletion and then writes nothing', async () => {
    const em = db.em();
    const household = await seedHousehold(em);
    const trip = await addCategory(em, household, 'Old trip');
    const payment = await addTransaction(em, household, { amount: -20, date: new Date('2026-11-02T12:00:00Z'), status: 'BOOKED' });
    const enrichment = em.create(TransactionEnrichment, { idempotencyKey: 'idem', inputHash: '', modelVersion: writeConfig.modelVersion, promptVersion: writeConfig.promptVersion, tenantKey: household.tenant, transactionKey: payment }, { partial: true });
    await em.flush();
    const job = pgBossJob({ correlationId: 'corr', idempotencyKey: 'idem', modelVersion: writeConfig.modelVersion, promptVersion: writeConfig.promptVersion, transactionEnrichmentKey: enrichment.transactionEnrichmentKey }, { id: 'job-1' }) as Parameters<typeof handleTransactionEnrichmentGptJob>[0];

    // The deletion has written its row but not committed when the model answers.
    let run: Promise<boolean> | undefined;
    await db.em().transactional(async (deletion) => {
      await deletion.nativeUpdate(Category, { categoryKey: trip.categoryKey }, { deletedAt: new Date() });
      run = handleTransactionEnrichmentGptJob(job, { config: writeConfig, logger, requestSuggestion: vi.fn().mockResolvedValue(suggestionOf(trip)), reserveBudget: vi.fn().mockResolvedValue(true) });
      await vi.waitFor(async () => {
        const [row] = await db.em().getConnection().execute<{ waiting: number }[]>('select count(*)::int as waiting from pg_locks where not granted and database = (select oid from pg_database where datname = current_database()) or (not granted and database is null)');
        expect(row?.waiting).toBeGreaterThan(0);
      }, { interval: 20, timeout: 5000 });
    });
    await run;

    expect(await db.em().count(AppuserTransactionCategory, { transactionKey: { transactionKey: payment.transactionKey } }, { filters: false })).toBe(0);
    expect(await db.em().findOneOrFail(TransactionEnrichment, { transactionEnrichmentKey: enrichment.transactionEnrichmentKey }, { filters: false })).toMatchObject({ eligibilityReason: 'category_unavailable', status: TransactionEnrichmentStatus.SKIPPED });
  });
});
