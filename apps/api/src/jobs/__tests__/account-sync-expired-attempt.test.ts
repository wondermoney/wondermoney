import { RequestContext } from '@mikro-orm/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { type Household, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { pgBossJob } from '@app/__tests__/__helpers__/pgboss-job';
import { DI } from '@app/database/di';
import { handleAccountAutoSyncRequisitionJob } from '@app/jobs/account-auto-sync.worker';
import { handleAccountInitialSyncJob } from '@app/jobs/account-initial-sync.worker';
import { Account } from '@entity/Account';
import { Appuser } from '@entity/Appuser';
import { BackgroundOperation, BackgroundOperationStatus } from '@entity/BackgroundOperation';
import { BankConnection, BankConnectionStatus } from '@entity/BankConnection';
import { BankRecoveryDelivery } from '@entity/BankRecoveryDelivery';
import { BankSyncIncident } from '@entity/BankSyncIncident';
import { BankSyncIncidentAttempt } from '@entity/BankSyncIncidentAttempt';
import { Tenant } from '@entity/Tenant';
import accountAutoSyncScheduler from '@service/account/account-auto-sync-scheduler.service';
import accountInitialSyncEnqueueService from '@service/account/account-initial-sync-enqueue.service';
import recovery from '@service/operations/background-operation-recovery.service';
import backgroundOperationService from '@service/operations/background-operation.service';

// The bank itself is the one thing stubbed: the account and transaction phases are injected below,
// and the provider only has to exist (no credential pre-flight).
vi.mock('@service/bank-providers/registry', async (importOriginal) => ({
  ...await importOriginal<typeof import('@service/bank-providers/registry')>(),
  getBankProvider: () => ({ id: 'enable_banking' }),
}));

/*
 * pg-boss gives a handler `expireInSeconds` to finish. Past that it fails the job and schedules
 * the retry under the same job id, without stopping the handler, which may still finish later.
 * When the retry runs before that late finish, the retry finds the operation still held and
 * completes, and the late attempt must not hand the operation back to `queued`: no job would ever
 * run it again. Real database, real background-operation and incident services, and each
 * delivery run the way the worker runs it: `DI.em` is the global entity manager and every job has
 * its own request context.
 */
describe('a bank sync attempt that outlives its job expiry', () => {
  const db = useTestDatabase({ postgresUrl: process.env['TEST_POSTGRES_URL'] });
  beforeEach(() => {
    vi.stubEnv('BANK_PROVIDERS', 'enable_banking');
    DI.em = db.orm.em;
  });
  afterEach(() => vi.unstubAllEnvs());

  const inWorker = <T>(work: () => Promise<T>) => RequestContext.create(DI.em, work);

  type InitialSyncJob = Parameters<typeof handleAccountInitialSyncJob>[0];
  type InitialSyncDeps = NonNullable<Parameters<typeof handleAccountInitialSyncJob>[1]>;
  type AutoSyncJob = Parameters<typeof handleAccountAutoSyncRequisitionJob>[0];
  type AutoSyncDeps = NonNullable<Parameters<typeof handleAccountAutoSyncRequisitionJob>[1]>;
  const runInitialSync = (job: InitialSyncJob, deps: InitialSyncDeps) => inWorker(() => handleAccountInitialSyncJob(job, { sendAfter: vi.fn().mockResolvedValue('recovery-job'), ...deps }));
  const runScheduledSync = (job: AutoSyncJob, deps: AutoSyncDeps) => inWorker(() => handleAccountAutoSyncRequisitionJob(job, deps));
  interface PhaseResult { accountsTotal?: number; failedAccountIds?: string[]; status: 'completed' | 'failed' | 'partial' }

  const logger = () => ({ error: vi.fn(), info: vi.fn(), warn: vi.fn() });
  const warnings = (log: ReturnType<typeof logger>) => log.warn.mock.calls.map((call) => String(call[1]));

  /** A bank whose account phase answers only when the test lets it. */
  function slowBank(result: PhaseResult) {
    let answer!: () => void;
    const answered = new Promise<void>((resolve) => { answer = resolve; });
    let reached!: () => void;
    const started = new Promise<void>((resolve) => { reached = resolve; });
    const accounts = { syncAccountsForRequisition: vi.fn(async () => { reached(); await answered; return result; }) };
    return { accounts, answer, started };
  }
  const bank = (result: PhaseResult) => ({ syncAccountsForRequisition: vi.fn().mockResolvedValue(result) });
  const transactions = () => ({ syncTransactionsForRequisition: vi.fn().mockResolvedValue({ status: 'completed' }) });
  const failed: PhaseResult = { accountsTotal: 1, failedAccountIds: ['acc-1'], status: 'failed' };
  const completed: PhaseResult = { accountsTotal: 1, status: 'completed' };

  async function linkedConnection(household: Household) {
    const em = db.em();
    const connection = new BankConnection();
    connection.provider = 'enable_banking';
    connection.appuserKey = await em.findOneOrFail(Appuser, { appuserKey: household.appuser.appuserKey });
    connection.tenantKey = await em.findOneOrFail(Tenant, { tenantKey: household.tenant.tenantKey });
    connection.externalId = `session-${household.appuser.appuserKey}`;
    connection.state = `state-${household.appuser.appuserKey}`;
    connection.status = BankConnectionStatus.LINKED;
    connection.accessValidUntil = new Date('2099-01-01T00:00:00Z');
    em.persist(connection);
    await em.flush();
    await em.nativeUpdate(Account, { accountKey: household.account.accountKey }, { bankConnectionKey: connection });
    return em.findOneOrFail(BankConnection, { bankConnectionKey: connection.bankConnectionKey }, { populate: ['appuserKey', 'tenantKey'] });
  }

  async function initialSync() {
    const connection = await linkedConnection(await seedHousehold(db.em()));
    const sent: { id: string; payload: unknown }[] = [];
    const send = vi.fn((_queue: string, payload: unknown) => { sent.push({ id: 'job-1', payload }); return Promise.resolve('job-1'); });
    const { operation } = await inWorker(() => accountInitialSyncEnqueueService.enqueue(connection, { enqueue: { send, sendAfter: vi.fn() } }));
    const payload = sent[0]?.payload as InitialSyncJob['data'];
    const delivery = (retryCount: number) => pgBossJob(payload, { id: 'job-1', retryCount, retryLimit: 3 });
    return { correlationId: operation.correlationId, delivery };
  }

  async function scheduledSync() {
    const connection = await linkedConnection(await seedHousehold(db.em()));
    const sent: unknown[] = [];
    const send = vi.fn((_queue: string, payload: unknown) => { sent.push(payload); return Promise.resolve('job-1'); });
    await inWorker(() => accountAutoSyncScheduler.enqueueDueAccountSyncs({ scheduleRunId: 'run-1', send }));
    const payload = sent[0] as AutoSyncJob['data'];
    const delivery = (retryCount: number) => pgBossJob(payload, { id: 'job-1', retryCount, retryLimit: 1 });
    return { correlationId: `account.auto-sync.requisition:run-1:${connection.bankConnectionKey}`, delivery };
  }

  const operationOf = (correlationId: string) => db.em().findOneOrFail(BackgroundOperation, { correlationId });

  /** What decides the recovery email: the incident's outcome and treatment, and its delivery row. */
  async function recoveryOf(correlationId: string) {
    const incident = await db.em().findOneOrFail(BankSyncIncident, { correlationId });
    const deliveries = await db.em().find(BankRecoveryDelivery, { incidentKey: incident });
    return {
      deliveries: deliveries.map(({ status }) => status),
      eligible: Boolean(incident.eligibleAfter),
      finality: incident.finality,
      result: incident.result,
      treatment: incident.recoveryTreatmentModeSnapshot,
    };
  }

  async function attemptsOf(correlationId: string) {
    const incident = await db.em().findOneOrFail(BankSyncIncident, { correlationId });
    return db.em().find(BankSyncIncidentAttempt, { incidentKey: incident }, { orderBy: { attempt: 'asc' } });
  }

  /** A recovery run late enough that every operation left open counts as stale. */
  function recoverLater(state: string, send = vi.fn().mockResolvedValue('recovered-job')) {
    const boss = { createQueue: vi.fn(), findJobs: vi.fn().mockResolvedValue([{ state }]), send, updateQueue: vi.fn() };
    return inWorker(() => recovery.recoverOnce({ boss, logger: logger(), now: new Date(Date.now() + 3 * 60 * 60 * 1000) }));
  }

  it('finishes an initial sync for good when its retry has already found it held and gone', async () => {
    const { correlationId, delivery } = await initialSync();
    const slow = slowBank(failed);
    const firstLog = logger();
    const first = runInitialSync(delivery(0), { accountInitialSyncAccountService: slow.accounts as unknown as InitialSyncDeps['accountInitialSyncAccountService'], accountInitialSyncTransactionService: transactions() as unknown as InitialSyncDeps['accountInitialSyncTransactionService'], logger: firstLog });
    await slow.started;

    // pg-boss has expired the first delivery and runs the retry while the first still waits on the bank.
    const retryBank = bank(completed);
    const retryLog = logger();
    await expect(runInitialSync(delivery(1), { accountInitialSyncAccountService: retryBank as unknown as InitialSyncDeps['accountInitialSyncAccountService'], accountInitialSyncTransactionService: transactions() as unknown as InitialSyncDeps['accountInitialSyncTransactionService'], logger: retryLog })).resolves.toBe(false);
    expect(retryBank.syncAccountsForRequisition).not.toHaveBeenCalled();
    expect(warnings(retryLog)).toEqual([expect.stringContaining('held by an earlier attempt')]);

    slow.answer();
    await expect(first).resolves.toBe(false);

    const operation = await operationOf(correlationId);
    expect(operation).toMatchObject({ queueJobId: 'job-1', status: BackgroundOperationStatus.FAILED });
    expect(operation.finishedAt).toBeInstanceOf(Date);
    const attempts = await attemptsOf(correlationId);
    expect(attempts).toHaveLength(1);
    expect(attempts[0]).toMatchObject({ final: true, queueAttempt: 1, result: 'failed' });
    expect(attempts[0]?.completedAt).toBeInstanceOf(Date);
    expect(warnings(firstLog)).toEqual([expect.stringContaining('outlived its retry')]);
    await expect(recoverLater('completed')).resolves.toMatchObject({ processed: 0 });
  });

  it('lets a late final failure have the recovery email an ordinary last failure has', async () => {
    const ordinary = await initialSync();
    await expect(runInitialSync(ordinary.delivery(3), { accountInitialSyncAccountService: bank(failed) as unknown as InitialSyncDeps['accountInitialSyncAccountService'], accountInitialSyncTransactionService: transactions() as unknown as InitialSyncDeps['accountInitialSyncTransactionService'], logger: logger() })).resolves.toBe(false);

    const late = await initialSync();
    const slow = slowBank(failed);
    const first = runInitialSync(late.delivery(0), { accountInitialSyncAccountService: slow.accounts as unknown as InitialSyncDeps['accountInitialSyncAccountService'], accountInitialSyncTransactionService: transactions() as unknown as InitialSyncDeps['accountInitialSyncTransactionService'], logger: logger() });
    await slow.started;
    await runInitialSync(late.delivery(1), { accountInitialSyncAccountService: bank(completed) as unknown as InitialSyncDeps['accountInitialSyncAccountService'], accountInitialSyncTransactionService: transactions() as unknown as InitialSyncDeps['accountInitialSyncTransactionService'], logger: logger() });
    slow.answer();
    await expect(first).resolves.toBe(false);

    const expected = await recoveryOf(ordinary.correlationId);
    expect(expected).toMatchObject({ deliveries: ['pending'], eligible: true });
    expect(await recoveryOf(late.correlationId)).toEqual(expected);
  });

  it('finishes a scheduled sync for good when its retry has already found it held and gone', async () => {
    const { correlationId, delivery } = await scheduledSync();
    const slow = slowBank(failed);
    const syncState = () => ({ checkConsent: vi.fn().mockResolvedValue('active'), deferNextSync: vi.fn(), markAttempt: vi.fn().mockResolvedValue(new Date()) });
    const first = runScheduledSync(delivery(0), { accountService: slow.accounts as unknown as AutoSyncDeps['accountService'], connectionSyncState: syncState(), logger: logger(), transactionService: transactions() as unknown as AutoSyncDeps['transactionService'] });
    await slow.started;

    const retryBank = bank(completed);
    await expect(runScheduledSync(delivery(1), { accountService: retryBank as unknown as AutoSyncDeps['accountService'], connectionSyncState: syncState(), logger: logger(), transactionService: transactions() as unknown as AutoSyncDeps['transactionService'] })).resolves.toBe(false);
    expect(retryBank.syncAccountsForRequisition).not.toHaveBeenCalled();

    slow.answer();
    await expect(first).resolves.toBe(false);

    expect(await operationOf(correlationId)).toMatchObject({ status: BackgroundOperationStatus.FAILED });
    const attempts = await attemptsOf(correlationId);
    expect(attempts).toHaveLength(1);
    expect(attempts[0]).toMatchObject({ final: true, result: 'failed' });
    expect(attempts[0]?.completedAt).toBeInstanceOf(Date);
    await expect(recoverLater('completed')).resolves.toMatchObject({ processed: 0 });
  });

  it('still hands the operation to its retry when the late attempt finishes before the retry runs', async () => {
    const { correlationId, delivery } = await initialSync();
    const slow = slowBank(failed);
    const first = runInitialSync(delivery(0), { accountInitialSyncAccountService: slow.accounts as unknown as InitialSyncDeps['accountInitialSyncAccountService'], accountInitialSyncTransactionService: transactions() as unknown as InitialSyncDeps['accountInitialSyncTransactionService'], logger: logger() });
    await slow.started;
    slow.answer();
    // pg-boss no longer listens for it, but the outcome is recorded and the retry is still to come.
    await expect(first).rejects.toThrow('account-phase-failed');
    expect(await operationOf(correlationId)).toMatchObject({ status: BackgroundOperationStatus.QUEUED });

    await expect(runInitialSync(delivery(1), { accountInitialSyncAccountService: bank(completed) as unknown as InitialSyncDeps['accountInitialSyncAccountService'], accountInitialSyncTransactionService: transactions() as unknown as InitialSyncDeps['accountInitialSyncTransactionService'], logger: logger() })).resolves.toBe(true);

    expect(await operationOf(correlationId)).toMatchObject({ status: BackgroundOperationStatus.SUCCEEDED });
    const attempts = await attemptsOf(correlationId);
    expect(attempts.map(({ final, queueAttempt, result }) => ({ final, queueAttempt, result }))).toEqual([
      { final: false, queueAttempt: 1, result: 'failed' },
      { final: true, queueAttempt: 2, result: 'full_success' },
    ]);
  });

  it('leaves the operation and its incident alone when recovery has moved the operation to another job', async () => {
    const { correlationId, delivery } = await initialSync();
    const slow = slowBank(completed);
    const firstLog = logger();
    const first = runInitialSync(delivery(0), { accountInitialSyncAccountService: slow.accounts as unknown as InitialSyncDeps['accountInitialSyncAccountService'], accountInitialSyncTransactionService: transactions() as unknown as InitialSyncDeps['accountInitialSyncTransactionService'], logger: firstLog });
    await slow.started;

    // pg-boss failed the job for good; recovery finds the operation stale and enqueues a new job,
    // whose delivery takes the operation.
    await expect(recoverLater('failed')).resolves.toMatchObject({ reenqueued: 1 });
    await expect(backgroundOperationService.claimJobLease(correlationId, 'recovered-job', 1)).resolves.toMatchObject({ claimed: true });

    slow.answer();
    await expect(first).resolves.toBe(false);

    expect(await operationOf(correlationId)).toMatchObject({ queueAttempt: 1, queueJobId: 'recovered-job', status: BackgroundOperationStatus.RUNNING });
    const attempts = await attemptsOf(correlationId);
    expect(attempts).toHaveLength(1);
    expect(attempts[0]?.completedAt).toBeFalsy();
    expect(warnings(firstLog)).toEqual([expect.stringContaining('no longer holds its operation')]);
  });

  it('keeps the recovery email for the job recovery rebuilds while the old attempt is still open', async () => {
    const ordinary = await initialSync();
    await expect(runInitialSync(ordinary.delivery(3), { accountInitialSyncAccountService: bank(failed) as unknown as InitialSyncDeps['accountInitialSyncAccountService'], accountInitialSyncTransactionService: transactions() as unknown as InitialSyncDeps['accountInitialSyncTransactionService'], logger: logger() })).resolves.toBe(false);

    const { correlationId, delivery } = await initialSync();
    const slow = slowBank(completed);
    const first = runInitialSync(delivery(0), { accountInitialSyncAccountService: slow.accounts as unknown as InitialSyncDeps['accountInitialSyncAccountService'], accountInitialSyncTransactionService: transactions() as unknown as InitialSyncDeps['accountInitialSyncTransactionService'], logger: logger() });
    await slow.started;

    // pg-boss failed the job for good; recovery rebuilds it, its incident's first attempt still open.
    const send = vi.fn().mockResolvedValue('recovered-job');
    await expect(recoverLater('failed', send)).resolves.toMatchObject({ reenqueued: 1 });
    expect((await recoveryOf(correlationId)).treatment).toBeFalsy();

    // The rebuilt job's only delivery fails for good.
    const recovered = pgBossJob(send.mock.calls[0]?.[1], { id: 'recovered-job', retryCount: 3, retryLimit: 3 });
    await expect(runInitialSync(recovered, { accountInitialSyncAccountService: bank(failed) as unknown as InitialSyncDeps['accountInitialSyncAccountService'], accountInitialSyncTransactionService: transactions() as unknown as InitialSyncDeps['accountInitialSyncTransactionService'], logger: logger() })).resolves.toBe(false);
    slow.answer();
    await expect(first).resolves.toBe(false);

    const expected = await recoveryOf(ordinary.correlationId);
    expect(expected).toMatchObject({ deliveries: ['pending'], eligible: true });
    expect(await recoveryOf(correlationId)).toEqual(expected);
  });
});
