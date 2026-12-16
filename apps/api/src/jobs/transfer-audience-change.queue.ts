import { z } from 'zod';

import type { PgBossLike } from '@service/queue/pgboss-client';
import { QUEUE_REGISTRY } from '@service/queue/queues';

/**
 * Transfer matching over a household's whole history, after a change of who sees one of its
 * accounts. Retired as a producer: a change of who sees an account now records its matching in the
 * transfer-matching outbox inside its own transaction (`services/transaction/transfer-audience.service.ts`),
 * which the `transfer.match` worker drains. Nothing queues this any more.
 *
 * Still created and worked, so the jobs 1.31 queued (one per household, singleton-keyed on it in a
 * `stately` queue) before an upgrade, or that an API still on 1.31 queues during a rolling deploy,
 * run rather than wait forever. A later release moves it to `retired-queues.ts`. The run is
 * idempotent and holds the household's transfer-matching lock, so a delivery pg-boss hands out again
 * after expiry only finds nothing left to do.
 */
export const TRANSFER_AUDIENCE_CHANGE_QUEUE = 'transfer.audience-change';

const payloadSchema = z.object({ tenantKey: z.number().int().positive() }).strict();

export type TransferAudienceChangePayload = z.infer<typeof payloadSchema>;

export const parseTransferAudienceChangePayload = (value: unknown): TransferAudienceChangePayload => payloadSchema.parse(value);

export const ensureTransferAudienceChangeQueue = (boss: Pick<PgBossLike, 'createQueue'>) => boss.createQueue(TRANSFER_AUDIENCE_CHANGE_QUEUE, {
  // A household's whole history, on a large one, in one transaction.
  expireInSeconds: 1_800,
  // `stately`, per singleton key (the household): one run active and one waiting.
  policy: 'stately',
  retryBackoff: true,
  retryDelay: 60,
  retryLimit: 3,
});

QUEUE_REGISTRY.set(TRANSFER_AUDIENCE_CHANGE_QUEUE, { ensure: ensureTransferAudienceChangeQueue, name: TRANSFER_AUDIENCE_CHANGE_QUEUE });
