import { randomUUID } from 'node:crypto';

import { LockMode, RequestContext } from '@mikro-orm/core';
import type { EntityManager } from '@mikro-orm/postgresql';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('@service/auth/better-auth', async () => (await import('@app/__tests__/__helpers__/auth-session-double')).mockAuthSession());

import { addAccount, addCategory, addMerchant, addPartner, addTransaction, type Household, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { pgBossJob } from '@app/__tests__/__helpers__/pgboss-job';
import { tenantHttp } from '@app/__tests__/__helpers__/tenant-http';
import { DI } from '@app/database/di';
import { handleTransactionEnrichmentGptJob } from '@app/jobs/transaction-enrichment.worker';
import { Appuser } from '@entity/Appuser';
import { AppuserTransactionCategory, Source } from '@entity/AppuserTransactionCategory';
import { Category } from '@entity/Category';
import { Rule, RuleMatchMode } from '@entity/Rule';
import { CategorizationConfidence, Transaction } from '@entity/Transaction';
import { TransactionAuditActorType } from '@entity/TransactionAuditLog';
import { TransactionEnrichment, TransactionEnrichmentStatus } from '@entity/TransactionEnrichment';
import { TransactionType } from '@entity/TransactionType';
import categoryRoutes from '@route/category';
import { applyRulesToTransactions } from '@service/rules/rule-application.service';
import { enqueueTransactionEnrichmentForTenant } from '@service/transaction-enrichment/transaction-enrichment-enqueue.service';
import { incrementMerchantCategoryStat } from '@service/transaction/merchant-category-stats.service';
import { setTransactionSplits } from '@service/transaction/transaction-split.service';
import { reconcileTransfers } from '@service/transaction/transfer-matching.service';
import { applyUserCategorization } from '@service/transaction/user-categorization.service';
import { getRef } from '@utils/em-helpers';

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
  result: { categorySuggestionKey: category.categoryKey, confidence: 0.95, inputId: 'a'.repeat(64), merchantSuggestion: null, reasonCode: 'category_suggested' as const },
  tokens: { completionTokens: 1, promptTokens: 1, totalTokens: 2 },
});

/**
 * Write-mode enrichment in a household: a category any member chose stands, whoever chose it,
 * and the model never adds a second one next to it.
 */
describe('transaction enrichment in a household', () => {
  // The migrations' schema: it has the unique index on live idempotency keys the entities don't declare.
  const db = useTestDatabase({ schema: 'migrations' });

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

  it('writes nothing when the category was deleted while the model was thinking, and leaves the row for another try', async () => {
    const { household, payment, trip } = await seedPurchase();

    const enrichment = await runEnrichment(household, payment, trip, { whileThinking: () => deleteCategory(trip) });

    expect(enrichment).toMatchObject({ eligibilityReason: 'category_unavailable', status: TransactionEnrichmentStatus.SKIPPED, totalTokens: 2 });
    expect(await liveAssignments(payment)).toHaveLength(0);
    expect(await stored(payment)).toMatchObject({ categorizationConfidence: CategorizationConfidence.NONE, categorizationReason: null });
  });

  it('queues such a row once more with the newer purchases, for one more unit of the budget, and keeps what the first try cost', async () => {
    const { em, groceries, household, payment, trip } = await seedPurchase();
    const jobs: unknown[] = [];
    const ingest = async () => {
      jobs.length = 0;
      const send = vi.fn((_queue: string, data: unknown) => Promise.resolve(String(jobs.push(data))));
      await enqueueTransactionEnrichmentForTenant(household.tenant.tenantKey, 'account-initial-sync', { config: writeConfig, em: db.em(), enqueue: { send, sendAfter: vi.fn() }, logger });
      return jobs.length;
    };
    const work = (suggested: Category, whileThinking?: () => Promise<void>) =>
      handleTransactionEnrichmentGptJob(pgBossJob(jobs[0], { id: 'job-1' }) as Parameters<typeof handleTransactionEnrichmentGptJob>[0], {
        config: writeConfig,
        logger,
        requestSuggestion: async () => {
          await whileThinking?.();
          return suggestionOf(suggested);
        },
      });
    const reserved = async () => (await db.em().getConnection().execute<{ reserved: number }[]>('select sum(reserved_count)::int as reserved from transaction_enrichment_budget'))[0]?.reserved;

    expect(await ingest()).toBe(1);
    await work(trip, () => deleteCategory(trip));
    expect(await reserved()).toBe(1);

    for (const name of ['Cafe Central', 'Livraria']) {
      const purchase = await addTransaction(em, household, { amount: -5, date: new Date('2026-12-02T12:00:00Z'), merchant: await addMerchant(em, household, name), status: 'BOOKED' });
      purchase.categorizationConfidence = CategorizationConfidence.NONE;
    }
    await em.flush();
    expect(await ingest()).toBe(3);
    await work(groceries);

    expect(await reserved()).toBe(2);
    expect(await liveAssignments(payment)).toMatchObject([{ categoryKey: { categoryKey: groceries.categoryKey } }]);
    const tries = await db.em().find(TransactionEnrichment, { transactionKey: { transactionKey: payment.transactionKey } }, { orderBy: { transactionEnrichmentKey: 'asc' } });
    expect(tries).toMatchObject([
      { deletedAt: expect.any(Date), eligibilityReason: 'category_unavailable', totalTokens: 2 },
      { attemptCount: 1, deletedAt: null, eligibilityReason: 'applied', status: TransactionEnrichmentStatus.COMPLETED, totalTokens: 2 },
    ]);
    expect(await ingest()).toBe(0);
  });

  /** A change someone makes to the payment while the model is thinking. */
  const meanwhile: Record<string, (household: Household, payment: Transaction) => Promise<unknown>> = {
    'deleted it': (_household, payment) => change(payment, { deletedAt: new Date() }),
    'hid it': (_household, payment) => change(payment, { hidden: true }),
    'marked it reviewed without a category': (_household, payment) => change(payment, { reviewed: true }),
    'renamed it to a transfer': (_household, payment) => change(payment, { description: 'MB WAY Ana' }),
    'split it, its largest line without a category': async (household, payment) => {
      const dining = await db.em().findOneOrFail(Category, { name: 'Dining' });
      await setTransactionSplits(db.em(), { appuserKey: household.appuser.appuserKey, tenantKey: household.tenant.tenantKey }, payment.transactionKey, [{ amount: -15, categoryKey: null }, { amount: -5, categoryKey: dining.categoryKey }]);
    },
  };
  const change = (payment: Transaction, data: Partial<Transaction>) => db.em().nativeUpdate(Transaction, { transactionKey: payment.transactionKey }, data);

  it.each(Object.keys(meanwhile))('leaves the transaction alone when someone %s while the model was thinking', async (name) => {
    const { groceries, household, payment } = await seedPurchase();
    let before: Transaction | undefined;

    const enrichment = await runEnrichment(household, payment, groceries, {
      whileThinking: async () => {
        await meanwhile[name]?.(household, payment);
        before = await stored(payment);
      },
    });

    // What the model answered, and cost, is still recorded.
    expect(enrichment).toMatchObject({ categorySuggestionKey: { categoryKey: groceries.categoryKey }, confidence: 0.95, status: TransactionEnrichmentStatus.SHADOW, totalTokens: 2 });
    expect(await liveAssignments(payment)).toHaveLength(0);
    const { categorizationConfidence, categorizationReason, deletedAt, description, hidden, reviewed } = await stored(payment);
    expect({ categorizationConfidence, categorizationReason, deletedAt, description, hidden, reviewed }).toEqual({
      categorizationConfidence: before?.categorizationConfidence,
      categorizationReason: before?.categorizationReason,
      deletedAt: before?.deletedAt,
      description: before?.description,
      hidden: before?.hidden,
      reviewed: before?.reviewed,
    });
  });

  it('applies a suggestion to a row marked reviewed before the model was asked, and puts it back in the review inbox', async () => {
    const { groceries, household, payment } = await seedPurchase();
    await change(payment, { reviewed: true });

    const enrichment = await runEnrichment(household, payment, groceries);

    expect(enrichment.status).toBe(TransactionEnrichmentStatus.COMPLETED);
    expect(await liveAssignments(payment)).toMatchObject([{ categoryKey: { categoryKey: groceries.categoryKey } }]);
    expect(await stored(payment)).toMatchObject({ categorizationReason: 'ai_suggested', reviewed: false });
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

    expect(enrichment).toMatchObject({ eligibilityReason: null, status: TransactionEnrichmentStatus.FAILED, totalTokens: 2 });
    expect(await liveAssignments(payment)).toHaveLength(0);
    expect(await stored(payment)).toMatchObject({ categorizationConfidence: CategorizationConfidence.NONE, categorizationReason: null });
  });
});

describe.runIf(process.env['TEST_POSTGRES_URL'])('transaction enrichment beside other sessions', () => {
  const db = useTestDatabase({ postgresUrl: process.env['TEST_POSTGRES_URL'], schema: 'migrations' });
  const http = tenantHttp('/v1/category', categoryRoutes);

  async function seedJob(household: Household, payment: Transaction) {
    const em = db.em();
    const enrichment = em.create(TransactionEnrichment, { idempotencyKey: randomUUID(), inputHash: '', modelVersion: writeConfig.modelVersion, promptVersion: writeConfig.promptVersion, tenantKey: household.tenant, transactionKey: payment }, { partial: true });
    await em.flush();
    return enrichment;
  }

  /** The worker on its own session, as the worker process runs it. */
  const runJob = ({ idempotencyKey, transactionEnrichmentKey }: TransactionEnrichment, suggested: Category) => {
    const job = pgBossJob({ correlationId: 'corr', idempotencyKey, modelVersion: writeConfig.modelVersion, promptVersion: writeConfig.promptVersion, transactionEnrichmentKey }, { id: 'job-1' }) as Parameters<typeof handleTransactionEnrichmentGptJob>[0];
    return RequestContext.create(db.orm.em, () => handleTransactionEnrichmentGptJob(job, { config: writeConfig, logger, requestSuggestion: () => Promise.resolve(suggestionOf(suggested)), reserveBudget: () => Promise.resolve(true) }));
  };

  const storedEnrichment = ({ transactionEnrichmentKey }: TransactionEnrichment) => db.em().findOneOrFail(TransactionEnrichment, { transactionEnrichmentKey }, { filters: false });
  const assignments = (payment: Transaction) => db.em().find(AppuserTransactionCategory, { deletedAt: null, transactionKey: { transactionKey: payment.transactionKey } }, { filters: false });

  /** Resolves once another session of this database waits for a lock. */
  const someoneWaits = () => vi.waitFor(async () => {
    const [row] = await db.em().getConnection().execute<{ waiting: number }[]>("select count(*)::int as waiting from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'");
    expect(row?.waiting).toBeGreaterThan(0);
  }, { interval: 20, timeout: 5000 });

  beforeEach(() => {
    DI.em = db.orm.em;
  });

  /**
   * Runs the job against a change another session has written but not yet committed. The job starts
   * outside that session's transaction: MikroORM would otherwise run it inside it.
   */
  async function whileUncommitted(change: (tx: EntityManager) => Promise<unknown>, job: () => Promise<unknown>): Promise<void> {
    const written = Promise.withResolvers<undefined>();
    const commit = Promise.withResolvers<undefined>();
    const session = db.em().transactional(async (tx) => {
      await change(tx);
      written.resolve(undefined);
      await commit.promise;
    });
    await Promise.race([written.promise, session]);
    const run = job();
    try {
      await someoneWaits();
    } finally {
      commit.resolve(undefined);
      await Promise.all([session, run]);
    }
  }

  async function seedPayment(description = 'Hotel Sol') {
    const em = db.em();
    const household = await seedHousehold(em);
    const payment = await addTransaction(em, household, { amount: -20, date: new Date('2026-11-02T12:00:00Z'), merchant: await addMerchant(em, household, description), status: 'BOOKED' });
    payment.categorizationConfidence = CategorizationConfidence.NONE;
    await em.flush();
    return { em, household, payment };
  }

  it('waits for a deletion of the category in progress and then writes nothing', async () => {
    const { em, household, payment } = await seedPayment();
    const trip = await addCategory(em, household, 'Old trip');
    const enrichment = await seedJob(household, payment);

    await whileUncommitted((deletion) => deletion.nativeUpdate(Category, { categoryKey: trip.categoryKey }, { deletedAt: new Date() }), () => runJob(enrichment, trip));

    expect(await assignments(payment)).toHaveLength(0);
    expect(await storedEnrichment(enrichment)).toMatchObject({ eligibilityReason: 'category_unavailable', status: TransactionEnrichmentStatus.SKIPPED });
  });

  it("waits for a partner's choice in progress and then leaves it as the only one", async () => {
    const { em, household, payment } = await seedPayment();
    const partner = await addPartner(em, household);
    const [dining, groceries] = [await addCategory(em, household, 'Dining'), await addCategory(em, household, 'Groceries')];
    const enrichment = await seedJob(household, payment);

    await whileUncommitted(async (choice) => {
      const transactions = await choice.find(Transaction, { transactionKey: payment.transactionKey }, { populate: ['appuserTransactionCategories.categoryKey', 'transactionMerchantKey'] });
      await applyUserCategorization(choice, { actor: partner, category: await choice.findOneOrFail(Category, { categoryKey: dining.categoryKey }), transactions });
    }, () => runJob(enrichment, groceries));

    expect(await assignments(payment)).toMatchObject([{ appuserKey: { appuserKey: partner.appuserKey }, categoryKey: { categoryKey: dining.categoryKey }, source: Source.USER }]);
    expect(await db.em().findOneOrFail(Transaction, { transactionKey: payment.transactionKey })).toMatchObject({ categorizationConfidence: CategorizationConfidence.HIGH, categorizationReason: 'user_edit' });
    expect(await storedEnrichment(enrichment)).toMatchObject({ status: TransactionEnrichmentStatus.SHADOW });
  });

  it("lets a person's choice wait for the AI's write in progress and replace it", async () => {
    const { em, household, payment } = await seedPayment();
    const [dining, groceries] = [await addCategory(em, household, 'Dining'), await addCategory(em, household, 'Groceries')];
    const loaded = db.em();
    const transactions = await loaded.find(Transaction, { transactionKey: payment.transactionKey }, { populate: ['appuserTransactionCategories.categoryKey', 'transactionMerchantKey'] });

    await whileUncommitted(async (ai) => {
      const row = await ai.findOneOrFail(Transaction, { transactionKey: payment.transactionKey }, { lockMode: LockMode.PESSIMISTIC_WRITE });
      ai.create(AppuserTransactionCategory, { appuserKey: getRef(ai, Appuser, household.appuser.appuserKey), categoryKey: getRef(ai, Category, groceries.categoryKey), source: Source.OPENAI, transactionKey: row }, { partial: true });
      await ai.flush();
    }, async () => applyUserCategorization(loaded, { actor: household.appuser, category: await loaded.findOneOrFail(Category, { categoryKey: dining.categoryKey }), transactions }));

    expect(await assignments(payment)).toMatchObject([{ categoryKey: { categoryKey: dining.categoryKey } }]);
  });

  it('never deadlocks with a category deletion, the rules, transfer matching and a person categorizing the same rows', async () => {
    const em = db.em();
    const household = await seedHousehold(em);
    const savings = await addAccount(em, household, { name: 'Savings' });
    const keep = await addCategory(em, household, 'Keep');
    const merchant = await addMerchant(em, household, 'Hotel Sol');
    const types = ['DEPOSIT', 'PAYMENT', 'TRANSFER_IN', 'TRANSFER_OUT'].map((name) => em.create(TransactionType, { displayName: name, name }, { partial: true }));
    const [deposit, paid] = types;
    em.create(Rule, { actions: [{ categoryId: keep.categoryKey, type: 'set_category' }], active: true, conditions: [{ field: 'merchant', operator: 'equals', value: 'Hotel Sol' }], match: RuleMatchMode.ALL, name: 'Rule', ownerAppuserKey: household.appuser, position: 0, stopProcessing: false, tenantKey: household.tenant, version: 1 }, { partial: true });
    await em.flush();
    const { tenantKey } = household.tenant;
    const deadlocks = async () => {
      // The counters are reported when a session goes idle: give them a moment.
      await new Promise((resolve) => setTimeout(resolve, 1200));
      return (await db.em().getConnection().execute<{ deadlocks: number }[]>('select deadlocks::int as deadlocks from pg_stat_database where datname = current_database()'))[0]?.deadlocks;
    };

    for (let round = 0; round < 15; round += 1) {
      const doomed = await addCategory(em, household, `Doomed ${round}`);
      const date = new Date(Date.UTC(2026, 0, 1 + round * 7));
      const rows: Transaction[] = [];
      for (let index = 0; index < 4; index += 1) {
        const row = await addTransaction(em, household, { amount: -(20 + index), date, enableBankingTransactionId: `out-${round}-${index}`, merchant, status: 'BOOKED', type: paid });
        row.categorizationConfidence = CategorizationConfidence.NONE;
        rows.push(row);
        await addTransaction(em, household, { account: savings, amount: 20 + index, date, enableBankingTransactionId: `in-${round}-${index}`, status: 'BOOKED', type: deposit });
      }
      await em.flush();
      const jobs: TransactionEnrichment[] = [];
      for (const row of rows) jobs.push(await seedJob(household, row));
      const keys = rows.map((row) => row.transactionKey);

      // Each starts a little after the others, another one first each round.
      const sessions: (() => Promise<unknown>)[] = [
        ...jobs.map((job) => () => runJob(job, doomed)),
        () => applyRulesToTransactions(db.em(), tenantKey, keys),
        () => reconcileTransfers(db.em(), { actorType: TransactionAuditActorType.SYSTEM, apply: true, ranges: [{ from: date, to: date }], source: 'transfer-matching', tenantKey }),
        () => db.em().transactional(async (choice) => {
          const transactions = await choice.find(Transaction, { transactionKey: { $in: keys } }, { populate: ['appuserTransactionCategories.categoryKey', 'transactionMerchantKey'] });
          await applyUserCategorization(choice, { actor: household.appuser, category: await choice.findOneOrFail(Category, { categoryKey: keep.categoryKey }), transactions });
        }),
        async () => {
          const response = await http.as(household.appuser).delete(`/v1/category/${doomed.categoryKey}`);
          expect(response.status).toBe(200);
        },
      ];
      await Promise.all(sessions.map(async (session, index) => {
        await new Promise((resolve) => setTimeout(resolve, ((index + round) % sessions.length) * 4));
        await session();
      }));
      expect(logger.warn.mock.calls).toEqual([]);
    }

    // They did meet: the AI wrote some rows and was beaten to others, and transfers paired.
    const ends = new Set((await db.em().find(TransactionEnrichment, {})).map((row) => row.status));
    expect(ends).toContain(TransactionEnrichmentStatus.COMPLETED);
    expect(ends).toContain(TransactionEnrichmentStatus.SHADOW);
    expect(await db.em().count(Transaction, { transferCounterpartKey: { $ne: null } })).toBeGreaterThan(0);
    expect(await deadlocks()).toBe(0);
  }, 60_000);
});
