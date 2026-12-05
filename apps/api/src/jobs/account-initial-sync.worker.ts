import type { JobWithMetadata } from 'pg-boss';
import type { Logger } from 'pino';

import { normalizeBankSyncError } from '@app/analytics/bank-sync-contract';
import { DI } from '@app/database/di';
import { type AccountInitialSyncJobPayload, buildAccountInitialSyncCorrelationId } from '@app/jobs/account-initial-sync.queue';
import { enqueueBankRecoveryAfter } from '@app/jobs/bank-recovery.queue';
import { BankConnection } from '@entity/BankConnection';
import accountInitialSyncAccountService from '@service/account/account-initial-sync-account.service';
import accountInitialSyncTransactionService from '@service/account/account-initial-sync-transaction.service';
import { bankConnectionRef, getBankProvider } from '@service/bank-providers/registry';
import {
  BankSyncRunOutcomeError,
  classifyBankSyncError,
  runBankSyncPhases,
  safeAccountCount,
  safeInstitutionId,
} from '@service/bank-sync-run/bank-sync-run';
import { BankSyncIncidentService } from '@service/bank-sync/bank-sync-incident.service';
import { bankRecoveryTreatmentMode } from '@service/bank-sync/bank-sync-producer-policy';
import backgroundOperationService from '@service/operations/background-operation.service';
import { type JobLease, type JobLeaseClaim, JobLeaseError } from '@service/operations/job-lease';
import { createWorkerEnqueueAdapter } from '@service/queue/enqueue';
import type { Enqueue } from '@service/queue/enqueue';
import type { PgBossSendAfterLike } from '@service/queue/pgboss-client';
import logger from '@utils/logger';

interface IncidentDeps {
  assertIncident: (input: { correlationId: string; flow: 'initial-add'; incidentId: string; producer: 'pgboss-initial'; requisitionId: string; userVisible: true }) => Promise<{ distinctId: string }>;
  completeOrAllocateLegacyIncident?: BankSyncIncidentService['completeOrAllocateLegacyIncident'];
  finalizeAttempt: (input: { accountCount?: number; attempt: number; errorCategory?: string; errorCode?: string; final: boolean; incidentId: string; institutionId?: string; result: 'failed' | 'full_success' | 'partial'; treatmentMode: 'internal-allowlist' | 'live' | null }) => Promise<unknown>;
  startAttempt: (input: { incidentId: string; queueAttempt: number; queueJobId: string }) => Promise<{ attempt: number; completedAt?: Date; final?: boolean; result?: string }>;
}

interface ScheduleIntent {
  deliveryKey: number;
  eligibleAfter: Date;
  incidentId: string;
  templateVersion: string;
}

interface WorkerDeps {
  accountInitialSyncAccountService?: typeof accountInitialSyncAccountService;
  accountInitialSyncTransactionService?: typeof accountInitialSyncTransactionService;
  backgroundOperationService?: { claimJobLease: (correlationId: string, queueJobId: string, queueAttempt: number) => Promise<JobLeaseClaim>; releaseJobLease: (lease: JobLease, input: { errorCode?: string; stage?: string }) => Promise<'finished' | 'lost' | 'requeued'> };
  bankSyncIncidentService?: IncidentDeps;
  boss?: PgBossSendAfterLike;
  enqueue?: Enqueue;
  logger?: Pick<Logger, 'info' | 'warn'>;
  sendAfter?: PgBossSendAfterLike['sendAfter'];
}

// The run's outcome is on its incident and its failure already reported (`runBankSyncPhases`):
// thrown only so pg-boss retries, so the job wrapper keeps it out of Sentry.
class BankSyncOutcomeError extends BankSyncRunOutcomeError {}
class BankSyncPersistenceError extends Error {}

/**
 * A delivery that lost its operation to another one (`JobLeaseError`) leaves the operation and
 * its incident attempt alone and completes: the operation is that other delivery's to finish.
 */
export const handleAccountInitialSyncJob = async (job: JobWithMetadata<AccountInitialSyncJobPayload>, deps: WorkerDeps = {}) => {
  try {
    return await runAccountInitialSyncJob(job, deps);
  } catch (error) {
    if (!(error instanceof JobLeaseError)) throw error;
    (deps.logger ?? logger).warn({ correlationId: job.data.correlationId, jobId: job.id, queueAttempt: job.retryCount + 1 }, 'Account initial sync attempt no longer holds its operation; leaving it to the attempt that does');
    return false;
  }
};

const runAccountInitialSyncJob = async (job: JobWithMetadata<AccountInitialSyncJobPayload>, deps: WorkerDeps) => {
  const { correlationId } = job.data;
  const log = deps.logger ?? logger;
  // `provider === 'enable_banking'` is the only branch point in this file — every other
  // reference below reads the normalized `syncTargetKeyRaw`/`requisitionId` (an opaque analytics
  // identity for either provider, see `account-initial-sync-enqueue.service.ts`'s docblock) so the
  // incident/background-operation/recovery machinery underneath never has to know which provider
  // it's looking at. Enable Banking is the only provider: a payload without
  // `provider: 'enable_banking'` is a legacy requisition job (or a legacy retry payload) and is
  // rejected rather than coerced — `nordigenRequisitionKey` and `enableBankingConnectionKey`
  // index different tables, so falling back would resolve the wrong entity whenever the two
  // happen to share a number.
  const jobData = job.data;
  const isBankProviderJob = jobData.provider !== undefined && 'bankConnectionKey' in jobData;
  const syncTargetKeyRaw = isBankProviderJob ? jobData.bankConnectionKey : undefined;
  const requisitionId = isBankProviderJob ? jobData.connectionId : undefined;
  const key = Number(syncTargetKeyRaw);
  if (!isBankProviderJob || !correlationId || !requisitionId || !syncTargetKeyRaw || !Number.isSafeInteger(key) || key <= 0
    || correlationId !== buildAccountInitialSyncCorrelationId(syncTargetKeyRaw)) {
    log.warn({ jobId: job.id, provider: jobData.provider ?? 'legacy', queue: 'account.initial-sync' }, 'Account initial sync job payload is invalid');
    return false;
  }
  // Resolve the generic connection and its provider. Everything below reads only the
  // provider-agnostic ref; no branch on a provider name remains in this worker.
  const connection = await DI.em.findOne(BankConnection, { bankConnectionKey: key, deletedAt: undefined });
  if (!connection) {
    log.warn({ bankConnectionKey: key, jobId: job.id }, 'Account initial sync job references a missing bank connection');
    return false;
  }
  const provider = getBankProvider(connection.provider);
  if (!provider) {
    log.warn({ bankConnectionKey: key, jobId: job.id, provider: connection.provider }, 'Account initial sync job references a disabled bank provider');
    return false;
  }
  const connectionRef = bankConnectionRef(connection);
  // The lease this delivery claims below, which the incident transaction's transition checks.
  const held: { lease?: JobLease } = {};
  const incidents = deps.bankSyncIncidentService ?? new BankSyncIncidentService({
    em: DI.em,
    transitionBackgroundOperation: async (em, context) => {
      const { lease } = held;
      if (!lease) throw new Error('Account initial sync recorded an outcome before claiming its operation');
      const transition = await backgroundOperationService.applyBankSyncTransition(em, {
        errorCode: context.event.error_code, final: context.event.final, lease,
        result: context.event.result, stage: `account.initial-sync:${context.event.result}`,
      });
      if (transition !== 'applied') throw new JobLeaseError(transition);
    },
  });
  // Every job is enqueued by this repo's own code and always carries an incidentId (see
  // `account-initial-sync-enqueue.service.ts`).
  const incidentId = job.data.incidentId;
  if (!incidentId) throw new Error('Account initial sync job is missing incidentId');
  const incident = await incidents.assertIncident({ correlationId, flow: 'initial-add', incidentId, producer: 'pgboss-initial', requisitionId, userVisible: true });
  const bg = deps.backgroundOperationService ?? backgroundOperationService;
  const claim = await bg.claimJobLease(correlationId, job.id, job.retryCount + 1);
  if (!claim.claimed) {
    // pg-boss ran this job again while the delivery before it, past its expiry, still runs it.
    if (claim.heldByEarlierAttempt) log.warn({ correlationId, jobId: job.id, queueAttempt: job.retryCount + 1 }, 'Account initial sync is still held by an earlier attempt of its job; leaving it to that attempt');
    return false;
  }
  const claimedLease = claim.lease;
  held.lease = claimedLease;
  const releaseClaim = async () => {
    if (await bg.releaseJobLease(claimedLease, { errorCode: 'internal', stage: 'account.initial-sync:persistence-failed' }) === 'lost') throw new JobLeaseError('lost');
  };
  let attempt: number;
  try {
    const started = await incidents.startAttempt({ incidentId, queueAttempt: job.retryCount + 1, queueJobId: job.id });
    attempt = started.attempt;
    if (started.completedAt) {
      if (started.result === 'full_success') return true;
      if (started.final) return false;
      await releaseClaim();
      throw new BankSyncOutcomeError('Account initial sync queue attempt was already finalized for retry');
    }
  } catch (error) {
    if (error instanceof BankSyncOutcomeError || error instanceof JobLeaseError) throw error;
    await releaseClaim();
    throw new BankSyncPersistenceError(error instanceof Error ? error.message : 'Bank sync attempt persistence failed');
  }
  const finalize = async (result: 'failed' | 'full_success' | 'partial', errorCode?: string, nonRetryable = false, accountResult?: { accountsTotal?: number; institutionIds?: string[] }) => {
    let final = result === 'full_success' || nonRetryable || job.retryCount >= job.retryLimit;
    const safe = errorCode ? normalizeBankSyncError({ code: errorCode }) : undefined;
    const record = async () => {
      const finalized = await incidents.finalizeAttempt({
        accountCount: safeAccountCount(accountResult?.accountsTotal), attempt, errorCategory: safe?.error_category, errorCode: safe?.error_code, final, incidentId,
        institutionId: safeInstitutionId(accountResult?.institutionIds), result,
        treatmentMode: result !== 'full_success' ? bankRecoveryTreatmentMode(incident.distinctId) : null,
      });
      const intent = scheduleIntentFrom(finalized);
      if (intent) {
        try {
          const boss = deps.boss ?? (deps.sendAfter ? { sendAfter: deps.sendAfter } : undefined);
          if (!boss) throw new Error('Bank recovery queue transport unavailable');
          await enqueueBankRecoveryAfter({
            deliveryKey: intent.deliveryKey,
            incidentId: intent.incidentId,
            templateVersion: intent.templateVersion,
          }, { enqueue: createWorkerEnqueueAdapter(boss) }, intent.eligibleAfter);
        } catch {
          log.warn({ deliveryKey: intent.deliveryKey, incidentId: intent.incidentId }, 'Bank recovery scheduling deferred to dispatcher');
        }
      }
    };
    try {
      try {
        await record();
      } catch (error) {
        if (!(error instanceof JobLeaseError && error.refusal === 'no-retry-left')) throw error;
        // This attempt outlived its job's expiry, and pg-boss's retry has already found the
        // operation held and gone: nothing will run it again, so this outcome is the last.
        log.warn({ attempt, correlationId, jobId: job.id }, 'Account initial sync outlived its retry; recording this attempt as final');
        // The rolled-back transaction changed entities it shares with this request's entity manager
        // (its fork does not clear them), so the attempt it touched still looks completed: drop
        // them, outside any transaction, and record again from what is stored. Only the
        // connection and the incident are detached; past here only `incident.distinctId` is read.
        DI.em.clear();
        final = true;
        await record();
      }
    } catch (error) {
      if (error instanceof JobLeaseError) throw error;
      await releaseClaim();
      throw new BankSyncPersistenceError(error instanceof Error ? error.message : 'Bank sync outcome persistence failed');
    }
    return final;
  };
  try {
    const phases = await runBankSyncPhases({
      accountService: deps.accountInitialSyncAccountService ?? accountInitialSyncAccountService,
      connection: connectionRef,
      correlationId,
      enqueue: deps.enqueue,
      fetchWindowDays: 365,
      provider,
      queueJobId: job.id,
      transactionService: deps.accountInitialSyncTransactionService ?? accountInitialSyncTransactionService,
    });
    if (phases.status === 'failed') {
      const errorCode = phases.rateLimited ? 'rate_limited' : phases.reportedErrorCode ?? (phases.failedAt === 'account' ? 'account_phase_failed' : 'transaction_phase_failed');
      // A run every account of which stays with another household is finished, not retried.
      const final = await finalize('failed', errorCode, phases.failureRetryable === false, phases.account);
      if (final) return false;
      throw new BankSyncOutcomeError(`account.initial-sync:${phases.failedAt}-phase-failed`);
    }
    if (phases.status === 'partial') {
      // A run short only of balances the bank refuses is not retried: the retry would be refused too.
      const final = await finalize('partial', phases.rateLimited ? 'rate_limited' : phases.reportedErrorCode ?? 'data_validation', phases.partialRetryable === false, phases.account);
      if (final) return false;
      throw new BankSyncOutcomeError('account.initial-sync:partial');
    }
    await finalize('full_success', undefined, false, phases.account);
    log.info({ attempt, correlationId, final: true, jobId: job.id }, 'Account initial sync job completed');
    return true;
  } catch (error) {
    if (error instanceof BankSyncOutcomeError || error instanceof BankSyncPersistenceError || error instanceof JobLeaseError) throw error;
    const { code, isPermanent } = classifyBankSyncError(error, { permanentErrorNames: PERMANENT_BANK_SYNC_ERROR_NAMES });
    const final = await finalize('failed', code, isPermanent);
    if (final) return false;
    throw error;
  }
};

const PERMANENT_BANK_SYNC_ERROR_NAMES = ['BadRequestError', 'ConflictError', 'NotFoundError', 'ValidationError'];

function scheduleIntentFrom(value: unknown): ScheduleIntent | undefined {
  if (!value || typeof value !== 'object' || !('scheduleIntent' in value)) return undefined;
  return (value as { scheduleIntent?: ScheduleIntent }).scheduleIntent;
}
