import * as Sentry from '@sentry/node';
import type { JobWithMetadata } from 'pg-boss';
import type { Logger } from 'pino';

import { normalizeBankSyncError } from '@app/analytics/bank-sync-contract';
import { DI } from '@app/database/di';
import { type AccountAutoSyncRequisitionJobPayload, buildAccountAutoSyncRequisitionCorrelationId } from '@app/jobs/account-auto-sync.queue';
import type { BackgroundOperationServiceDeps } from '@app/jobs/types';
import { BackgroundOperationStatus } from '@entity/BackgroundOperation';
import { BankConnection } from '@entity/BankConnection';
import schedulerService from '@service/account/account-auto-sync-scheduler.service';
import accountInitialSyncAccountService from '@service/account/account-initial-sync-account.service';
import accountInitialSyncTransactionService from '@service/account/account-initial-sync-transaction.service';
import { bankConnectionSyncState } from '@service/bank-providers/bank-connection-sync-state.service';
import { bankConnectionRef, getBankProvider } from '@service/bank-providers/registry';
import {
  BankSyncRunOutcomeError,
  classifyBankSyncError,
  runBankSyncPhases,
  safeAccountCount,
  safeInstitutionId,
} from '@service/bank-sync-run/bank-sync-run';
import { BankSyncIncidentService } from '@service/bank-sync/bank-sync-incident.service';
import { SCHEDULED_SYNC_WINDOW } from '@service/bank-sync/sync-window';
import { promoteStandbyConnections } from '@service/enable-banking/account-standby.service';
import backgroundOperationService from '@service/operations/background-operation.service';
import { type JobLease, JobLeaseError } from '@service/operations/job-lease';
import { finishLeasedJob, type JobLeaseService, releaseLeasedJob, runWithJobLease } from '@service/operations/leased-job';
import type { Enqueue } from '@service/queue/enqueue';
import type { PgBossLike } from '@service/queue/pgboss-client';
import { EnableBankingCredentialInvalidError } from '@utils/errors';
import logger from '@utils/logger';

type BgDeps = JobLeaseService & Pick<BackgroundOperationServiceDeps, 'createQueuedOperation'>;

interface ConnectionSyncStateDeps {
  checkConsent: (bankConnectionKey: number) => Promise<'active' | 'ended' | 'unknown'>;
  deferNextSync: (bankConnectionKey: number, retryAfterSeconds?: number) => Promise<Date | undefined>;
  markAttempt: (bankConnectionKey: number) => Promise<Date | undefined>;
}

interface IncidentDeps {
  assertIncident: (input: { correlationId: string; flow: 'scheduled-refresh'; incidentId: string; producer: 'pgboss-scheduled'; requisitionId: string; userVisible: false }) => Promise<unknown>;
  completeOrAllocateLegacyIncident?: BankSyncIncidentService['completeOrAllocateLegacyIncident'];
  finalizeAttempt: (input: { accountCount?: number; attempt: number; errorCategory?: string; errorCode?: string; final: boolean; incidentId: string; institutionId?: string; result: 'failed' | 'full_success' | 'partial'; retryAfterSeconds?: number; treatmentEligible: false }) => Promise<unknown>;
  startAttempt: (input: { incidentId: string; queueAttempt: number; queueJobId: string }) => Promise<{ attempt: number; completedAt?: Date; final?: boolean; result?: string }>;
}

// The run's outcome is on its incident and its failure already reported (`runBankSyncPhases`):
// thrown only so pg-boss retries, so the job wrapper keeps it out of Sentry.
class AccountAutoSyncOutcomeError extends BankSyncRunOutcomeError {}
class AccountAutoSyncPersistenceError extends Error {}

// `EnableBankingCredentialInvalidError`: a per-user BYOK credential that's
// missing/inactive/undecryptable can't be fixed by pg-boss retrying the same job — only the
// user re-entering it in Settings can, so it's treated the same as the other permanent,
// "retrying can't possibly help" error names below.
const PERMANENT_AUTO_SYNC_ERROR_NAMES = ['BadRequestError', 'ConflictError', 'EnableBankingCredentialInvalidError', 'NotFoundError', 'ValidationError'];

// Auto-sync classifies a credential failure as `authentication` (existing bank-sync error category/code
// in `analytics/bank-sync-contract.ts`) rather than the generic `invalid_requisition` that the
// shared classifier would otherwise emit for a permanent error.
const AUTO_SYNC_EXTRA_ERROR_CODES = [
  { code: 'authentication', match: (error: unknown) => error instanceof Error && error.name === 'EnableBankingCredentialInvalidError' },
] as const;

interface AccountAutoSyncRequisitionDeps { accountService?: typeof accountInitialSyncAccountService; analyticsOutbox?: unknown; backgroundOperationService?: BgDeps; bankSyncIncidentService?: IncidentDeps; connectionSyncState?: ConnectionSyncStateDeps; enqueue?: Enqueue; logger?: Pick<Logger, 'info' | 'warn'>; transactionService?: typeof accountInitialSyncTransactionService }

/**
 * A delivery that lost its operation to another one (`JobLeaseError`) leaves the operation and
 * its incident attempt alone and completes: the operation is that other delivery's to finish.
 */
export const handleAccountAutoSyncRequisitionJob = async (job: JobWithMetadata<AccountAutoSyncRequisitionJobPayload>, deps: AccountAutoSyncRequisitionDeps = {}) => {
  try {
    return await runAccountAutoSyncRequisitionJob(job, deps);
  } catch (error) {
    if (!(error instanceof JobLeaseError)) throw error;
    (deps.logger ?? logger).warn({ correlationId: job.data.correlationId, jobId: job.id, queueAttempt: job.retryCount + 1 }, 'Account auto sync attempt no longer holds its operation; leaving it to the attempt that does');
    return false;
  }
};

const runAccountAutoSyncRequisitionJob = async (job: JobWithMetadata<AccountAutoSyncRequisitionJobPayload>, deps: AccountAutoSyncRequisitionDeps) => {
  const bg = deps.backgroundOperationService ?? backgroundOperationService;
  const jobData = job.data;
  // A payload with a provider and a `bankConnectionKey` is a `BankProvider` job. Anything else is
  // a legacy requisition job and is rejected rather than coerced, since the two key fields index
  // different tables.
  const isBankProviderJob = jobData.provider !== undefined && 'bankConnectionKey' in jobData;
  const syncTargetKeyRaw = isBankProviderJob ? jobData.bankConnectionKey : undefined;
  const requisitionId = isBankProviderJob ? jobData.connectionId : undefined;
  const { correlationId } = jobData;
  const key = Number(syncTargetKeyRaw);
  const scheduleRunId = jobData.scheduleRunId || (syncTargetKeyRaw ? scheduleRunIdFromCorrelation(correlationId, syncTargetKeyRaw) : undefined);
  if (!isBankProviderJob || !correlationId || !requisitionId || !scheduleRunId || !syncTargetKeyRaw || !Number.isSafeInteger(key) || key <= 0
    || correlationId !== buildAccountAutoSyncRequisitionCorrelationId(scheduleRunId, syncTargetKeyRaw)) throw new Error('Account auto sync payload is invalid');
  const connection = await DI.em.findOne(BankConnection, { bankConnectionKey: key, deletedAt: undefined });
  if (!connection) throw new Error('Account auto sync job references a missing bank connection');
  const provider = getBankProvider(connection.provider);
  if (!provider) throw new Error('Account auto sync job references a disabled bank provider');
  const connectionRef = bankConnectionRef(connection);
  // The lease this delivery claims below, which the incident transaction's transition checks.
  const held: { lease?: JobLease } = {};
  const incidents = deps.bankSyncIncidentService ?? new BankSyncIncidentService({
    em: (await import('@app/database/di')).DI.em,
    transitionBackgroundOperation: async (em, context) => {
      const { lease } = held;
      if (!lease) throw new Error('Account auto sync recorded an outcome before claiming its operation');
      const transition = await backgroundOperationService.applyBankSyncTransition(em, {
        errorCode: context.event.error_code, final: context.event.final, lease,
        result: context.event.result, stage: `account.auto-sync.requisition:${context.event.result}`,
      });
      if (transition !== 'applied') throw new JobLeaseError(transition);
    },
  });
  // Every job is enqueued by this repo's own code and always carries an incidentId (see
  // `account-auto-sync-scheduler.service.ts`).
  const incidentId = jobData.incidentId;
  if (!incidentId) throw new Error('Account auto sync job is missing incidentId');
  await incidents.assertIncident({ correlationId, flow: 'scheduled-refresh', incidentId, producer: 'pgboss-scheduled', requisitionId, userVisible: false });
  const claim = await bg.claimJobLease(correlationId, job.id, job.retryCount + 1);
  if (!claim.claimed) {
    // pg-boss ran this job again while the delivery before it, past its expiry, still runs it.
    if (claim.heldByEarlierAttempt) (deps.logger ?? logger).warn({ correlationId, jobId: job.id, queueAttempt: job.retryCount + 1 }, 'Account auto sync is still held by an earlier attempt of its job; leaving it to that attempt');
    return false;
  }
  const claimedLease = claim.lease;
  held.lease = claimedLease;
  const releaseClaim = async () => {
    if (await bg.releaseJobLease(claimedLease, { errorCode: 'internal', stage: 'account.auto-sync.requisition:persistence-failed' }) === 'lost') throw new JobLeaseError('lost');
  };
  let attempt: number;
  try {
    const started = await incidents.startAttempt({ incidentId, queueAttempt: job.retryCount + 1, queueJobId: job.id });
    attempt = started.attempt;
    if (started.completedAt) {
      if (started.result === 'full_success') return true;
      if (started.final) return false;
      await releaseClaim();
      throw new AccountAutoSyncOutcomeError('Account auto sync queue attempt was already finalized for retry');
    }
  } catch (error) {
    if (error instanceof AccountAutoSyncOutcomeError || error instanceof JobLeaseError) throw error;
    await releaseClaim();
    throw new AccountAutoSyncPersistenceError(String(error));
  }
  const finalize = async (result: 'failed' | 'full_success' | 'partial', errorCode?: string, nonRetryable = false, accountResult?: { accountsTotal?: number; institutionIds?: string[] }, retryAfterSeconds?: number) => {
    let final = result === 'full_success' || nonRetryable || job.retryCount >= job.retryLimit;
    const safe = result === 'full_success' ? undefined : normalizeBankSyncError({ code: errorCode ?? 'provider_unavailable' });
    const record = () => incidents.finalizeAttempt({ accountCount: safeAccountCount(accountResult?.accountsTotal), attempt, errorCategory: safe?.error_category, errorCode: safe?.error_code, final, incidentId, institutionId: safeInstitutionId(accountResult?.institutionIds), result, ...(retryAfterSeconds === undefined ? {} : { retryAfterSeconds }), treatmentEligible: false });
    try {
      try {
        await record();
      } catch (error) {
        if (!(error instanceof JobLeaseError && error.refusal === 'no-retry-left')) throw error;
        // This attempt outlived its job's expiry, and pg-boss's retry has already found the
        // operation held and gone: nothing will run it again, so this outcome is the last.
        (deps.logger ?? logger).warn({ attempt, correlationId, jobId: job.id }, 'Account auto sync outlived its retry; recording this attempt as final');
        // The rolled-back transaction changed entities it shares with this request's entity manager
        // (its fork does not clear them), so the attempt it touched still looks completed: drop
        // them, outside any transaction, and record again from what is stored. Only the
        // connection is detached, and nothing past here reads it.
        DI.em.clear();
        final = true;
        await record();
      }
    } catch (error) {
      if (error instanceof JobLeaseError) throw error;
      await releaseClaim();
      throw new AccountAutoSyncPersistenceError(String(error));
    }
    return final;
  };
  const log = deps.logger ?? logger;
  const syncState = deps.connectionSyncState ?? bankConnectionSyncState;
  // Recorded before the provider call, so a failure also waits out
  // `BANK_SYNC_MIN_INTERVAL_HOURS` instead of spending another of the bank's daily calls. A
  // failed write must not stop a sync that is otherwise fine: the next scan may re-enqueue the
  // connection early, which is the lesser harm.
  const recordAttempt = async () => {
    try {
      await syncState.markAttempt(key);
    } catch (error) {
      log.warn({ bankConnectionKey: key, error: error instanceof Error ? error.message : String(error) }, 'Could not record the bank sync attempt time');
    }
  };
  // A rate limit is final for this run: a pg-boss retry a minute later would only spend more of a
  // quota the bank has already refused. The scheduler picks the connection up again once
  // `nextEligibleSyncAt` (from `Retry-After`, else the default sync interval) has passed.
  const finishRateLimited = async (result: 'failed' | 'partial', retryAfterSeconds: number | undefined, accountResult?: { accountsTotal?: number; institutionIds?: string[] }) => {
    try {
      await syncState.deferNextSync(key, retryAfterSeconds);
    } catch (error) {
      log.warn({ bankConnectionKey: key, error: error instanceof Error ? error.message : String(error) }, 'Could not defer the next sync after a rate limit');
    }
    await finalize(result, 'rate_limited', true, accountResult, retryAfterSeconds);
    return false;
  };
  // Every account rejected with 400/401 usually means the bank ended the consent early. Only the
  // session's own status can tell; a failed check changes nothing and the run fails as before.
  const consentEnded = async () => {
    try {
      return await syncState.checkConsent(key) === 'ended';
    } catch (error) {
      log.warn({ bankConnectionKey: key, error: error instanceof Error ? error.message : String(error) }, 'Bank consent check failed');
      return false;
    }
  };
  try {
    await recordAttempt();
    // The provider's own pre-flight (the Enable Banking BYOK credential check) runs as an
    // *earlier failure point* inside this same try/catch, so it shares the error handling below.
    // A provider throws `UserActionRequiredError`, which `classifyBankSyncError` treats as the
    // permanent `authentication` incident code.
    const phases = await runBankSyncPhases({
      accountService: deps.accountService ?? accountInitialSyncAccountService,
      connection: connectionRef,
      correlationId,
      enqueue: deps.enqueue,
      // Each account from its last successful refresh, so the days of failed runs are fetched too.
      ...SCHEDULED_SYNC_WINDOW,
      prePhase: async () => {
        const { appuserKey } = jobData;
        if (!Number.isSafeInteger(appuserKey) || appuserKey <= 0) throw new EnableBankingCredentialInvalidError('Bank auto sync job has no valid owning appuser');
        await provider.preflight?.(connectionRef);
      },
      provider,
      queueJobId: job.id,
      transactionService: deps.transactionService ?? accountInitialSyncTransactionService,
    });
    if (phases.rateLimited) return await finishRateLimited(phases.status === 'partial' ? 'partial' : 'failed', phases.rateLimited.retryAfterSeconds, phases.account);
    if (phases.status === 'failed' && phases.everyAccountRejected && await consentEnded()) {
      await finalize('failed', 'consent_expired', true, phases.account);
      return false;
    }
    if (phases.status === 'failed') {
      const errorCode = phases.reportedErrorCode ?? (phases.failedAt === 'account' ? 'account_phase_failed' : 'transaction_phase_failed');
      // A run every account of which stays with another household is finished, not retried.
      if (await finalize('failed', errorCode, phases.failureRetryable === false, phases.account)) return false;
      throw new AccountAutoSyncOutcomeError('account.auto-sync.requisition:failed');
    }
    if (phases.status === 'partial') {
      // A run short only of balances the bank refuses is not retried: the retry would be refused too.
      if (await finalize('partial', phases.reportedErrorCode ?? 'data_validation', phases.partialRetryable === false, phases.account)) return false;
      throw new AccountAutoSyncOutcomeError('account.auto-sync.requisition:partial');
    }
    await finalize('full_success', undefined, false, phases.account);
    return true;
  } catch (error) {
    if (error instanceof AccountAutoSyncOutcomeError || error instanceof AccountAutoSyncPersistenceError || error instanceof JobLeaseError) throw error;
    const { code, isPermanent, retryAfterSeconds } = classifyBankSyncError(error, { extraCodes: AUTO_SYNC_EXTRA_ERROR_CODES, permanentErrorNames: PERMANENT_AUTO_SYNC_ERROR_NAMES });
    if (code === 'rate_limited') return await finishRateLimited('failed', retryAfterSeconds);
    const final = await finalize('failed', code, isPermanent);
    if (final) return false;
    throw error;
  }
};

export const handleAccountAutoSyncScheduleJob = async (job: JobWithMetadata<{ correlationId?: string }>, deps: { backgroundOperationService?: BgDeps; boss?: Pick<PgBossLike, 'send'>; logger?: Pick<Logger, 'warn'>; promoteStandbys?: () => Promise<unknown>; schedulerService?: typeof schedulerService } = {}) => {
  const correlationId = job.data.correlationId ?? `account.auto-sync.schedule:${job.id}`;
  const bg = deps.backgroundOperationService ?? backgroundOperationService;
  try { await bg.createQueuedOperation({ correlationId, operationType: 'account.auto-sync.schedule', resourceId: 'account-auto-sync:scheduled-scan' }); } catch (error) { if (!isDuplicate(error)) throw error; }
  return runWithJobLease({ correlationId, job, label: 'Account auto sync schedule', log: deps.logger, service: bg }, async (lease) => {
    // True when no retry is left to run the scan again: the operation is finished, not queued.
    const persistFailure = async (status: BackgroundOperationStatus.FAILED | BackgroundOperationStatus.PARTIAL, stage: string) => {
      if (job.retryCount >= job.retryLimit) {
        await finishLeasedJob(bg, lease, { retryable: false, stage, status });
        return true;
      }
      return await releaseLeasedJob(bg, lease, { stage }) === 'finished';
    };
    try {
      // An account whose own connection ended moves onto another member's live connection that
      // serves it (a joint account both linked), so the scan syncs it through that one, and only
      // that one. Best-effort: a failure here never holds up the rest of the scan.
      await (deps.promoteStandbys ?? (() => promoteStandbyConnections(DI.em)))().catch((error: unknown) => {
        (deps.logger ?? logger).warn({ errorMessage: error instanceof Error ? error.message : undefined }, 'Moving accounts onto standby connections failed; scheduling the rest');
      });
      const result = await (deps.schedulerService ?? schedulerService).enqueueDueAccountSyncs({ boss: deps.boss, scheduleRunId: job.id });
      await bg.heartbeatJobLease(lease, { progress: result, stage: 'account.auto-sync.schedule:scan-complete' });
      const status = result.failed > 0 && result.enqueued + result.skipped > 0 ? BackgroundOperationStatus.PARTIAL : result.failed > 0 ? BackgroundOperationStatus.FAILED : BackgroundOperationStatus.SUCCEEDED;
      const stage = `account.auto-sync.schedule:${status.toLowerCase()}`;
      if (status !== BackgroundOperationStatus.SUCCEEDED) {
        if (await persistFailure(status, stage)) {
          warnDeferredConnections(result, deps.logger ?? logger);
          return false;
        }
        throw new AccountAutoSyncOutcomeError(stage);
      }
      await finishLeasedJob(bg, lease, { retryable: false, stage, status });
      warnDeferredConnections(result, deps.logger ?? logger);
      return true;
    } catch (error) {
      if (error instanceof AccountAutoSyncOutcomeError || error instanceof JobLeaseError) throw error;
      const terminal = await persistFailure(BackgroundOperationStatus.FAILED, 'account.auto-sync.schedule:failed');
      if (terminal) {
        Sentry.captureException(new Error('Account auto sync schedule exhausted after unexpected failure'), { tags: { job: 'account.auto-sync.schedule', stage: 'retries-exhausted' } });
        return false;
      }
      throw error;
    }
  });
};

/**
 * Due connections a finished scan did not send wait for a later one. Said out loud, once per run
 * (not per retry), because a cap set too low for the instance otherwise looks like a successful
 * scan while syncs fall behind. The message names what held the scan back.
 */
function isDuplicate(error: unknown) { return /unique|duplicate|constraint/i.test(String(error instanceof Error ? error.message : error)); }

function scheduleRunIdFromCorrelation(correlationId: string | undefined, requisitionKey: string): string | undefined {
  if (!correlationId) return undefined;
  const prefix = 'account.auto-sync.requisition:';
  const suffix = `:${requisitionKey}`;
  return correlationId.startsWith(prefix) && correlationId.endsWith(suffix) ? correlationId.slice(prefix.length, -suffix.length) : undefined;
}

function warnDeferredConnections(result: { enqueued: number; moreDue?: boolean; rateLimited: number; total: number }, log: Pick<Logger, 'warn'>) {
  if (result.rateLimited <= 0 && !result.moreDue) return;
  const deferred = { enqueued: result.enqueued, moreDue: Boolean(result.moreDue), rateLimited: result.rateLimited, total: result.total };
  const cause = result.rateLimited > 0 ? 'ACCOUNT_AUTO_SYNC_MAX_ENQUEUED is lower than the connections due' : 'more connections were due than one scan reads';
  log.warn(deferred, `Account auto sync scan left due connections for a later scan: ${cause}`);
  Sentry.captureMessage('Account auto sync scan left due connections for a later scan', { extra: { ...deferred, cause }, fingerprint: ['account.auto-sync.schedule', 'deferred'], level: 'warning', tags: { job: 'account.auto-sync.schedule' } });
}
