import { IMPORT_REMINDER_DAYS } from '@service/email/import-reminder-window';
import type { PgBossLike } from '@service/queue/pgboss-client';

/** The pass, early each month, that reminds people to import the statement of the month that ended. */
export const IMPORT_REMINDER_QUEUE = 'import-reminder.sweep';
/** 15:30 in Lisbon (`FINANCIAL_EMAIL_TIME_ZONE`): after the day's other emails, whose records say who to leave out. */
export const IMPORT_REMINDER_CRON = `30 15 ${IMPORT_REMINDER_DAYS.first}-${IMPORT_REMINDER_DAYS.last} * *`;

export const ensureImportReminderQueue = (boss: Pick<PgBossLike, 'createQueue'>) =>
  // As the quiet email's: each person is claimed before the send, so a retry sends nothing twice.
  boss.createQueue(IMPORT_REMINDER_QUEUE, { expireInSeconds: 1_800, policy: 'exclusive', retentionSeconds: 1_209_600, retryBackoff: true, retryDelay: 900, retryLimit: 2 });

export const scheduleImportReminderJob = (boss: Pick<PgBossLike, 'schedule'>, tz: string) =>
  boss.schedule(IMPORT_REMINDER_QUEUE, IMPORT_REMINDER_CRON, {}, { key: IMPORT_REMINDER_QUEUE, singletonKey: IMPORT_REMINDER_QUEUE, tz });

/** No email provider configured: a schedule an earlier deploy registered is removed. */
export const unscheduleImportReminderJob = (boss: Pick<PgBossLike, 'unschedule'>) =>
  boss.unschedule(IMPORT_REMINDER_QUEUE, IMPORT_REMINDER_QUEUE);
