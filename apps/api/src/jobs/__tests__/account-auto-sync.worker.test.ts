import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@service/account/account-initial-sync-account.service', () => ({ default: {} }));
vi.mock('@service/account/account-initial-sync-transaction.service', () => ({ default: {} }));
vi.mock('@service/operations/background-operation.service', () => ({ default: {} }));
vi.mock('@service/account/account-auto-sync-scheduler.service', () => ({ default: {} }));
const provider = vi.hoisted(() => ({ preflight: vi.fn().mockResolvedValue(undefined) }));
vi.mock('@service/bank-providers/registry', () => ({
  bankConnectionRef: (connection: { appuserKey?: { appuserKey?: number }; bankConnectionKey: number; externalId?: string; provider: string; state?: string; status: string; tenantKey?: { tenantKey?: number } }) => ({
    appuserId: connection.appuserKey?.appuserKey ?? 0,
    bankConnectionKey: connection.bankConnectionKey,
    externalId: connection.externalId ?? connection.state ?? String(connection.bankConnectionKey),
    provider: connection.provider,
    status: connection.status,
    tenantId: connection.tenantKey?.tenantKey,
  }),
  getBankProvider: () => provider,
}));
const em = vi.hoisted(() => ({ findOne: vi.fn() }));
vi.mock('@app/database/di', () => ({ DI: { em } }));
const sentry = vi.hoisted(() => ({ captureException: vi.fn(), captureMessage: vi.fn() }));
vi.mock('@sentry/node', () => ({ captureException: sentry.captureException, captureMessage: sentry.captureMessage }));

import { ACCOUNT_AUTO_SYNC_REQUISITION_QUEUE } from '@app/jobs/account-auto-sync.queue';
import { handleAccountAutoSyncRequisitionJob, handleAccountAutoSyncScheduleJob } from '@app/jobs/account-auto-sync.worker';
import { instrumentedBatch } from '@app/jobs/job-instrumentation';
import { EnableBankingConnectionStatus } from '@entity/EnableBankingConnection';
import { InstitutionUnavailableError, ProviderApplicationInactiveError, ProviderTimeoutError, UserActionRequiredError } from '@service/bank-providers/errors';
import { decideBankSyncAlert } from '@service/bank-sync-alerts/bank-sync-alert-policy';
import { type AccountFailureReporter, isBankSyncRunOutcome } from '@service/bank-sync-run/bank-sync-run';

import { pgBossJob } from '../../__tests__/__helpers__/pgboss-job';

const DAY_MS = 24 * 60 * 60 * 1000;
const payload = { appuserKey: 7, bankConnectionKey: '12', connectionId: 'req-12', correlationId: 'account.auto-sync.requisition:run-1:12', incidentId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', provider: 'enable_banking', scheduleRunId: 'run-1' };

function connectionFor(bankConnectionKey: number) {
  return { appuserKey: { appuserKey: 7 }, bankConnectionKey, externalId: `session-${bankConnectionKey}`, provider: 'enable_banking', state: `state-${bankConnectionKey}`, status: 'linked', tenantKey: { tenantKey: 3 } };
}

function harness() {
  const order: string[] = [];  const bankSyncIncidentService = { assertIncident: vi.fn().mockResolvedValue({}), completeOrAllocateLegacyIncident: vi.fn().mockResolvedValue({ incidentId: payload.incidentId }), finalizeAttempt: vi.fn(async () => { order.push('finalize'); }), startAttempt: vi.fn(async (input: { queueAttempt: number }) => { order.push('start'); return { attempt: input.queueAttempt }; }) };
  const accountService = { syncAccountsForRequisition: vi.fn(async (): Promise<{ status: string }> => { order.push('provider'); return { status: 'completed' }; }) };
  const transactionService = { syncTransactionsForRequisition: vi.fn().mockResolvedValue({ status: 'completed' }) };
  const backgroundOperationService = { attachQueueJob: vi.fn(), claimJobLease: vi.fn(async (correlationId: string, queueJobId: string, queueAttempt: number) => ({ claimed: true as const, lease: { correlationId, queueAttempt, queueJobId, token: 1 } })), createQueuedOperation: vi.fn(), finishJobLease: vi.fn().mockResolvedValue(true), heartbeatJobLease: vi.fn().mockResolvedValue(true), releaseJobLease: vi.fn().mockResolvedValue('requeued' as const) };
  const connectionSyncState = { checkConsent: vi.fn().mockResolvedValue('active'), deferNextSync: vi.fn().mockResolvedValue(new Date()), markAttempt: vi.fn(async () => { order.push('attempt'); return new Date(); }) };
  return { accountService, backgroundOperationService, bankSyncIncidentService, connectionSyncState, order, transactionService };
}

describe('scheduled bank sync producer contract worker', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    provider.preflight.mockResolvedValue(undefined);
    em.findOne.mockImplementation((_entity: unknown, where: Record<string, unknown>) => connectionFor(Number(where['bankConnectionKey'])));
  });

  it('starts with the original incident and finalizes success after provider work', async () => {
    const h = harness();
    const enqueue = { send: vi.fn(), sendAfter: vi.fn() };
    await expect(handleAccountAutoSyncRequisitionJob(pgBossJob(payload, { id: 'job-1', retryCount: 0, retryLimit: 3 }) as Parameters<typeof handleAccountAutoSyncRequisitionJob>[0], { ...h, enqueue } as unknown as Parameters<typeof handleAccountAutoSyncRequisitionJob>[1])).resolves.toBe(true);
    expect(h.bankSyncIncidentService.assertIncident).toHaveBeenCalledWith(expect.objectContaining({ flow: 'scheduled-refresh', incidentId: payload.incidentId, producer: 'pgboss-scheduled', userVisible: false }));
    expect(h.bankSyncIncidentService.startAttempt).toHaveBeenCalledWith({ incidentId: payload.incidentId, queueAttempt: 1, queueJobId: 'job-1' });
    expect(h.order).toEqual(['start', 'attempt', 'provider', 'finalize']);
    expect(h.connectionSyncState.markAttempt).toHaveBeenCalledWith(12);
    expect(h.bankSyncIncidentService.finalizeAttempt).toHaveBeenCalledWith(expect.objectContaining({ final: true, result: 'full_success', treatmentEligible: false }));
    expect(h.transactionService.syncTransactionsForRequisition).toHaveBeenCalledWith(expect.any(Object), expect.objectContaining({ enqueue, provider }));
  });

  it('finalizes partial nonterminal before throwing and never enables recovery treatment', async () => {
    const h = harness();
    h.accountService.syncAccountsForRequisition.mockResolvedValueOnce({ status: 'partial' });
    await expect(handleAccountAutoSyncRequisitionJob(pgBossJob(payload, { id: 'job-2', retryCount: 1, retryLimit: 3 }) as Parameters<typeof handleAccountAutoSyncRequisitionJob>[0], h as unknown as Parameters<typeof handleAccountAutoSyncRequisitionJob>[1])).rejects.toThrow('partial');
    expect(h.bankSyncIncidentService.finalizeAttempt).toHaveBeenCalledWith(expect.objectContaining({ attempt: 2, final: false, result: 'partial', treatmentEligible: false }));
  });

  it('finishes, without a retry, a refresh short only of balances the bank refuses', async () => {
    const h = harness();
    h.accountService.syncAccountsForRequisition.mockResolvedValueOnce({ balanceUnavailableAccountIds: ['acc-1'], balanceUnavailableCode: 'institution_unavailable', balanceUnavailableRetryable: false, failedAccountIds: [], status: 'partial' } as { status: string });
    await expect(handleAccountAutoSyncRequisitionJob(pgBossJob(payload, { id: 'job-2', retryCount: 0, retryLimit: 1 }) as Parameters<typeof handleAccountAutoSyncRequisitionJob>[0], h as unknown as Parameters<typeof handleAccountAutoSyncRequisitionJob>[1])).resolves.toBe(false);
    expect(h.bankSyncIncidentService.finalizeAttempt).toHaveBeenCalledWith(expect.objectContaining({ errorCode: 'balance_unavailable', final: true, result: 'partial' }));
  });

  it('finishes, without a retry, a refresh whose every account stays with a household its owner left', async () => {
    const h = harness();
    h.accountService.syncAccountsForRequisition.mockResolvedValueOnce({ failedAccountIds: [], reportedErrorCode: 'account_in_other_household', status: 'failed' } as { status: string });
    await expect(handleAccountAutoSyncRequisitionJob(pgBossJob(payload, { id: 'job-2', retryCount: 0, retryLimit: 3 }) as Parameters<typeof handleAccountAutoSyncRequisitionJob>[0], h as unknown as Parameters<typeof handleAccountAutoSyncRequisitionJob>[1])).resolves.toBe(false);
    expect(h.bankSyncIncidentService.finalizeAttempt).toHaveBeenCalledWith(expect.objectContaining({ errorCode: 'account_in_other_household', final: true, result: 'failed' }));
  });

  it('still retries a refresh whose balance timed out', async () => {
    const h = harness();
    h.accountService.syncAccountsForRequisition.mockResolvedValueOnce({ balanceUnavailableAccountIds: ['acc-1'], balanceUnavailableCode: 'provider_unavailable', balanceUnavailableRetryable: true, failedAccountIds: [], status: 'partial' } as { status: string });
    await expect(handleAccountAutoSyncRequisitionJob(pgBossJob(payload, { id: 'job-2', retryCount: 0, retryLimit: 1 }) as Parameters<typeof handleAccountAutoSyncRequisitionJob>[0], h as unknown as Parameters<typeof handleAccountAutoSyncRequisitionJob>[1])).rejects.toThrow('partial');
    expect(h.bankSyncIncidentService.finalizeAttempt).toHaveBeenCalledWith(expect.objectContaining({ errorCode: 'balance_unavailable', final: false, result: 'partial' }));
  });

  it('does not reinterpret persistence rollback as a second failed provider outcome', async () => {
    const h = harness();
    h.bankSyncIncidentService.finalizeAttempt.mockRejectedValueOnce(new Error('transition rollback'));
    await expect(handleAccountAutoSyncRequisitionJob(pgBossJob(payload, { id: 'job-1', retryCount: 0, retryLimit: 3 }) as Parameters<typeof handleAccountAutoSyncRequisitionJob>[0], h as unknown as Parameters<typeof handleAccountAutoSyncRequisitionJob>[1])).rejects.toThrow('transition rollback');
    expect(h.bankSyncIncidentService.finalizeAttempt).toHaveBeenCalledTimes(1);
  });

  it.each(['startAttempt', 'finalizeAttempt'] as const)('fails with the reason of a refused %s, never the row it quotes', async (step) => {
    const h = harness();
    h.bankSyncIncidentService[step].mockRejectedValueOnce(Object.assign(new Error('Failing row contains (Corner Shop)'), { code: '23514', constraint: 'attempt_check', severity: 'ERROR' }));
    const failure: unknown = await handleAccountAutoSyncRequisitionJob(pgBossJob(payload, { id: 'job-1', retryCount: 0, retryLimit: 3 }) as Parameters<typeof handleAccountAutoSyncRequisitionJob>[0], h as unknown as Parameters<typeof handleAccountAutoSyncRequisitionJob>[1]).catch((error: unknown) => error);
    expect(String(failure)).toContain('code 23514, constraint attempt_check');
    expect(String(failure)).not.toContain('Corner Shop');
  });

  it('passes the stable queue job id as scheduleRunId on every scan retry', async () => {
    const h = harness();
    const scheduler = { enqueueDueAccountSyncs: vi.fn().mockResolvedValue({ enqueued: 1, failed: 0, skipped: 0 }) };
    await expect(handleAccountAutoSyncScheduleJob(pgBossJob({}, { id: 'schedule-job', retryCount: 2, retryLimit: 3 }) as Parameters<typeof handleAccountAutoSyncScheduleJob>[0], { backgroundOperationService: h.backgroundOperationService, schedulerService: scheduler })).resolves.toBe(true);
    expect(scheduler.enqueueDueAccountSyncs).toHaveBeenCalledWith(expect.objectContaining({ scheduleRunId: 'schedule-job' }));
  });

  it.each([
    ['sent fewer than were due', { enqueued: 10, failed: 0, moreDue: false, rateLimited: 3, skipped: 3, total: 13 }, true],
    ['read a full page of due connections', { enqueued: 100, failed: 0, moreDue: true, rateLimited: 0, skipped: 0, total: 100 }, true],
    ['sent every due connection', { enqueued: 13, failed: 0, moreDue: false, rateLimited: 0, skipped: 0, total: 13 }, false],
  ])('warns when a scan %s', async (_case, scan, warned) => {
    const h = harness();
    sentry.captureMessage.mockClear();
    const log = { warn: vi.fn() };
    const scheduler = { enqueueDueAccountSyncs: vi.fn().mockResolvedValue(scan) };
    await expect(handleAccountAutoSyncScheduleJob(pgBossJob({}, { id: `schedule-deferred-${String(warned)}`, retryCount: 0, retryLimit: 3 }) as Parameters<typeof handleAccountAutoSyncScheduleJob>[0], { backgroundOperationService: h.backgroundOperationService, logger: log, schedulerService: scheduler })).resolves.toBe(true);
    expect(sentry.captureMessage).toHaveBeenCalledTimes(warned ? 1 : 0);
    expect(log.warn.mock.calls.filter(([, message]) => String(message).includes('for a later scan'))).toHaveLength(warned ? 1 : 0);
  });

  it('warns once per run, not on an attempt pg-boss will retry', async () => {
    const h = harness();
    sentry.captureMessage.mockClear();
    const scheduler = { enqueueDueAccountSyncs: vi.fn().mockResolvedValue({ enqueued: 10, failed: 1, moreDue: false, rateLimited: 3, skipped: 3, total: 14 }) };
    await expect(handleAccountAutoSyncScheduleJob(pgBossJob({}, { id: 'schedule-deferred-retry', retryCount: 0, retryLimit: 3 }) as Parameters<typeof handleAccountAutoSyncScheduleJob>[0], { backgroundOperationService: h.backgroundOperationService, schedulerService: scheduler })).rejects.toThrow();
    expect(sentry.captureMessage).not.toHaveBeenCalled();
  });

  it.each([
    [{ enqueued: 0, failed: 1, skipped: 0 }, 'failed'],
    [{ enqueued: 1, failed: 1, skipped: 0 }, 'partial'],
  ])('persists exhausted schedule %s and returns false without throwing', async (scan, status) => {
    const h = harness();
    const scheduler = { enqueueDueAccountSyncs: vi.fn().mockResolvedValue(scan) };
    await expect(handleAccountAutoSyncScheduleJob(pgBossJob({}, { id: 'schedule-terminal', retryCount: 3, retryLimit: 3 }) as Parameters<typeof handleAccountAutoSyncScheduleJob>[0], { backgroundOperationService: h.backgroundOperationService, schedulerService: scheduler })).resolves.toBe(false);
    expect(h.backgroundOperationService.finishJobLease).toHaveBeenCalledWith(expect.objectContaining({ queueJobId: 'schedule-terminal' }), expect.objectContaining({ retryable: false, status }));
    expect(h.backgroundOperationService.releaseJobLease).not.toHaveBeenCalled();
  });

  it('captures and returns false after an unexpected exhausted schedule failure is persisted', async () => {
    const h = harness();
    const scheduler = { enqueueDueAccountSyncs: vi.fn().mockRejectedValue(new Error('unexpected secret detail')) };
    await expect(handleAccountAutoSyncScheduleJob(pgBossJob({}, { id: 'schedule-terminal-error', retryCount: 3, retryLimit: 3 }) as Parameters<typeof handleAccountAutoSyncScheduleJob>[0], { backgroundOperationService: h.backgroundOperationService, schedulerService: scheduler })).resolves.toBe(false);
    expect(h.backgroundOperationService.finishJobLease).toHaveBeenCalledWith(expect.objectContaining({ queueJobId: 'schedule-terminal-error' }), expect.objectContaining({ retryable: false, status: 'failed' }));
  });

  describe('bank connections', () => {
    const bankPayload = (overrides: Record<string, unknown> = {}) => ({
      appuserKey: 9,
      bankConnectionKey: '20',
      connectionId: 'session-20',
      correlationId: 'account.auto-sync.requisition:run-1:20',
      incidentId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
      provider: 'enable_banking' as const,
      scheduleRunId: 'run-1',
      ...overrides,
    });

    it('resolves the provider, runs the pre-flight and syncs successfully when it passes', async () => {
      const h = harness();
      const enqueue = { send: vi.fn(), sendAfter: vi.fn() };
      await expect(handleAccountAutoSyncRequisitionJob(pgBossJob(bankPayload(), { id: 'eb-job-1', retryCount: 0, retryLimit: 3 }) as Parameters<typeof handleAccountAutoSyncRequisitionJob>[0], { ...h, enqueue } as unknown as Parameters<typeof handleAccountAutoSyncRequisitionJob>[1])).resolves.toBe(true);
      expect(provider.preflight).toHaveBeenCalledWith(expect.objectContaining({ bankConnectionKey: 20 }));
      expect(h.accountService.syncAccountsForRequisition).toHaveBeenCalledWith(expect.objectContaining({ connection: expect.objectContaining({ bankConnectionKey: 20 }) }), expect.objectContaining({ provider }));
      expect(h.transactionService.syncTransactionsForRequisition).toHaveBeenCalledWith(expect.objectContaining({ connection: expect.objectContaining({ bankConnectionKey: 20 }) }), expect.objectContaining({ enqueue, provider }));
      expect(h.bankSyncIncidentService.finalizeAttempt).toHaveBeenCalledWith(expect.objectContaining({ final: true, result: 'full_success' }));
    });

    it('fails permanently (not retried) without calling the sync services when the pre-flight needs the user', async () => {
      const h = harness();
      provider.preflight.mockRejectedValueOnce(new UserActionRequiredError('credential missing'));
      await expect(handleAccountAutoSyncRequisitionJob(pgBossJob(bankPayload({ appuserKey: 8, bankConnectionKey: '21', connectionId: 'session-21', correlationId: 'account.auto-sync.requisition:run-1:21' }), { id: 'eb-job-2', retryCount: 0, retryLimit: 3 }) as Parameters<typeof handleAccountAutoSyncRequisitionJob>[0], h as unknown as Parameters<typeof handleAccountAutoSyncRequisitionJob>[1])).resolves.toBe(false);
      expect(h.accountService.syncAccountsForRequisition).not.toHaveBeenCalled();
      expect(h.bankSyncIncidentService.finalizeAttempt).toHaveBeenCalledWith(expect.objectContaining({ errorCategory: 'authentication', errorCode: 'authentication', final: true, result: 'failed' }));
    });

    const run = (h: ReturnType<typeof harness>, id: string, retryCount = 0) => handleAccountAutoSyncRequisitionJob(pgBossJob(bankPayload(), { id, retryCount, retryLimit: 3 }) as Parameters<typeof handleAccountAutoSyncRequisitionJob>[0], h as unknown as Parameters<typeof handleAccountAutoSyncRequisitionJob>[1]);

    it('records a thrown provider 429 as rate_limited, defers the connection and skips the pg-boss retry', async () => {
      const h = harness();
      h.accountService.syncAccountsForRequisition.mockRejectedValueOnce(Object.assign(new Error('Enable Banking rate limit reached'), { name: 'TooManyRequestsError', retryAfter: 1800, status: 429 }));
      await expect(run(h, 'eb-429-thrown')).resolves.toBe(false);
      expect(h.bankSyncIncidentService.finalizeAttempt).toHaveBeenCalledWith(expect.objectContaining({ errorCode: 'rate_limited', final: true, result: 'failed', retryAfterSeconds: 1800 }));
      expect(h.connectionSyncState.deferNextSync).toHaveBeenCalledWith(20, 1800);
    });

    it('records a rate-limited account phase as rate_limited without running the transaction phase', async () => {
      const h = harness();
      h.accountService.syncAccountsForRequisition.mockResolvedValueOnce({ rateLimited: {}, status: 'failed' } as { status: string });
      await expect(run(h, 'eb-429-phase')).resolves.toBe(false);
      expect(h.transactionService.syncTransactionsForRequisition).not.toHaveBeenCalled();
      expect(h.bankSyncIncidentService.finalizeAttempt).toHaveBeenCalledWith(expect.objectContaining({ errorCategory: 'provider', errorCode: 'rate_limited', final: true, result: 'failed' }));
      expect(h.connectionSyncState.deferNextSync).toHaveBeenCalledWith(20, undefined);
    });

    it('still finalizes without a retry when the connection cannot be deferred', async () => {
      const h = harness();
      h.accountService.syncAccountsForRequisition.mockResolvedValueOnce({ rateLimited: { retryAfterSeconds: 60 }, status: 'failed' } as { status: string });
      h.connectionSyncState.deferNextSync.mockRejectedValueOnce(new Error('db down'));
      await expect(run(h, 'eb-429-defer-failed')).resolves.toBe(false);
      expect(h.bankSyncIncidentService.finalizeAttempt).toHaveBeenCalledWith(expect.objectContaining({ errorCode: 'rate_limited', final: true }));
    });

    it('expires the connection and records consent_expired when every account is rejected and the session has ended', async () => {
      const h = harness();
      h.accountService.syncAccountsForRequisition.mockResolvedValueOnce({ everyAccountRejected: true, status: 'failed' } as { status: string });
      h.connectionSyncState.checkConsent.mockResolvedValueOnce('ended');
      await expect(run(h, 'eb-consent-ended')).resolves.toBe(false);
      expect(h.connectionSyncState.checkConsent).toHaveBeenCalledWith(20);
      expect(h.bankSyncIncidentService.finalizeAttempt).toHaveBeenCalledWith(expect.objectContaining({ errorCategory: 'consent', errorCode: 'consent_expired', final: true, result: 'failed' }));
    });

    it('keeps the ordinary retry when every account is rejected but the session is still authorized', async () => {
      const h = harness();
      h.accountService.syncAccountsForRequisition.mockResolvedValueOnce({ everyAccountRejected: true, status: 'failed' } as { status: string });
      await expect(run(h, 'eb-consent-active')).rejects.toThrow('failed');
      expect(h.bankSyncIncidentService.finalizeAttempt).toHaveBeenCalledWith(expect.objectContaining({ errorCode: 'account_phase_failed', final: false, result: 'failed' }));
    });

    it('keeps the ordinary retry when the session check itself fails', async () => {
      const h = harness();
      h.accountService.syncAccountsForRequisition.mockResolvedValueOnce({ everyAccountRejected: true, status: 'failed' } as { status: string });
      h.connectionSyncState.checkConsent.mockRejectedValueOnce(new Error('db down'));
      await expect(run(h, 'eb-consent-check-failed')).rejects.toThrow('failed');
      expect(h.bankSyncIncidentService.finalizeAttempt).toHaveBeenCalledWith(expect.objectContaining({ errorCode: 'account_phase_failed', final: false }));
    });

    it('does not check the session when an account failed for another reason', async () => {
      const h = harness();
      h.accountService.syncAccountsForRequisition.mockResolvedValueOnce({ status: 'failed' });
      await expect(run(h, 'eb-ordinary-failure')).rejects.toThrow('failed');
      expect(h.connectionSyncState.checkConsent).not.toHaveBeenCalled();
    });

    // A bank too slow for every account: each scheduled run failed with one Sentry event per account
    // plus one for the retry the worker asked pg-boss for, and read "Enable Banking is temporarily
    // unavailable" in the sync history.
    describe('a run the bank was too slow for', () => {
      function timedOutOnEveryAccount() {
        const h = harness();
        h.accountService.syncAccountsForRequisition.mockResolvedValueOnce({ balanceUnavailableAccountIds: ['acc-1', 'acc-2'], failedAccountIds: [], status: 'partial' } as { status: string });
        h.transactionService.syncTransactionsForRequisition.mockImplementationOnce((_input: unknown, deps: { reportAccountFailure: AccountFailureReporter }) => {
          for (const accountId of ['acc-1', 'acc-2']) deps.reportAccountFailure(new ProviderTimeoutError('Enable Banking request timed out waiting for the bank'), { tags: { accountId, requisitionId: 'session-20', stage: 'transaction-phase' } });
          return Promise.resolve({ failedAccountIds: ['acc-1', 'acc-2'], reportedErrorCode: 'timeout', status: 'failed' });
        });
        return h;
      }
      // As `jobs/worker.ts` registers the queue.
      const work = (h: ReturnType<typeof harness>, id: string) => instrumentedBatch(
        ACCOUNT_AUTO_SYNC_REQUISITION_QUEUE,
        (job: Parameters<typeof handleAccountAutoSyncRequisitionJob>[0]) => handleAccountAutoSyncRequisitionJob(job, h as unknown as Parameters<typeof handleAccountAutoSyncRequisitionJob>[1]),
        { expectedRetry: isBankSyncRunOutcome },
      )([pgBossJob(bankPayload(), { id, retryCount: 0, retryLimit: 1 }) as Parameters<typeof handleAccountAutoSyncRequisitionJob>[0]]);

      it('records it as the bank timing out, and still retries it', async () => {
        const h = timedOutOnEveryAccount();
        await expect(work(h, 'eb-slow-1')).rejects.toThrow('failed');
        expect(h.bankSyncIncidentService.finalizeAttempt).toHaveBeenCalledWith(expect.objectContaining({ errorCategory: 'timeout', errorCode: 'timeout', final: false, result: 'failed' }));
      });

      it('sends Sentry one event, the timeout, rather than one per account and one for the retry', async () => {
        const h = timedOutOnEveryAccount();
        await expect(work(h, 'eb-slow-2')).rejects.toThrow('failed');
        expect(sentry.captureException).toHaveBeenCalledExactlyOnceWith(expect.any(ProviderTimeoutError), expect.objectContaining({
          extra: expect.objectContaining({ accountsFailedThisWay: 2 }),
          tags: expect.objectContaining({ accountId: 'acc-1', correlationId: 'account.auto-sync.requisition:run-1:20', stage: 'transaction-phase' }),
        }));
      });
    });

    // A bank failing for one connection (Enable Banking's `ASPSP_ERROR`) was reported as Enable
    // Banking rejecting our request, and took the consent check.
    describe('a run the bank failed on', () => {
      const work = (h: ReturnType<typeof harness>, id: string, retryCount = 0) => instrumentedBatch(
        ACCOUNT_AUTO_SYNC_REQUISITION_QUEUE,
        (job: Parameters<typeof handleAccountAutoSyncRequisitionJob>[0]) => handleAccountAutoSyncRequisitionJob(job, h as unknown as Parameters<typeof handleAccountAutoSyncRequisitionJob>[1]),
        { expectedRetry: isBankSyncRunOutcome },
      )([pgBossJob(bankPayload(), { id, retryCount, retryLimit: 1 }) as Parameters<typeof handleAccountAutoSyncRequisitionJob>[0]]);

      function failedOnEveryAccount() {
        const h = harness();
        h.accountService.syncAccountsForRequisition.mockResolvedValueOnce({ balanceUnavailableAccountIds: ['acc-1', 'acc-2'], failedAccountIds: [], status: 'partial' } as { status: string });
        h.transactionService.syncTransactionsForRequisition.mockImplementationOnce((_input: unknown, deps: { reportAccountFailure: AccountFailureReporter }) => {
          for (const accountId of ['acc-1', 'acc-2']) deps.reportAccountFailure(new InstitutionUnavailableError(), { tags: { accountId, requisitionId: 'session-20', stage: 'transaction-phase' } });
          return Promise.resolve({ failedAccountIds: ['acc-1', 'acc-2'], reportedErrorCode: 'institution_unavailable', status: 'failed' });
        });
        return h;
      }

      it('records it as the bank being unavailable and retries it, without a consent check', async () => {
        const h = failedOnEveryAccount();
        await expect(work(h, 'eb-bank-failed-1')).rejects.toThrow('failed');
        expect(h.bankSyncIncidentService.finalizeAttempt).toHaveBeenCalledWith(expect.objectContaining({ errorCode: 'institution_unavailable', final: false, result: 'failed' }));
        expect(h.connectionSyncState.checkConsent).not.toHaveBeenCalled();
      });

      it('sends Sentry one warning for the run, rather than one per account and one for the retry', async () => {
        const h = failedOnEveryAccount();
        await expect(work(h, 'eb-bank-failed-2')).rejects.toThrow('failed');
        expect(sentry.captureException).toHaveBeenCalledExactlyOnceWith(expect.any(InstitutionUnavailableError), expect.objectContaining({ extra: expect.objectContaining({ accountsFailedThisWay: 2 }), level: 'warning' }));
      });

      it('counts its last attempt towards the sync-failing alert', async () => {
        const h = failedOnEveryAccount();
        // The last attempt: pg-boss completes the job rather than retrying it.
        await work(h, 'eb-bank-failed-3', 1);

        const [recorded] = h.bankSyncIncidentService.finalizeAttempt.mock.calls[0] as unknown as [{ errorCode: string; final: boolean }];
        expect(recorded).toMatchObject({ errorCode: 'institution_unavailable', final: true });
        const now = new Date('2026-11-09T09:00:00.000Z');
        const decision = decideBankSyncAlert({ accessValidUntil: new Date(now.getTime() + 90 * DAY_MS), failureStreak: { latestErrorCode: recorded.errorCode, since: new Date(now.getTime() - 2 * DAY_MS) }, lastSyncAttemptAt: now, renewed: false, status: EnableBankingConnectionStatus.LINKED }, now);
        expect(decision?.event).toBe('sync_failing');
      });
    });

    // A closed account answered "Account not found" on every run: the run was retried, and both
    // attempts reached Sentry, every day.
    describe('an account the bank no longer gives access to', () => {
      const work = (h: ReturnType<typeof harness>, id: string) => instrumentedBatch(
        ACCOUNT_AUTO_SYNC_REQUISITION_QUEUE,
        (job: Parameters<typeof handleAccountAutoSyncRequisitionJob>[0]) => handleAccountAutoSyncRequisitionJob(job, h as unknown as Parameters<typeof handleAccountAutoSyncRequisitionJob>[1]),
        { expectedRetry: isBankSyncRunOutcome },
      )([pgBossJob(bankPayload(), { id, retryCount: 0, retryLimit: 3 }) as Parameters<typeof handleAccountAutoSyncRequisitionJob>[0]]);

      /** What the transaction phase answers when the bank no longer gives access to any account. */
      function everyAccountGone() {
        const h = harness();
        h.accountService.syncAccountsForRequisition.mockResolvedValueOnce({ failedAccountIds: [], status: 'completed' } as { status: string });
        h.transactionService.syncTransactionsForRequisition.mockResolvedValueOnce({ accountsProcessed: 0, everyAccountRejected: true, failedAccountIds: [], status: 'failed', unavailableAccountIds: ['acc-closed'] });
        return h;
      }

      it('finishes the run as account_unavailable, without a retry and without a Sentry event, when another account synced', async () => {
        const h = harness();
        h.accountService.syncAccountsForRequisition.mockResolvedValueOnce({ failedAccountIds: [], status: 'completed' } as { status: string });
        h.transactionService.syncTransactionsForRequisition.mockResolvedValueOnce({ accountsProcessed: 1, failedAccountIds: [], status: 'partial', unavailableAccountIds: ['acc-closed'] });

        // Resolves: pg-boss completes the job rather than retrying it.
        await work(h, 'eb-gone-1');

        expect(h.bankSyncIncidentService.finalizeAttempt).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ errorCategory: 'provider', errorCode: 'account_unavailable', final: true, result: 'partial' }));
        expect(sentry.captureException).not.toHaveBeenCalled();
      });

      // A connection that syncs nothing must not go silent: it asks whether the consent ended, and
      // otherwise fails in a way the "sync failing" alert counts.
      it('asks whether the consent ended when every account is gone, and records consent_expired when it has', async () => {
        const h = everyAccountGone();
        h.connectionSyncState.checkConsent.mockResolvedValueOnce('ended');

        await work(h, 'eb-all-gone-ended');

        expect(h.connectionSyncState.checkConsent).toHaveBeenCalledWith(20);
        expect(h.bankSyncIncidentService.finalizeAttempt).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ errorCode: 'consent_expired', final: true, result: 'failed' }));
      });

      it('records a final failure that builds the sync-failing streak when every account is gone and the consent is alive', async () => {
        const h = everyAccountGone();

        // Resolves: a retry would get the same answer, so pg-boss completes the job.
        await work(h, 'eb-all-gone-active');

        expect(h.connectionSyncState.checkConsent).toHaveBeenCalledWith(20);
        expect(h.bankSyncIncidentService.finalizeAttempt).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ errorCode: 'transaction_phase_failed', final: true, result: 'failed' }));
        expect(sentry.captureException).not.toHaveBeenCalled();
        // A final, failed run is what the streak counts (`bank-sync-alert-health.repository.ts`), and
        // its code is one the alert acts on once the streak is 48 hours old.
        const [recorded] = h.bankSyncIncidentService.finalizeAttempt.mock.calls[0] as unknown as [{ errorCode: string }];
        const now = new Date('2026-11-09T09:00:00.000Z');
        const decision = decideBankSyncAlert({ accessValidUntil: new Date(now.getTime() + 90 * DAY_MS), failureStreak: { latestErrorCode: recorded.errorCode, since: new Date(now.getTime() - 2 * DAY_MS) }, lastSyncAttemptAt: now, renewed: false, status: EnableBankingConnectionStatus.LINKED }, now);
        expect(decision?.event).toBe('sync_failing');
      });

      it('still retries and reports another account that failed in the same run', async () => {
        const h = harness();
        h.accountService.syncAccountsForRequisition.mockResolvedValueOnce({ failedAccountIds: [], status: 'completed' } as { status: string });
        h.transactionService.syncTransactionsForRequisition.mockImplementationOnce((_input: unknown, deps: { reportAccountFailure: AccountFailureReporter }) => {
          deps.reportAccountFailure(new ProviderTimeoutError('Enable Banking request timed out waiting for the bank'), { tags: { accountId: 'acc-slow', requisitionId: 'session-20', stage: 'transaction-phase' } });
          return Promise.resolve({ failedAccountIds: ['acc-slow'], reportedErrorCode: 'timeout', status: 'failed', unavailableAccountIds: ['acc-closed'] });
        });

        await expect(work(h, 'eb-gone-2')).rejects.toThrow('failed');

        expect(h.bankSyncIncidentService.finalizeAttempt).toHaveBeenCalledWith(expect.objectContaining({ errorCode: 'timeout', final: false, result: 'failed' }));
        expect(sentry.captureException).toHaveBeenCalledExactlyOnceWith(expect.any(ProviderTimeoutError), expect.anything());
      });
    });

    // A household's own Enable Banking application stopped being active: the run read as Enable
    // Banking being down, was retried, and reached Sentry on every run.
    describe('an Enable Banking application that is not active', () => {
      const work = (h: ReturnType<typeof harness>, id: string) => instrumentedBatch(
        ACCOUNT_AUTO_SYNC_REQUISITION_QUEUE,
        (job: Parameters<typeof handleAccountAutoSyncRequisitionJob>[0]) => handleAccountAutoSyncRequisitionJob(job, h as unknown as Parameters<typeof handleAccountAutoSyncRequisitionJob>[1]),
        { expectedRetry: isBankSyncRunOutcome },
      )([pgBossJob(bankPayload(), { id, retryCount: 0, retryLimit: 3 }) as Parameters<typeof handleAccountAutoSyncRequisitionJob>[0]]);

      function refusedOnEveryAccount() {
        const h = harness();
        const phase = (_input: unknown, deps: { reportAccountFailure: AccountFailureReporter }) => {
          for (const accountId of ['acc-1', 'acc-2']) deps.reportAccountFailure(new ProviderApplicationInactiveError(), { tags: { accountId, requisitionId: 'session-20', stage: 'account-phase' } });
          return Promise.resolve({ failedAccountIds: ['acc-1', 'acc-2'], reportedErrorCode: 'provider_application_inactive', status: 'failed' });
        };
        h.accountService.syncAccountsForRequisition.mockImplementationOnce(phase as unknown as () => Promise<{ status: string }>);
        return h;
      }

      it('finishes the run under its own code, without a retry, a Sentry event or a consent check', async () => {
        const h = refusedOnEveryAccount();

        // Resolves: pg-boss completes the job rather than retrying it.
        await work(h, 'eb-app-inactive-1');

        expect(h.bankSyncIncidentService.finalizeAttempt).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ errorCode: 'provider_application_inactive', final: true, result: 'failed' }));
        // The consent is the bank's and still holds: nothing asks about it, so nothing ends it.
        expect(h.connectionSyncState.checkConsent).not.toHaveBeenCalled();
        expect(sentry.captureException).not.toHaveBeenCalled();
      });

      it('counts towards the sync-failing alert', async () => {
        const h = refusedOnEveryAccount();
        await work(h, 'eb-app-inactive-2');

        const [recorded] = h.bankSyncIncidentService.finalizeAttempt.mock.calls[0] as unknown as [{ errorCode: string }];
        const now = new Date('2026-11-09T09:00:00.000Z');
        const decision = decideBankSyncAlert({ accessValidUntil: new Date(now.getTime() + 90 * DAY_MS), failureStreak: { latestErrorCode: recorded.errorCode, since: new Date(now.getTime() - 2 * DAY_MS) }, lastSyncAttemptAt: now, renewed: false, status: EnableBankingConnectionStatus.LINKED }, now);
        expect(decision?.event).toBe('sync_failing');
      });

      it('finishes a run the provider refused before any account, under the same code', async () => {
        const h = harness();
        provider.preflight.mockRejectedValueOnce(new ProviderApplicationInactiveError());

        await work(h, 'eb-app-inactive-3');

        expect(h.bankSyncIncidentService.finalizeAttempt).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ errorCode: 'provider_application_inactive', final: true, result: 'failed' }));
      });
    });

    it('records what the aggregator reported instead of a generic code for a partial or failed run', async () => {
      const partial = harness();
      partial.accountService.syncAccountsForRequisition.mockResolvedValueOnce({ reportedErrorCode: 'institution_action_required', status: 'partial' } as { status: string });
      await expect(run(partial, 'sfin-partial')).rejects.toThrow('partial');
      expect(partial.bankSyncIncidentService.finalizeAttempt).toHaveBeenCalledWith(expect.objectContaining({ errorCategory: 'provider', errorCode: 'institution_action_required', result: 'partial' }));

      const failed = harness();
      failed.accountService.syncAccountsForRequisition.mockResolvedValueOnce({ reportedErrorCode: 'unsupported_currency', status: 'failed' } as { status: string });
      await expect(run(failed, 'sfin-failed')).rejects.toThrow('failed');
      expect(failed.bankSyncIncidentService.finalizeAttempt).toHaveBeenCalledWith(expect.objectContaining({ errorCategory: 'data_validation', errorCode: 'unsupported_currency', result: 'failed' }));
    });

    it('records the attempt before a failing provider call, so the retry waits out the interval', async () => {
      const h = harness();
      h.accountService.syncAccountsForRequisition.mockRejectedValueOnce(Object.assign(new Error('bank unreachable'), { name: 'ProviderUnavailableError', status: 503 }));
      await expect(run(h, 'eb-attempt-failure')).rejects.toThrow('bank unreachable');
      expect(h.connectionSyncState.markAttempt).toHaveBeenCalledWith(20);
    });

    it('still syncs when the attempt time cannot be recorded', async () => {
      const h = harness();
      h.connectionSyncState.markAttempt.mockRejectedValueOnce(new Error('db down'));
      await expect(run(h, 'eb-attempt-write-failed')).resolves.toBe(true);
      expect(h.accountService.syncAccountsForRequisition).toHaveBeenCalledTimes(1);
    });
  });
});
