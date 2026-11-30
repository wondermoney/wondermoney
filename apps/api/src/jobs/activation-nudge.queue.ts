import { FINANCIAL_EMAIL_TIME_ZONE } from '@app/jobs/financial-emails.queue';
import type { PgBossLike } from '@service/queue/pgboss-client';

/** The daily pass that emails the activation nudge to the accounts due one. */
export const ACTIVATION_NUDGE_QUEUE = 'activation-nudge.sweep';
/** 10:00 in Lisbon: morning across Europe, where most people are. */
export const ACTIVATION_NUDGE_CRON = '0 10 * * *';
export const ACTIVATION_NUDGE_TIME_ZONE = FINANCIAL_EMAIL_TIME_ZONE;

export const ensureActivationNudgeQueue = (boss: Pick<PgBossLike, 'createQueue'>) =>
  // A run claims each account before sending, so a retry sends nothing twice; it fails only when a
  // send was refused for a reason that may clear, and the retry picks those accounts up again.
  boss.createQueue(ACTIVATION_NUDGE_QUEUE, { expireInSeconds: 1_800, policy: 'exclusive', retentionSeconds: 1_209_600, retryBackoff: true, retryDelay: 900, retryLimit: 2 });

export const scheduleActivationNudgeJob = (boss: Pick<PgBossLike, 'schedule'>) =>
  boss.schedule(ACTIVATION_NUDGE_QUEUE, ACTIVATION_NUDGE_CRON, {}, {
    key: ACTIVATION_NUDGE_QUEUE,
    singletonKey: ACTIVATION_NUDGE_QUEUE,
    tz: ACTIVATION_NUDGE_TIME_ZONE,
  });

/** Off (`ACTIVATION_EMAILS_ENABLED` unset): a schedule an earlier deploy registered is removed. */
export const unscheduleActivationNudgeJob = (boss: Pick<PgBossLike, 'unschedule'>) =>
  boss.unschedule(ACTIVATION_NUDGE_QUEUE, ACTIVATION_NUDGE_QUEUE);
