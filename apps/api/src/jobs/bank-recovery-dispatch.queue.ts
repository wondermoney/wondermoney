import type { PgBossLike } from '@service/queue/pgboss-client';

export const BANK_RECOVERY_DISPATCH_QUEUE = 'bank-recovery.dispatch';
const BANK_RECOVERY_DISPATCH_CRON = '*/5 * * * *';
const BANK_RECOVERY_DISPATCH_SINGLETON_KEY = BANK_RECOVERY_DISPATCH_QUEUE;

export const ensureBankRecoveryDispatchQueue = (boss: Pick<PgBossLike, 'createQueue'>) =>
  boss.createQueue(BANK_RECOVERY_DISPATCH_QUEUE, { expireInSeconds: 600, policy: 'exclusive' });

/**
 * The five-minute backup sweep retries missed enqueues and flags stale claims.
 * `worker.ts` registers the dispatcher but removes this schedule when scheduling is enabled.
 * Recovery treatment is live. For an eligible final failure, `account-initial-sync.worker.ts`
 * queues `bank-recovery.send` directly for one hour later. The send worker still checks
 * eligibility and consent.
 *
 * @public
 */
export const scheduleBankRecoveryDispatchJob = (boss: Pick<PgBossLike, 'schedule'>) =>
  boss.schedule(BANK_RECOVERY_DISPATCH_QUEUE, BANK_RECOVERY_DISPATCH_CRON, {}, {
    key: BANK_RECOVERY_DISPATCH_SINGLETON_KEY,
    singletonKey: BANK_RECOVERY_DISPATCH_SINGLETON_KEY,
    tz: 'UTC',
  });

// Tears down a schedule registered by a prior deploy — pg-boss requires an explicit unschedule
// call, deleting the schedule row doesn't happen just by no longer calling `schedule(...)`.
export const unscheduleBankRecoveryDispatchJob = (boss: Pick<PgBossLike, 'unschedule'>) =>
  boss.unschedule(BANK_RECOVERY_DISPATCH_QUEUE, BANK_RECOVERY_DISPATCH_SINGLETON_KEY);
