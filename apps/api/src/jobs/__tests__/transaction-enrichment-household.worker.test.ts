import { describe, expect, it, vi } from 'vitest';

import { addCategory, addPartner, addTransaction, type Household, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { pgBossJob } from '@app/__tests__/__helpers__/pgboss-job';
import { handleTransactionEnrichmentGptJob } from '@app/jobs/transaction-enrichment.worker';
import { AppuserTransactionCategory, Source } from '@entity/AppuserTransactionCategory';
import type { Category } from '@entity/Category';
import { CategorizationConfidence, Transaction } from '@entity/Transaction';
import { TransactionEnrichment, TransactionEnrichmentStatus } from '@entity/TransactionEnrichment';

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

/**
 * Write-mode enrichment in a household: a category any member chose stands, whoever chose it,
 * and the model never adds a second one next to it.
 */
describe('transaction enrichment in a household', () => {
  const db = useTestDatabase();

  async function runEnrichment(household: Household, transaction: Transaction, suggested: Category): Promise<TransactionEnrichment> {
    const em = db.em();
    const enrichment = em.create(TransactionEnrichment, { idempotencyKey: `idem-${transaction.transactionKey}`, inputHash: '', modelVersion: writeConfig.modelVersion, promptVersion: writeConfig.promptVersion, tenantKey: household.tenant, transactionKey: transaction }, { partial: true });
    await em.flush();
    const requestSuggestion = vi.fn().mockResolvedValue({
      inputHash: 'a'.repeat(64),
      inputId: 'a'.repeat(64),
      modelVersion: writeConfig.modelVersion,
      promptVersion: writeConfig.promptVersion,
      result: { categorySuggestionKey: suggested.categoryKey, confidence: 0.95, inputId: 'a'.repeat(64), merchantSuggestion: null, reasonCode: 'category_suggested' },
      tokens: { completionTokens: 1, promptTokens: 1, totalTokens: 2 },
    });
    const job = pgBossJob({ correlationId: 'corr', idempotencyKey: enrichment.idempotencyKey, modelVersion: writeConfig.modelVersion, promptVersion: writeConfig.promptVersion, transactionEnrichmentKey: enrichment.transactionEnrichmentKey }, { id: 'job-1' }) as Parameters<typeof handleTransactionEnrichmentGptJob>[0];
    await handleTransactionEnrichmentGptJob(job, { config: writeConfig, logger, requestSuggestion, reserveBudget: vi.fn().mockResolvedValue(true) });
    return db.em().findOneOrFail(TransactionEnrichment, { transactionEnrichmentKey: enrichment.transactionEnrichmentKey }, { filters: false });
  }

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
});
