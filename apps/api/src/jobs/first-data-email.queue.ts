import type { PgBossLike } from '@service/queue/pgboss-client';

/** The pass that emails people whose first bank sync or import has brought their transactions. */
export const FIRST_DATA_EMAIL_QUEUE = 'first-data-email.sweep';
/** Every 15 minutes, a few minutes off the activation nudge's, so the two do not share the provider's rate limit. */
export const FIRST_DATA_EMAIL_CRON = '7-59/15 * * * *';

export const ensureFirstDataEmailQueue = (boss: Pick<PgBossLike, 'createQueue'>) =>
  // A run claims each person before sending, so a retry sends nothing twice; it fails only when a
  // send was refused for a reason that may clear, and the retry picks those people up again.
  boss.createQueue(FIRST_DATA_EMAIL_QUEUE, { expireInSeconds: 1_800, policy: 'exclusive', retentionSeconds: 1_209_600, retryBackoff: true, retryDelay: 900, retryLimit: 2 });

export const scheduleFirstDataEmailJob = (boss: Pick<PgBossLike, 'schedule'>) =>
  boss.schedule(FIRST_DATA_EMAIL_QUEUE, FIRST_DATA_EMAIL_CRON, {}, {
    key: FIRST_DATA_EMAIL_QUEUE,
    singletonKey: FIRST_DATA_EMAIL_QUEUE,
  });

/** No email provider configured: a schedule an earlier deploy registered is removed. */
export const unscheduleFirstDataEmailJob = (boss: Pick<PgBossLike, 'unschedule'>) =>
  boss.unschedule(FIRST_DATA_EMAIL_QUEUE, FIRST_DATA_EMAIL_QUEUE);
