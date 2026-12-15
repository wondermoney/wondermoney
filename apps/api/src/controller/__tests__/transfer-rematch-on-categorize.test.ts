import { describe, expect, it, vi } from 'vitest';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('../../app.js', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('@service/auth/better-auth', async () => (await import('@app/__tests__/__helpers__/auth-session-double')).mockAuthSession());
vi.mock('@service/recurring/post-transaction-ingestion-detection.service', () => ({ triggerRecurringDetectionAfterTransactionIngestion: vi.fn().mockResolvedValue(undefined) }));
// Transfer matching reads account audiences first: a test can make that read fail, so matching fails.
const matching = vi.hoisted(() => ({ fail: false }));
vi.mock('@service/account/account-access', async (importOriginal) => {
  const original = await importOriginal<typeof import('@service/account/account-access')>();
  return {
    ...original,
    loadAccountAudiences: (...args: Parameters<typeof original.loadAccountAudiences>) => (matching.fail ? Promise.reject(new Error('matching unavailable')) : original.loadAccountAudiences(...args)),
  };
});
// Counts the runs after an edit, still running each one.
vi.mock('@service/transaction/transfer-matching.service', async (importOriginal) => {
  const original = await importOriginal<typeof import('@service/transaction/transfer-matching.service')>();
  return { ...original, rematchTransfersAfterEdit: vi.fn(original.rematchTransfersAfterEdit) };
});

import type { EntityManager } from '@mikro-orm/postgresql';

import { addAccount, addCategory, addMerchant, addTransaction, type Household, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { pgBossJobWithMetadata } from '@app/__tests__/__helpers__/pgboss-job';
import { tenantHttp, useRequestContextEm } from '@app/__tests__/__helpers__/tenant-http';
import { handleRuleApplyJob } from '@app/jobs/rule-apply.worker';
import type { Account } from '@entity/Account';
import { AppuserTransactionCategory } from '@entity/AppuserTransactionCategory';
import { BackgroundOperation, BackgroundOperationStatus } from '@entity/BackgroundOperation';
import { Category } from '@entity/Category';
import { Rule, RuleMatchMode } from '@entity/Rule';
import { Transaction } from '@entity/Transaction';
import { TransactionAuditActorType } from '@entity/TransactionAuditLog';
import { TransactionType } from '@entity/TransactionType';
import accountRoutes from '@route/account';
import backgroundOperationService from '@service/operations/background-operation.service';
import { type JobLease, JobLeaseError } from '@service/operations/job-lease';
import { runRuleRun, startRuleRun } from '@service/rules/rule-run.service';
import { retryPendingTransferMatches } from '@service/transaction/transfer-matching-retry.service';
import { reconcileTransfers, rematchTransfersAfterEdit } from '@service/transaction/transfer-matching.service';

/*
 * A salary in Income is never a transfer, so giving a paired row an Income category ends the pair,
 * and taking a row out of Income lets it pair. Every way a person or a rule changes a category
 * runs transfer matching again over the row's dates, so the change shows at once, not on the next
 * bank sync.
 */
describe('transfer matching after a category change', () => {
  const db = useTestDatabase();
  useRequestContextEm(db);
  const http = tenantHttp('/v1/account', accountRoutes);
  const JULY_1 = new Date('2026-07-01T12:00:00Z');
  const JULY_3 = new Date('2026-07-03T12:00:00Z');
  let sequence = 0;

  async function type(em: EntityManager, name: string): Promise<TransactionType> {
    return (await em.findOne(TransactionType, { name })) ?? em.create(TransactionType, { displayName: name, name }, { partial: true });
  }

  async function incomeRoot(em: EntityManager): Promise<Category> {
    return (await em.findOne(Category, { isSystemCategory: true, name: 'INCOME', tenantKey: null }, { filters: false }))
      ?? em.create(Category, { bgColor: '#bfdbfe', isSystemCategory: true, name: 'INCOME', textColor: '#111827' }, { partial: true });
  }

  /** A household whose salary on the current account was paired with a rent leaving its savings two days later. */
  async function pairedSalary() {
    const em = db.em();
    const owner = await seedHousehold(em);
    const types = { DEPOSIT: await type(em, 'DEPOSIT'), PAYMENT: await type(em, 'PAYMENT'), TRANSFER_IN: await type(em, 'TRANSFER_IN'), TRANSFER_OUT: await type(em, 'TRANSFER_OUT') };
    const income = await incomeRoot(em);
    await em.flush();
    const savings = await addAccount(em, owner, { name: 'Joint savings' });
    const salaryCategory = await addCategory(em, owner, 'Salary', income);
    const transfers = await addCategory(em, owner, 'Transfers');
    const merchant = await addMerchant(em, owner, 'ACME Payroll');
    const salary = await synced(owner, { amount: 2000, date: JULY_1, merchant }, types);
    const rent = await synced(owner, { account: savings, amount: -2000, date: JULY_3 }, types);
    await reconcileTransfers(db.em(), { actorType: TransactionAuditActorType.SYNC, apply: true, source: 'transfer-matching', tenantKey: owner.tenant.tenantKey });
    expect(await types_(salary, rent)).toEqual(['TRANSFER_IN', 'TRANSFER_OUT']);
    return { owner, rent, salary, salaryCategory, savings, transfers };
  }

  async function synced(household: Household, input: { account?: Account; amount: number; date: Date; merchant?: Awaited<ReturnType<typeof addMerchant>> }, types: Record<'DEPOSIT' | 'PAYMENT', TransactionType>) {
    return addTransaction(db.em(), household, { account: input.account, amount: input.amount, date: input.date, enableBankingTransactionId: `eb-rematch-${++sequence}`, merchant: input.merchant, status: 'BOOKED', type: input.amount < 0 ? types.PAYMENT : types.DEPOSIT });
  }

  async function types_(...rows: Transaction[]) {
    const found = await db.em().find(Transaction, { transactionKey: { $in: rows.map((row) => row.transactionKey) } }, { filters: false, populate: ['transactionTypeKey'] });
    const byKey = new Map(found.map((row) => [row.transactionKey, row.transactionTypeKey?.name]));
    return rows.map((row) => byKey.get(row.transactionKey));
  }

  it('ends the pair as soon as a person puts the salary in Salary, and says so in the response', async () => {
    const { owner, rent, salary, salaryCategory } = await pairedSalary();

    const response = await http.as(owner.appuser).patch(`/v1/account/transaction/${salary.transactionKey}`).send({ categoryKey: String(salaryCategory.categoryKey) });

    expect(response.status).toBe(200);
    expect(await types_(salary, rent)).toEqual(['DEPOSIT', 'PAYMENT']);
    expect(response.body.transaction.transactionTypeKey).toEqual({ name: 'DEPOSIT' });
  });

  it('still saves the category and answers 200 when matching fails, leaving the pair to the next run', async () => {
    const { owner, rent, salary, salaryCategory } = await pairedSalary();
    matching.fail = true;
    try {
      const response = await http.as(owner.appuser).patch(`/v1/account/transaction/${salary.transactionKey}`).send({ categoryKey: String(salaryCategory.categoryKey) });

      expect(response.status).toBe(200);
      expect(response.body.transaction.transactionTypeKey).toEqual({ name: 'TRANSFER_IN' });
    } finally {
      matching.fail = false;
    }
    const assignment = await db.em().findOneOrFail(AppuserTransactionCategory, { transactionKey: { transactionKey: salary.transactionKey } }, { filters: false });
    expect(assignment.categoryKey.categoryKey).toBe(salaryCategory.categoryKey);
    expect(await types_(salary, rent)).toEqual(['TRANSFER_IN', 'TRANSFER_OUT']);
    // The next run ends the pair.
    await reconcileTransfers(db.em(), { actorType: TransactionAuditActorType.SYNC, apply: true, source: 'transfer-matching', tenantKey: owner.tenant.tenantKey });
    expect(await types_(salary, rent)).toEqual(['DEPOSIT', 'PAYMENT']);
  });

  it('still applies a rule run\'s categories when matching fails', async () => {
    const { owner, rent, salary, salaryCategory } = await pairedSalary();
    await payrollRule(owner, salaryCategory);
    matching.fail = true;
    try {
      expect(await runRules(owner)).toBe(true);
    } finally {
      matching.fail = false;
    }

    const assignment = await db.em().findOneOrFail(AppuserTransactionCategory, { transactionKey: { transactionKey: salary.transactionKey } }, { filters: false });
    expect(assignment.categoryKey.categoryKey).toBe(salaryCategory.categoryKey);
    expect(await types_(salary, rent)).toEqual(['TRANSFER_IN', 'TRANSFER_OUT']);
  });

  it('pairs a row as soon as a person takes it out of Income', async () => {
    const { owner, rent, salary, salaryCategory, transfers } = await pairedSalary();
    await http.as(owner.appuser).patch(`/v1/account/transaction/${salary.transactionKey}`).send({ categoryKey: String(salaryCategory.categoryKey) });
    expect(await types_(salary, rent)).toEqual(['DEPOSIT', 'PAYMENT']);

    const response = await http.as(owner.appuser).patch(`/v1/account/transaction/${salary.transactionKey}`).send({ categoryKey: String(transfers.categoryKey) });

    expect(response.status).toBe(200);
    expect(await types_(salary, rent)).toEqual(['TRANSFER_IN', 'TRANSFER_OUT']);
  });

  it('ends the pair when many rows are categorized at once', async () => {
    const { owner, rent, salary, salaryCategory } = await pairedSalary();

    const response = await http.as(owner.appuser).patch('/v1/account/transaction').send({ categoryId: String(salaryCategory.categoryKey), transactionIds: [salary.transactionKey] });

    expect(response.status).toBe(200);
    expect(await types_(salary, rent)).toEqual(['DEPOSIT', 'PAYMENT']);
  });

  it('ends the pair when the salary is split with a line in Income', async () => {
    const { owner, rent, salary, salaryCategory, transfers } = await pairedSalary();

    const response = await http.as(owner.appuser).put(`/v1/account/transaction/${salary.transactionKey}/splits`).send([
      { amount: 1500, categoryId: transfers.categoryKey },
      { amount: 500, categoryId: salaryCategory.categoryKey },
    ]);

    expect(response.status).toBe(200);
    expect(await types_(salary, rent)).toEqual(['DEPOSIT', 'PAYMENT']);
  });

  it('ends the pair when a rule run over existing rows puts the salary in Salary, matching once after its last batch', async () => {
    const { owner, rent, salary, salaryCategory } = await pairedSalary();
    await payrollRule(owner, salaryCategory);
    // More payroll rows months apart, and rows no rule matches: a run one row per batch.
    const types = { DEPOSIT: await type(db.em(), 'DEPOSIT'), PAYMENT: await type(db.em(), 'PAYMENT') };
    const merchant = await addMerchant(db.em(), owner, 'ACME Payroll bonus');
    await synced(owner, { amount: 300, date: new Date('2026-03-15T12:00:00Z'), merchant }, types);
    await synced(owner, { amount: -45, date: new Date('2026-05-02T12:00:00Z') }, types);
    await synced(owner, { amount: 300, date: new Date('2026-09-15T12:00:00Z'), merchant }, types);
    vi.mocked(rematchTransfersAfterEdit).mockClear();

    expect(await runRules(owner, 1)).toBe(true);

    expect(await types_(salary, rent)).toEqual(['DEPOSIT', 'PAYMENT']);
    expect(rematchTransfersAfterEdit).toHaveBeenCalledTimes(1);
    const [, input] = vi.mocked(rematchTransfersAfterEdit).mock.calls[0] ?? [];
    expect(input?.dates.map((date) => date?.toISOString().slice(0, 10)).sort()).toEqual(['2026-03-15', '2026-07-01', '2026-09-15']);
  });

  it('matches over the days of a dead delivery\'s committed batches too, once a later delivery finishes the run', async () => {
    const { owner, rent, salary, salaryCategory } = await pairedSalary();
    await payrollRule(owner, salaryCategory);
    const types = { DEPOSIT: await type(db.em(), 'DEPOSIT'), PAYMENT: await type(db.em(), 'PAYMENT') };
    await synced(owner, { amount: -45, date: new Date('2026-09-02T12:00:00Z') }, types);
    const operationId = await startRules(owner);

    // The first delivery commits the salary's batch, then its worker dies.
    const crash = new Error('worker stopped');
    await expect(deliver(operationId, 1, { afterBatch: () => Promise.reject(crash), batchSize: 1 })).rejects.toBe(crash);
    expect(await types_(salary, rent)).toEqual(['TRANSFER_IN', 'TRANSFER_OUT']);
    // pg-boss hands the job back; the second delivery goes through the remaining rows, none in Income.
    expect(await deliver(operationId, 2, { batchSize: 1 })).toBe(true);

    expect(await types_(salary, rent)).toEqual(['DEPOSIT', 'PAYMENT']);
  });

  it.each(['cancelled', 'rule deleted', 'last worker attempt'])('matches committed category batches after a run ends with $0', async (failure) => {
    const { owner, rent, salary, salaryCategory } = await pairedSalary();
    const rule = await payrollRule(owner, salaryCategory);
    const operationId = await startRules(owner, failure === 'rule deleted' ? rule.ruleKey : null);
    const crash = new Error('worker stopped after committed batch');
    const delivery = failure === 'last worker attempt'
      ? handleRuleApplyJob(pgBossJobWithMetadata({ correlationId: operationId }, { id: 'job-1', retryCount: 0, retryLimit: 0 }), {
          run: (em, lease) => runRuleRun(em, lease, { afterBatch: () => Promise.reject(crash), batchSize: 1 }),
        })
      : deliver(operationId, 1, { afterBatch: () => Promise.reject(crash), batchSize: 1 });
    await expect(delivery).rejects.toBe(crash);
    if (failure === 'rule deleted') {
      await db.em().nativeUpdate(Rule, { ruleKey: rule.ruleKey }, { deletedAt: new Date() });
      await deliver(operationId, 2, {});
    } else if (failure === 'cancelled') {
      await backgroundOperationService.markFailed(operationId, 'cancelled');
    }
    expect(await types_(salary, rent)).toEqual(['TRANSFER_IN', 'TRANSFER_OUT']);
    expect((await db.em().findOneOrFail(BackgroundOperation, { correlationId: operationId })).status).toBe(BackgroundOperationStatus.FAILED);

    expect((await retryPendingTransferMatches(db.em())).completed).toBe(1);

    expect(await types_(salary, rent)).toEqual(['DEPOSIT', 'PAYMENT']);
    const operation = await db.em().findOneOrFail(BackgroundOperation, { correlationId: operationId });
    expect(operation.status).toBe(BackgroundOperationStatus.FAILED);
    expect((await retryPendingTransferMatches(db.em())).completed).toBe(0);
  });

  it('leaves the final matching to the delivery that took the run over, and the one that did matches the whole run', async () => {
    const { owner, rent, salary, salaryCategory } = await pairedSalary();
    await payrollRule(owner, salaryCategory);
    const operationId = await startRules(owner);
    vi.mocked(rematchTransfersAfterEdit).mockClear();

    // After its last batch the delivery stalls past its expiry, and pg-boss's next delivery takes the run over.
    let taken: JobLease | undefined;
    const takeOver = async () => {
      const claim = await backgroundOperationService.claimJobLease(operationId, 'job-1', 2, { resume: true });
      if (claim.claimed) taken = claim.lease;
    };
    await expect(deliver(operationId, 1, { afterBatch: takeOver })).rejects.toBeInstanceOf(JobLeaseError);

    expect(rematchTransfersAfterEdit).not.toHaveBeenCalled();
    expect(await types_(salary, rent)).toEqual(['TRANSFER_IN', 'TRANSFER_OUT']);
    expect((await db.em().findOneOrFail(BackgroundOperation, { correlationId: operationId })).status).toBe(BackgroundOperationStatus.RUNNING);
    // The delivery that holds the run finds no batch left, and matches over the days the first one recategorized.
    if (!taken) throw new Error('expected the later delivery to take the run over');
    expect(await runRuleRun(db.em(), taken)).toBe(true);
    expect(await types_(salary, rent)).toEqual(['DEPOSIT', 'PAYMENT']);
  });

  async function startRules(owner: Household, ruleKey: null | number = null): Promise<string> {
    const enqueue = { send: vi.fn().mockResolvedValue('job-1'), sendAfter: vi.fn() };
    const { operationId } = await startRuleRun(db.em(), { appuserKey: owner.appuser.appuserKey, ruleKey, tenantKey: owner.tenant.tenantKey }, { enqueue });
    return operationId;
  }

  /** Delivery `queueAttempt` of the run's job, as the worker runs it. */
  async function deliver(operationId: string, queueAttempt: number, options: Parameters<typeof runRuleRun>[2]): Promise<boolean> {
    const claim = await backgroundOperationService.claimJobLease(operationId, 'job-1', queueAttempt, { resume: true });
    if (!claim.claimed) throw new Error('expected the delivery to claim the run');
    return runRuleRun(db.em(), claim.lease, options);
  }

  /** Apply every active rule to the household's existing rows, as the worker does, `batchSize` rows at a time. */
  async function runRules(owner: Household, batchSize?: number): Promise<boolean> {
    return deliver(await startRules(owner), 1, { batchSize });
  }

  async function payrollRule(owner: Household, salaryCategory: Category) {
    const em = db.em();
    const rule = em.create(Rule, {
      actions: [{ categoryId: salaryCategory.categoryKey, type: 'set_category' }],
      active: true,
      conditions: [{ field: 'description', operator: 'contains', source: 'cleaned', value: 'payroll' }],
      match: RuleMatchMode.ALL,
      name: 'Payroll is salary',
      ownerAppuserKey: owner.appuser,
      position: 1,
      stopProcessing: false,
      tenantKey: owner.tenant,
      version: 1,
    }, { partial: true });
    await em.flush();
    return rule;
  }
});
