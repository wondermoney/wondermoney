import type { PgBossLike } from '@service/queue/pgboss-client';

/** Drains durable edit re-matches and terminal rule runs' committed days. */
export const TRANSFER_MATCH_QUEUE = 'transfer.match';
export const TRANSFER_MATCH_CRON = '* * * * *';

export const ensureTransferMatchQueue = (boss: Pick<PgBossLike, 'createQueue'>) => boss.createQueue(TRANSFER_MATCH_QUEUE, {
  expireInSeconds: 300,
  policy: 'singleton',
  retryBackoff: true,
  retryDelay: 30,
  retryLimit: 3,
});

export const scheduleTransferMatchJob = (boss: Pick<PgBossLike, 'schedule'>) => boss.schedule(TRANSFER_MATCH_QUEUE, TRANSFER_MATCH_CRON, {}, {
  key: TRANSFER_MATCH_QUEUE,
  singletonKey: TRANSFER_MATCH_QUEUE,
  tz: 'UTC',
});
