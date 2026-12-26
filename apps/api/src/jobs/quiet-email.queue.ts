import type { PgBossLike } from '@service/queue/pgboss-client';

/** The daily pass that emails people with data who have not used the app for some weeks. */
export const QUIET_EMAIL_QUEUE = 'quiet-email.sweep';
/**
 * 14:30 in Lisbon (`FINANCIAL_EMAIL_TIME_ZONE`): hours after the day's budget, weekly, monthly, bank
 * and card emails, whose records say who to leave out.
 */
export const QUIET_EMAIL_CRON = '30 14 * * *';

export const ensureQuietEmailQueue = (boss: Pick<PgBossLike, 'createQueue'>) =>
  // A run claims each person before sending, so a retry sends nothing twice; it fails only when a
  // send was refused for a reason that may clear, and the retry picks those people up again.
  boss.createQueue(QUIET_EMAIL_QUEUE, { expireInSeconds: 1_800, policy: 'exclusive', retentionSeconds: 1_209_600, retryBackoff: true, retryDelay: 900, retryLimit: 2 });

export const scheduleQuietEmailJob = (boss: Pick<PgBossLike, 'schedule'>, tz: string) =>
  boss.schedule(QUIET_EMAIL_QUEUE, QUIET_EMAIL_CRON, {}, { key: QUIET_EMAIL_QUEUE, singletonKey: QUIET_EMAIL_QUEUE, tz });

/** No email provider configured: a schedule an earlier deploy registered is removed. */
export const unscheduleQuietEmailJob = (boss: Pick<PgBossLike, 'unschedule'>) =>
  boss.unschedule(QUIET_EMAIL_QUEUE, QUIET_EMAIL_QUEUE);
