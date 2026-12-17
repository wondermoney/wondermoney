import type { PgBossLike } from '@service/queue/pgboss-client';

/**
 * Drains the transfer-matching outbox (durable edit re-matches, and a household's whole history
 * after a change of who sees an account) and terminal rule runs' committed days.
 */
export const TRANSFER_MATCH_QUEUE = 'transfer.match';
export const TRANSFER_MATCH_CRON = '* * * * *';

/** How long one sweep may run: a large household's whole history, in one transaction, may take minutes. */
export const TRANSFER_MATCH_MAX_RUNTIME_MINUTES = 30;

const TRANSFER_MATCH_QUEUE_OPTIONS = {
  expireInSeconds: TRANSFER_MATCH_MAX_RUNTIME_MINUTES * 60,
  retryBackoff: true,
  retryDelay: 30,
  retryLimit: 3,
};

/**
 * Created once with its policy; the rest is written again on every start, since `createQueue` leaves
 * an existing queue as it was (an install from before whole histories ran here expired at 300 s).
 */
export const ensureTransferMatchQueue = async (boss: Pick<PgBossLike, 'createQueue'> & { updateQueue?: (queue: string, options: Record<string, unknown>) => Promise<unknown> }) => {
  await boss.createQueue(TRANSFER_MATCH_QUEUE, { ...TRANSFER_MATCH_QUEUE_OPTIONS, policy: 'singleton' });
  await boss.updateQueue?.(TRANSFER_MATCH_QUEUE, TRANSFER_MATCH_QUEUE_OPTIONS);
};

export const scheduleTransferMatchJob = (boss: Pick<PgBossLike, 'schedule'>) => boss.schedule(TRANSFER_MATCH_QUEUE, TRANSFER_MATCH_CRON, {}, {
  key: TRANSFER_MATCH_QUEUE,
  singletonKey: TRANSFER_MATCH_QUEUE,
  tz: 'UTC',
});
