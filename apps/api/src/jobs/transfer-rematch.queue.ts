import { z } from 'zod';

import type { Enqueue } from '@service/queue/enqueue';
import type { PgBossLike } from '@service/queue/pgboss-client';
import { QUEUE_REGISTRY } from '@service/queue/queues';

/**
 * Transfer matching over a household's whole history, after a change of who sees one of its
 * accounts (`services/transaction/transfer-audience.service.ts`): an account's shares, its switch
 * between private and shared, a member leaving, being removed, deleting their account or rejoining.
 * Queued once the change has committed, never inside the request's transaction.
 *
 * One job per household: the singleton key is the household, and the queue is `stately`, so a
 * burst of changes collapses into one run going and one waiting, and the waiting one reads the
 * household as it is when it starts. The run is idempotent and holds the household's
 * transfer-matching lock, so a delivery pg-boss hands out again after expiry only finds nothing left
 * to do.
 */
export const TRANSFER_REMATCH_QUEUE = 'transfer.rematch';

const payloadSchema = z.object({ tenantKey: z.number().int().positive() }).strict();

export type TransferRematchPayload = z.infer<typeof payloadSchema>;

export const parseTransferRematchPayload = (value: unknown): TransferRematchPayload => payloadSchema.parse(value);

export const ensureTransferRematchQueue = (boss: Pick<PgBossLike, 'createQueue'>) => boss.createQueue(TRANSFER_REMATCH_QUEUE, {
  // A household's whole history, on a large one, in one transaction.
  expireInSeconds: 1_800,
  // `stately`, per singleton key (the household): one run active and one waiting.
  policy: 'stately',
  retryBackoff: true,
  retryDelay: 60,
  retryLimit: 3,
});

/** Async, so a refused payload is a rejection the caller logs, never a throw after the change. */
export async function enqueueTransferRematchJob(payload: TransferRematchPayload, deps: { enqueue: Enqueue }): Promise<unknown> {
  const parsed = parseTransferRematchPayload(payload);
  return deps.enqueue.send(TRANSFER_REMATCH_QUEUE, parsed, { singletonKey: `${TRANSFER_REMATCH_QUEUE}/${parsed.tenantKey}` });
}

QUEUE_REGISTRY.set(TRANSFER_REMATCH_QUEUE, { ensure: ensureTransferRematchQueue, name: TRANSFER_REMATCH_QUEUE });
