import type { PgBossLike } from '@service/queue/pgboss-client';

/** The pass that emails the two activation nudges, the first and the last, to the accounts due one. */
export const ACTIVATION_NUDGE_QUEUE = 'activation-nudge.sweep';
/** Every 15 minutes, so the email arrives while the sign-up is still fresh, at the hour the person was active. */
export const ACTIVATION_NUDGE_CRON = '*/15 * * * *';

export const ensureActivationNudgeQueue = (boss: Pick<PgBossLike, 'createQueue'>) =>
  // A run claims each account before sending, so a retry sends nothing twice; it fails only when a
  // send was refused for a reason that may clear, and the retry picks those accounts up again.
  boss.createQueue(ACTIVATION_NUDGE_QUEUE, { expireInSeconds: 1_800, policy: 'exclusive', retentionSeconds: 1_209_600, retryBackoff: true, retryDelay: 900, retryLimit: 2 });

export const scheduleActivationNudgeJob = (boss: Pick<PgBossLike, 'schedule'>) =>
  boss.schedule(ACTIVATION_NUDGE_QUEUE, ACTIVATION_NUDGE_CRON, {}, {
    key: ACTIVATION_NUDGE_QUEUE,
    singletonKey: ACTIVATION_NUDGE_QUEUE,
  });

/** No email provider configured: a schedule an earlier deploy registered is removed. */
export const unscheduleActivationNudgeJob = (boss: Pick<PgBossLike, 'unschedule'>) =>
  boss.unschedule(ACTIVATION_NUDGE_QUEUE, ACTIVATION_NUDGE_QUEUE);
