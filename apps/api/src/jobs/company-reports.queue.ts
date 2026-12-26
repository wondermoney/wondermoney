import type { PgBossLike } from '@service/queue/pgboss-client';

export const REPORT_SCHEDULE_QUEUE = 'company-report.schedule';
export const REPORT_SCHEDULE_CRON = '15 4 * * *';
export const REPORT_REFRESH_QUEUE = 'company-report.refresh';
export const REPORT_REFRESH_CRON = '*/5 * * * *';

// The report rows own per-symbol retries. Each tick picks up pending work after a restart.
export async function ensureCompanyReportQueues(boss: Pick<PgBossLike, 'createQueue'>) {
  await boss.createQueue(REPORT_SCHEDULE_QUEUE, { policy: 'exclusive', retryDelay: 60, retryLimit: 2 });
  await boss.createQueue(REPORT_REFRESH_QUEUE, { expireInSeconds: 300, policy: 'exclusive', retryLimit: 0 });
}

export async function scheduleCompanyReportJobs(boss: Pick<PgBossLike, 'schedule'>) {
  await boss.schedule(REPORT_SCHEDULE_QUEUE, REPORT_SCHEDULE_CRON, {}, { key: REPORT_SCHEDULE_QUEUE, singletonKey: REPORT_SCHEDULE_QUEUE, tz: 'UTC' });
  await boss.schedule(REPORT_REFRESH_QUEUE, REPORT_REFRESH_CRON, {}, { key: REPORT_REFRESH_QUEUE, singletonKey: REPORT_REFRESH_QUEUE, tz: 'UTC' });
}
