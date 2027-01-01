import { beforeEach, describe, expect, it, vi } from 'vitest';

const sentry = vi.hoisted(() => ({ captureException: vi.fn() }));
vi.mock('@sentry/node', () => ({ captureException: sentry.captureException }));

import { connectionRef, providerFromClient } from '@service/bank-providers/__tests__/helpers';
import { ProviderApplicationInactiveError, ProviderTimeoutError, UserActionRequiredError } from '@service/bank-providers/errors';
import {
  BANK_SYNC_RUN_BUDGET_MS,
  classifyBankSyncError,
  runBankSyncPhases,
  safeAccountCount,
  safeInstitutionId,
} from '@service/bank-sync-run/bank-sync-run';

const PERMANENT_INITIAL = ['BadRequestError', 'ConflictError', 'NotFoundError', 'ValidationError'];
const PERMANENT_AUTO = [...PERMANENT_INITIAL, 'EnableBankingCredentialInvalidError'];
const AUTO_AUTH_OVERRIDE = [
  { code: 'authentication', match: (error: unknown) => error instanceof Error && error.name === 'EnableBankingCredentialInvalidError' },
] as const;

describe('safeAccountCount', () => {
  it('passes through non-negative integers', () => {
    expect(safeAccountCount(0)).toBe(0);
    expect(safeAccountCount(3)).toBe(3);
  });

  it('drops non-integers and negatives', () => {
    expect(safeAccountCount(undefined)).toBeUndefined();
    expect(safeAccountCount(1.5)).toBeUndefined();
    expect(safeAccountCount(-1)).toBeUndefined();
  });
});

describe('safeInstitutionId', () => {
  it('keeps a single valid id', () => {
    expect(safeInstitutionId(['inst-1'])).toBe('inst-1');
  });

  it('drops empty, multi-id, or malformed values', () => {
    expect(safeInstitutionId(undefined)).toBeUndefined();
    expect(safeInstitutionId([])).toBeUndefined();
    expect(safeInstitutionId(['a', 'b'])).toBeUndefined();
    expect(safeInstitutionId(['has space'])).toBeUndefined();
  });
});

describe('classifyBankSyncError', () => {
  it('marks initial-sync permanent error names as permanent with invalid_requisition', () => {
    const result = classifyBankSyncError(new Error('bad'), { permanentErrorNames: PERMANENT_INITIAL });
    // BadRequestError isn't in the list above; use one that is.
    const notFound = classifyBankSyncError(Object.assign(new Error('x'), { name: 'NotFoundError' }), { permanentErrorNames: PERMANENT_INITIAL });
    expect(notFound).toEqual({ code: 'invalid_requisition', isPermanent: true });
    expect(result.code).toBe('internal');
  });

  it('treats status 400/404 as permanent even when the name is unknown', () => {
    const result = classifyBankSyncError(Object.assign(new Error('x'), { status: 400 }), { permanentErrorNames: [] });
    expect(result).toEqual({ code: 'invalid_requisition', isPermanent: true });
  });

  it('maps ETIMEDOUT/ECONNREFUSED to timeout/provider_unavailable', () => {
    expect(classifyBankSyncError(Object.assign(new Error('x'), { code: 'ETIMEDOUT' }), { permanentErrorNames: [] })).toEqual({ code: 'timeout', isPermanent: false });
    expect(classifyBankSyncError(Object.assign(new Error('x'), { code: 'ECONNREFUSED' }), { permanentErrorNames: [] })).toEqual({ code: 'provider_unavailable', isPermanent: false });
  });

  it('falls back to internal for unknown transient errors', () => {
    expect(classifyBankSyncError(new Error('boom'), { permanentErrorNames: [] })).toEqual({ code: 'internal', isPermanent: false });
  });

  it('classifies a provider rate limit as rate_limited, not permanent, and keeps Retry-After', () => {
    const limited = Object.assign(new Error('slow down'), { name: 'TooManyRequestsError', retryAfter: 3600, status: 429 });
    expect(classifyBankSyncError(limited, { permanentErrorNames: PERMANENT_AUTO })).toEqual({ code: 'rate_limited', isPermanent: false, retryAfterSeconds: 3600 });
    const noHint = Object.assign(new Error('slow down'), { status: 429 });
    expect(classifyBankSyncError(noHint, { permanentErrorNames: [] })).toEqual({ code: 'rate_limited', isPermanent: false });
  });

  it('finishes a run the provider refused because the application is not active, under its own code', () => {
    expect(classifyBankSyncError(new ProviderApplicationInactiveError(), { permanentErrorNames: PERMANENT_AUTO })).toEqual({ code: 'provider_application_inactive', isPermanent: true });
  });

  it('applies auto-sync extra codes for credential failures', () => {
    const credError = new Error('cred invalid');
    credError.name = 'EnableBankingCredentialInvalidError';
    const result = classifyBankSyncError(credError, { extraCodes: AUTO_AUTH_OVERRIDE, permanentErrorNames: PERMANENT_AUTO });
    expect(result).toEqual({ code: 'authentication', isPermanent: true });
  });
});

describe('runBankSyncPhases', () => {
  const correlationId = 'corr-1';
  const queueJobId = 'job-1';
  const key = 12;
  const connection = connectionRef(key);
  const provider = providerFromClient({ account: () => ({}) });

  function harness() {
    return {
      accountService: { syncAccountsForRequisition: vi.fn() },
      transactionService: { syncTransactionsForRequisition: vi.fn() },
    };
  }

  beforeEach(() => vi.clearAllMocks());

  it('returns full_success when both phases succeed', async () => {
    const h = harness();
    const enqueue = { send: vi.fn(), sendAfter: vi.fn() };
    h.accountService.syncAccountsForRequisition.mockResolvedValueOnce({ accountsTotal: 3, institutionIds: ['inst-1'], status: 'completed' });
    h.transactionService.syncTransactionsForRequisition.mockResolvedValueOnce({ status: 'completed' });
    const result = await runBankSyncPhases({
      accountService: h.accountService,
      connection,
      correlationId,
      enqueue,
      fetchWindowDays: 365,
      provider,
      queueJobId,
      transactionService: h.transactionService,
    });
    expect(result.status).toBe('full_success');
    expect(result.account).toEqual({ accountsTotal: 3, institutionIds: ['inst-1'], status: 'full_success' });
    expect(result.failedAt).toBeUndefined();
    expect(h.transactionService.syncTransactionsForRequisition).toHaveBeenCalledWith(expect.any(Object), expect.objectContaining({ enqueue, provider }));
  });

  it('returns failed at the account phase without running transaction', async () => {
    const h = harness();
    h.accountService.syncAccountsForRequisition.mockResolvedValueOnce({ status: 'failed' });
    const result = await runBankSyncPhases({
      accountService: h.accountService,
      connection,
      correlationId,
      fetchWindowDays: 365,
      provider,
      queueJobId,
      transactionService: h.transactionService,
    });
    expect(result.status).toBe('failed');
    expect(result.failedAt).toBe('account');
    expect(h.transactionService.syncTransactionsForRequisition).not.toHaveBeenCalled();
  });

  it('returns failed at the transaction phase when account succeeded', async () => {
    const h = harness();
    h.accountService.syncAccountsForRequisition.mockResolvedValueOnce({ status: 'completed' });
    h.transactionService.syncTransactionsForRequisition.mockResolvedValueOnce({ status: 'failed' });
    const result = await runBankSyncPhases({
      accountService: h.accountService,
      connection,
      correlationId,
      fetchWindowDays: 365,
      provider,
      queueJobId,
      transactionService: h.transactionService,
    });
    expect(result.status).toBe('failed');
    expect(result.failedAt).toBe('transaction');
  });

  it('collapses either-side partial into partial', async () => {
    const h = harness();
    h.accountService.syncAccountsForRequisition.mockResolvedValueOnce({ status: 'completed' });
    h.transactionService.syncTransactionsForRequisition.mockResolvedValueOnce({ status: 'partial' });
    const result = await runBankSyncPhases({
      accountService: h.accountService,
      connection,
      correlationId,
      fetchWindowDays: 365,
      provider,
      queueJobId,
      transactionService: h.transactionService,
    });
    expect(result.status).toBe('partial');
  });

  describe('accounts that stay with a household their owner left', () => {
    const run = (h: ReturnType<typeof harness>) => runBankSyncPhases({ accountService: h.accountService, connection, correlationId, fetchWindowDays: 5, provider, queueJobId, transactionService: h.transactionService });

    it('finishes, without a retry, a run whose every account stays there', async () => {
      const h = harness();
      h.accountService.syncAccountsForRequisition.mockResolvedValueOnce({ failedAccountIds: [], reportedErrorCode: 'account_in_other_household', status: 'failed' });

      expect(await run(h)).toMatchObject({ failedAt: 'account', failureRetryable: false, reportedErrorCode: 'account_in_other_household', status: 'failed' });
      expect(h.transactionService.syncTransactionsForRequisition).not.toHaveBeenCalled();
    });

    it('still retries an account phase that failed for another reason', async () => {
      const h = harness();
      h.accountService.syncAccountsForRequisition.mockResolvedValueOnce({ failedAccountIds: ['acc-1'], status: 'failed' });

      expect((await run(h)).failureRetryable).toBeUndefined();
    });
  });

  describe('an Enable Banking application that is not active', () => {
    const run = (h: ReturnType<typeof harness>) => runBankSyncPhases({ accountService: h.accountService, connection, correlationId, fetchWindowDays: 5, provider, queueJobId, transactionService: h.transactionService });

    it('finishes, without a retry, a failed run recorded under it', async () => {
      const h = harness();
      h.accountService.syncAccountsForRequisition.mockResolvedValueOnce({ failedAccountIds: ['acc-1'], reportedErrorCode: 'provider_application_inactive', status: 'failed' });

      expect(await run(h)).toMatchObject({ failedAt: 'account', failureRetryable: false, reportedErrorCode: 'provider_application_inactive', status: 'failed' });
    });

    it('finishes, without a retry, a partial run recorded under it: the next call is refused too', async () => {
      const h = harness();
      h.accountService.syncAccountsForRequisition.mockResolvedValueOnce({ failedAccountIds: [], status: 'completed' });
      h.transactionService.syncTransactionsForRequisition.mockResolvedValueOnce({ accountsProcessed: 1, failedAccountIds: ['acc-2'], reportedErrorCode: 'provider_application_inactive', status: 'partial' });

      expect(await run(h)).toMatchObject({ partialRetryable: false, reportedErrorCode: 'provider_application_inactive', status: 'partial' });
    });

    it('sends Sentry nothing for the accounts it stopped, and still reports another failure', async () => {
      const h = harness();
      h.accountService.syncAccountsForRequisition.mockImplementationOnce((_input: unknown, deps: { reportAccountFailure: (error: unknown, context: { tags: Record<string, string> }) => void }) => {
        deps.reportAccountFailure(new ProviderApplicationInactiveError(), { tags: { accountId: 'acc-1', stage: 'account-phase' } });
        deps.reportAccountFailure(new ProviderApplicationInactiveError(), { tags: { accountId: 'acc-2', stage: 'account-phase' } });
        deps.reportAccountFailure(new TypeError('ours'), { tags: { accountId: 'acc-3', stage: 'account-phase' } });
        return Promise.resolve({ failedAccountIds: ['acc-1', 'acc-2', 'acc-3'], reportedErrorCode: 'provider_application_inactive', status: 'failed' });
      });

      await run(h);

      expect(sentry.captureException).toHaveBeenCalledExactlyOnceWith(expect.any(TypeError), expect.anything());
    });
  });

  // Enable Banking refusing the key, or SimpleFIN's own `gen.auth`: both hold for every call.
  describe('an aggregator that refuses the sign-in', () => {
    const run = (h: ReturnType<typeof harness>) => runBankSyncPhases({ accountService: h.accountService, connection, correlationId, fetchWindowDays: 5, provider, queueJobId, transactionService: h.transactionService });

    it('finishes, without a retry, a failed run recorded under it', async () => {
      const h = harness();
      h.accountService.syncAccountsForRequisition.mockResolvedValueOnce({ failedAccountIds: ['acc-1'], reportedErrorCode: 'authentication', status: 'failed' });

      expect(await run(h)).toMatchObject({ failedAt: 'account', failureRetryable: false, reportedErrorCode: 'authentication', status: 'failed' });
    });

    it('finishes, without a retry, a partial run recorded under it', async () => {
      const h = harness();
      h.accountService.syncAccountsForRequisition.mockResolvedValueOnce({ failedAccountIds: [], status: 'completed' });
      h.transactionService.syncTransactionsForRequisition.mockResolvedValueOnce({ accountsProcessed: 1, failedAccountIds: ['acc-2'], reportedErrorCode: 'authentication', status: 'partial' });

      expect(await run(h)).toMatchObject({ partialRetryable: false, reportedErrorCode: 'authentication', status: 'partial' });
    });
  });

  describe('a partial run with balances the bank did not give', () => {
    const run = (h: ReturnType<typeof harness>) => runBankSyncPhases({ accountService: h.accountService, connection, correlationId, fetchWindowDays: 5, provider, queueJobId, transactionService: h.transactionService });

    it('is recorded as balance_unavailable when that is all it is short of', async () => {
      const h = harness();
      h.accountService.syncAccountsForRequisition.mockResolvedValueOnce({ balanceUnavailableAccountIds: ['acc-1'], balanceUnavailableCode: 'institution_unavailable', balanceUnavailableRetryable: false, failedAccountIds: [], status: 'partial' });
      h.transactionService.syncTransactionsForRequisition.mockResolvedValueOnce({ status: 'completed' });

      expect(await run(h)).toMatchObject({ partialRetryable: false, reportedErrorCode: 'balance_unavailable', status: 'partial' });
    });

    it('keeps the code of what else went wrong when an account failed too', async () => {
      const h = harness();
      h.accountService.syncAccountsForRequisition.mockResolvedValueOnce({ balanceUnavailableAccountIds: ['acc-1'], balanceUnavailableCode: 'provider_unavailable', balanceUnavailableRetryable: true, failedAccountIds: ['acc-2'], status: 'partial' });
      h.transactionService.syncTransactionsForRequisition.mockResolvedValueOnce({ status: 'completed' });

      expect(await run(h)).toMatchObject({ reportedErrorCode: 'provider_unavailable', status: 'partial' });
    });

    it('keeps the code of what else went wrong when transactions failed on an account too', async () => {
      const h = harness();
      h.accountService.syncAccountsForRequisition.mockResolvedValueOnce({ balanceUnavailableAccountIds: ['acc-1'], failedAccountIds: [], status: 'partial' });
      h.transactionService.syncTransactionsForRequisition.mockResolvedValueOnce({ status: 'partial' });

      expect((await run(h)).reportedErrorCode).not.toBe('balance_unavailable');
    });

    it('names to the transaction phase the accounts whose derived balance the bank replaced', async () => {
      const h = harness();
      h.accountService.syncAccountsForRequisition.mockResolvedValueOnce({ derivedBalanceReplacedAccountIds: ['acc-1'], failedAccountIds: [], status: 'completed' });
      h.transactionService.syncTransactionsForRequisition.mockResolvedValueOnce({ status: 'completed' });

      await run(h);

      expect(h.transactionService.syncTransactionsForRequisition).toHaveBeenCalledWith(expect.objectContaining({ derivedBalanceReplacedAccountIds: ['acc-1'] }), expect.anything());
    });
  });

  describe('accounts the bank no longer gives access to', () => {
    const run = (h: ReturnType<typeof harness>) => runBankSyncPhases({ accountService: h.accountService, connection, correlationId, fetchWindowDays: 5, provider, queueJobId, transactionService: h.transactionService });

    it('finishes, without a retry, a run where another account synced, recorded as account_unavailable', async () => {
      const h = harness();
      // The gone account's balance was skipped as a refused one, which alone is never retried either.
      h.accountService.syncAccountsForRequisition.mockResolvedValueOnce({ balanceUnavailableAccountIds: ['acc-gone'], balanceUnavailableCode: 'institution_unavailable', balanceUnavailableRetryable: false, failedAccountIds: [], status: 'partial' });
      h.transactionService.syncTransactionsForRequisition.mockResolvedValueOnce({ accountsProcessed: 1, failedAccountIds: [], status: 'partial', unavailableAccountIds: ['acc-gone'] });

      expect(await run(h)).toMatchObject({ partialRetryable: false, reportedErrorCode: 'account_unavailable', status: 'partial' });
    });

    it('fails a run where every account is gone, under the phase\'s own code, without a retry, and asks about the consent', async () => {
      const h = harness();
      h.accountService.syncAccountsForRequisition.mockResolvedValueOnce({ balanceUnavailableAccountIds: ['acc-gone'], balanceUnavailableCode: 'institution_unavailable', balanceUnavailableRetryable: false, failedAccountIds: [], status: 'partial' });
      h.transactionService.syncTransactionsForRequisition.mockResolvedValueOnce({ accountsProcessed: 0, everyAccountRejected: true, failedAccountIds: [], status: 'failed', unavailableAccountIds: ['acc-gone'] });

      const result = await run(h);

      expect(result).toMatchObject({ everyAccountRejected: true, failedAt: 'transaction', failureRetryable: false, status: 'failed' });
      expect(result.reportedErrorCode).toBeUndefined();
    });

    it('still retries an all-gone run when the account phase failed to store a new account', async () => {
      const h = harness();
      h.accountService.syncAccountsForRequisition.mockResolvedValueOnce({ failedAccountIds: ['acc-new'], status: 'partial' });
      h.transactionService.syncTransactionsForRequisition.mockResolvedValueOnce({ accountsProcessed: 0, everyAccountRejected: true, failedAccountIds: [], status: 'failed', unavailableAccountIds: ['acc-gone'] });

      const result = await run(h);

      expect(result).toMatchObject({ failedAt: 'transaction', status: 'failed' });
      expect(result.failureRetryable).toBeUndefined();
    });

    it('still retries a failed run when another account failed for another reason', async () => {
      const h = harness();
      h.accountService.syncAccountsForRequisition.mockResolvedValueOnce({ failedAccountIds: [], status: 'completed' });
      h.transactionService.syncTransactionsForRequisition.mockResolvedValueOnce({ accountsProcessed: 0, failedAccountIds: ['acc-slow'], reportedErrorCode: 'timeout', status: 'failed', unavailableAccountIds: ['acc-gone'] });

      const result = await run(h);

      expect(result).toMatchObject({ reportedErrorCode: 'timeout', status: 'failed' });
      expect(result.failureRetryable).toBeUndefined();
    });

    it('keeps the code and the retry of another account that failed alongside', async () => {
      const h = harness();
      h.accountService.syncAccountsForRequisition.mockResolvedValueOnce({ failedAccountIds: [], status: 'completed' });
      h.transactionService.syncTransactionsForRequisition.mockResolvedValueOnce({ accountsProcessed: 1, failedAccountIds: ['acc-slow'], reportedErrorCode: 'timeout', status: 'partial', unavailableAccountIds: ['acc-gone'] });

      const result = await run(h);

      expect(result).toMatchObject({ reportedErrorCode: 'timeout', status: 'partial' });
      expect(result.partialRetryable).toBeUndefined();
    });

    it('keeps a failure the transaction phase could not name, so the worker records it as one', async () => {
      const h = harness();
      h.accountService.syncAccountsForRequisition.mockResolvedValueOnce({ failedAccountIds: [], status: 'completed' });
      h.transactionService.syncTransactionsForRequisition.mockResolvedValueOnce({ accountsProcessed: 1, failedAccountIds: ['acc-2'], status: 'partial', unavailableAccountIds: ['acc-gone'] });

      const result = await run(h);

      expect(result.reportedErrorCode).toBeUndefined();
      expect(result.partialRetryable).toBeUndefined();
    });

    it('still retries when a balance on another account may come back', async () => {
      const h = harness();
      h.accountService.syncAccountsForRequisition.mockResolvedValueOnce({ balanceUnavailableAccountIds: ['acc-2'], balanceUnavailableCode: 'provider_unavailable', balanceUnavailableRetryable: true, failedAccountIds: [], status: 'partial' });
      h.transactionService.syncTransactionsForRequisition.mockResolvedValueOnce({ accountsProcessed: 1, failedAccountIds: [], status: 'partial', unavailableAccountIds: ['acc-gone'] });

      const result = await run(h);

      expect(result).toMatchObject({ reportedErrorCode: 'account_unavailable', status: 'partial' });
      expect(result.partialRetryable).toBeUndefined();
    });
  });

  it('stops after a rate-limited account phase, even a partial one, and reports the rate limit', async () => {
    const h = harness();
    h.accountService.syncAccountsForRequisition.mockResolvedValueOnce({ rateLimited: { retryAfterSeconds: 120 }, status: 'partial' });
    const result = await runBankSyncPhases({
      accountService: h.accountService,
      connection,
      correlationId,
      fetchWindowDays: 5,
      provider,
      queueJobId,
      transactionService: h.transactionService,
    });
    expect(result).toMatchObject({ failedAt: 'account', rateLimited: { retryAfterSeconds: 120 }, status: 'partial' });
    expect(h.transactionService.syncTransactionsForRequisition).not.toHaveBeenCalled();
  });

  it('reports a rate-limited transaction phase', async () => {
    const h = harness();
    h.accountService.syncAccountsForRequisition.mockResolvedValueOnce({ status: 'completed' });
    h.transactionService.syncTransactionsForRequisition.mockResolvedValueOnce({ rateLimited: {}, status: 'failed' });
    const result = await runBankSyncPhases({
      accountService: h.accountService,
      connection,
      correlationId,
      fetchWindowDays: 5,
      provider,
      queueJobId,
      transactionService: h.transactionService,
    });
    expect(result).toMatchObject({ failedAt: 'transaction', rateLimited: {}, status: 'failed' });
  });

  it('reports when the failed phase had every account rejected', async () => {
    const h = harness();
    h.accountService.syncAccountsForRequisition.mockResolvedValueOnce({ everyAccountRejected: true, status: 'failed' });
    const result = await runBankSyncPhases({
      accountService: h.accountService,
      connection,
      correlationId,
      fetchWindowDays: 5,
      provider,
      queueJobId,
      transactionService: h.transactionService,
    });
    expect(result).toMatchObject({ everyAccountRejected: true, failedAt: 'account', status: 'failed' });
  });

  describe('reporting the accounts a run failed on', () => {
    type Reporter = (error: unknown, context: { extra?: Record<string, unknown>; tags: Record<string, string | undefined> }) => void;
    interface Deps { deadlineAt: number; reportAccountFailure: Reporter }
    const run = (h: ReturnType<typeof harness>) => runBankSyncPhases({ accountService: h.accountService, connection, correlationId, fetchWindowDays: 5, provider, queueJobId, transactionService: h.transactionService });
    const tags = (accountId: string, stage: string) => ({ tags: { accountId, requisitionId: 'sess-1', stage } });
    const slow = () => new ProviderTimeoutError('Enable Banking request timed out waiting for the bank');

    it('sends one event per kind of provider failure, with how many accounts it hit', async () => {
      const h = harness();
      const firstTimeout = slow();
      h.accountService.syncAccountsForRequisition.mockImplementationOnce((_input: unknown, deps: Deps) => {
        deps.reportAccountFailure(firstTimeout, { extra: { providerError: { code: 'X' } }, ...tags('acc-1', 'account-phase') });
        return Promise.resolve({ failedAccountIds: ['acc-1'], status: 'partial' });
      });
      h.transactionService.syncTransactionsForRequisition.mockImplementationOnce((_input: unknown, deps: Deps) => {
        deps.reportAccountFailure(slow(), tags('acc-1', 'transaction-phase'));
        deps.reportAccountFailure(slow(), tags('acc-2', 'transaction-phase'));
        deps.reportAccountFailure(new UserActionRequiredError('reconnect'), tags('acc-3', 'transaction-phase'));
        return Promise.resolve({ status: 'failed' });
      });

      await run(h);

      expect(sentry.captureException).toHaveBeenCalledTimes(2);
      expect(sentry.captureException).toHaveBeenCalledWith(firstTimeout, {
        extra: { accountsFailedThisWay: 2, providerError: { code: 'X' }, runStatus: 'failed' },
        tags: { accountId: 'acc-1', correlationId, requisitionId: 'sess-1', stage: 'account-phase' },
      });
      expect(sentry.captureException).toHaveBeenCalledWith(expect.any(UserActionRequiredError), expect.objectContaining({ extra: expect.objectContaining({ accountsFailedThisWay: 1 }) }));
    });

    it('reports a failure of our own straight away, so a timeout on other accounts never hides it', async () => {
      const h = harness();
      const bug = new Error('cannot read properties of undefined');
      h.accountService.syncAccountsForRequisition.mockResolvedValueOnce({ status: 'completed' });
      h.transactionService.syncTransactionsForRequisition.mockImplementationOnce((_input: unknown, deps: Deps) => {
        deps.reportAccountFailure(slow(), tags('acc-1', 'transaction-phase'));
        deps.reportAccountFailure(bug, tags('acc-2', 'transaction-phase'));
        expect(sentry.captureException).toHaveBeenCalledWith(bug, tags('acc-2', 'transaction-phase'));
        return Promise.resolve({ status: 'failed' });
      });

      await run(h);

      expect(sentry.captureException).toHaveBeenCalledTimes(2);
      expect(sentry.captureException).toHaveBeenCalledWith(expect.any(ProviderTimeoutError), expect.anything());
    });

    it('still reports what it collected when a later phase throws', async () => {
      const h = harness();
      h.accountService.syncAccountsForRequisition.mockImplementationOnce((_input: unknown, deps: Deps) => {
        deps.reportAccountFailure(slow(), tags('acc-1', 'account-phase'));
        return Promise.resolve({ failedAccountIds: ['acc-1'], status: 'partial' });
      });
      h.transactionService.syncTransactionsForRequisition.mockRejectedValueOnce(new Error('database went away'));

      await expect(run(h)).rejects.toThrow('database went away');

      expect(sentry.captureException).toHaveBeenCalledExactlyOnceWith(expect.any(ProviderTimeoutError), expect.objectContaining({ extra: expect.objectContaining({ runStatus: 'threw' }) }));
    });

    it('sends nothing for a run no account failed in', async () => {
      const h = harness();
      h.accountService.syncAccountsForRequisition.mockResolvedValueOnce({ status: 'completed' });
      h.transactionService.syncTransactionsForRequisition.mockResolvedValueOnce({ status: 'completed' });

      await run(h);

      expect(sentry.captureException).not.toHaveBeenCalled();
    });

    it('gives both phases one deadline, the run budget from when it started', async () => {
      const h = harness();
      h.accountService.syncAccountsForRequisition.mockResolvedValueOnce({ status: 'completed' });
      h.transactionService.syncTransactionsForRequisition.mockResolvedValueOnce({ status: 'completed' });
      const before = Date.now();

      await run(h);

      const accountDeadline = (h.accountService.syncAccountsForRequisition.mock.calls[0]?.[1] as Deps).deadlineAt;
      expect(accountDeadline).toBeGreaterThanOrEqual(before + BANK_SYNC_RUN_BUDGET_MS);
      expect(accountDeadline).toBeLessThanOrEqual(Date.now() + BANK_SYNC_RUN_BUDGET_MS);
      expect((h.transactionService.syncTransactionsForRequisition.mock.calls[0]?.[1] as Deps).deadlineAt).toBe(accountDeadline);
    });
  });

  it('runs prePhase before the account phase', async () => {
    const h = harness();
    const order: string[] = [];
    h.accountService.syncAccountsForRequisition.mockImplementationOnce(async () => { order.push('account'); return { status: 'completed' }; });
    h.transactionService.syncTransactionsForRequisition.mockImplementationOnce(async () => { order.push('transaction'); return { status: 'completed' }; });
    await runBankSyncPhases({
      accountService: h.accountService,
      connection,
      correlationId,
      fetchWindowDays: 5,
      prePhase: async () => { order.push('pre'); },
      provider,
      queueJobId,
      transactionService: h.transactionService,
    });
    expect(order).toEqual(['pre', 'account', 'transaction']);
  });
});
