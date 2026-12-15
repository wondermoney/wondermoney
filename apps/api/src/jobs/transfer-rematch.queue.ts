import { z } from 'zod';

import type { Enqueue } from '@service/queue/enqueue';
import type { PgBossLike } from '@service/queue/pgboss-client';
import { QUEUE_REGISTRY } from '@service/queue/queues';

/**
 * Transfer matching over some accounts of a household, after a change of who sees them
 * (`services/transaction/transfer-audience.service.ts`): an account's shares or its switch between
 * private and shared name the account; a member leaving, being removed, deleting their account or
 * rejoining names the member, whose private accounts (owned or shared with them) the job reads when
 * it starts. Queued once the change has committed, never inside the request's transaction.
 *
 * The run is idempotent and holds the household's transfer-matching lock, so a delivery pg-boss
 * hands out again after expiry, or two jobs for overlapping accounts, only find nothing left to do.
 */
export const TRANSFER_REMATCH_QUEUE = 'transfer.rematch';

const key = z.number().int().positive();

const payloadSchema = z.union([
  z.object({ accountKeys: z.array(key).min(1).max(1000), tenantKey: key }).strict(),
  z.object({ memberAppuserKey: key, tenantKey: key }).strict(),
]);

export type TransferRematchPayload = z.infer<typeof payloadSchema>;

export const parseTransferRematchPayload = (value: unknown): TransferRematchPayload => payloadSchema.parse(value);

export const ensureTransferRematchQueue = (boss: Pick<PgBossLike, 'createQueue'>) => boss.createQueue(TRANSFER_REMATCH_QUEUE, {
  // A household's whole history, on a large one, in one transaction.
  expireInSeconds: 1_800,
  // `stately`, per singleton key: one run active and one waiting. A change made while a run for the
  // same accounts is going queues one more, which reads the shares as they are when it starts; a
  // change made while one is already waiting needs nothing more.
  policy: 'stately',
  retryBackoff: true,
  retryDelay: 60,
  retryLimit: 3,
});

/** Async, so a refused payload is a rejection the caller logs, never a throw after the change. */
export async function enqueueTransferRematchJob(payload: TransferRematchPayload, deps: { enqueue: Enqueue }): Promise<unknown> {
  const parsed = parseTransferRematchPayload(payload);
  return deps.enqueue.send(TRANSFER_REMATCH_QUEUE, parsed, { singletonKey: singletonKeyOf(parsed) });
}

function singletonKeyOf(payload: TransferRematchPayload): string {
  if ('memberAppuserKey' in payload) return `${TRANSFER_REMATCH_QUEUE}/${payload.tenantKey}/member-${payload.memberAppuserKey}`;
  return `${TRANSFER_REMATCH_QUEUE}/${payload.tenantKey}/accounts-${[...new Set(payload.accountKeys)].sort((a, b) => a - b).join('-')}`;
}

QUEUE_REGISTRY.set(TRANSFER_REMATCH_QUEUE, { ensure: ensureTransferRematchQueue, name: TRANSFER_REMATCH_QUEUE });
