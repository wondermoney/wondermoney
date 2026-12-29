import type { PgBossLike } from '@service/queue/pgboss-client';

/** Every quarter hour, offset from the other optional email sweeps. */
export const IMPORT_RECOVERY_QUEUE = 'import-recovery.sweep';
export const IMPORT_RECOVERY_CRON = '12-59/15 * * * *';

export const ensureImportRecoveryQueue = (boss: Pick<PgBossLike, 'createQueue'>) =>
  // A run claims each person before sending, so a retry sends nothing twice; it fails only when a
  // send was refused for a reason that may clear, and the retry picks those people up again.
  boss.createQueue(IMPORT_RECOVERY_QUEUE, { expireInSeconds: 1_800, policy: 'exclusive', retentionSeconds: 1_209_600, retryBackoff: true, retryDelay: 900, retryLimit: 2 });

export const scheduleImportRecoveryJob = (boss: Pick<PgBossLike, 'schedule'>) =>
  boss.schedule(IMPORT_RECOVERY_QUEUE, IMPORT_RECOVERY_CRON, {}, {
    key: IMPORT_RECOVERY_QUEUE,
    singletonKey: IMPORT_RECOVERY_QUEUE,
  });

/** No email provider configured: a schedule an earlier deploy registered is removed. */
export const unscheduleImportRecoveryJob = (boss: Pick<PgBossLike, 'unschedule'>) =>
  boss.unschedule(IMPORT_RECOVERY_QUEUE, IMPORT_RECOVERY_QUEUE);
