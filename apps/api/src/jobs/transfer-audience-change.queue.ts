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
 * are not lost. The worker (`transfer-audience-change.worker.ts`) no longer matches anything: it
 * moves each job into the transfer-matching outbox as a whole-history entry, committed before pg-boss
 * acknowledges the job, and `transfer.match` runs it like any change of who sees an account. A
 * delivery pg-boss hands out again adds an entry the household's next run completes with the first.
 *
 * Retiring the queue (`retired-queues.ts`) waits until no producer from before 1.32 and none of its
 * jobs can remain.
 */
export const TRANSFER_AUDIENCE_CHANGE_QUEUE = 'transfer.audience-change';

const payloadSchema = z.object({ tenantKey: z.number().int().positive() }).strict();

export type TransferAudienceChangePayload = z.infer<typeof payloadSchema>;

export const parseTransferAudienceChangePayload = (value: unknown): TransferAudienceChangePayload => payloadSchema.parse(value);

export const ensureTransferAudienceChangeQueue = (boss: Pick<PgBossLike, 'createQueue'>) => boss.createQueue(TRANSFER_AUDIENCE_CHANGE_QUEUE, {
  // Sized for the whole-history run 1.31's worker did. A job is now one insert, but this stays:
  // createQueue leaves an existing queue's options as they were, and shortening them with
  // updateQueue during a rolling deploy would expire a 1.31 worker's long run and spend its retries.
  expireInSeconds: 1_800,
  // `stately`, per singleton key (the household): one run active and one waiting.
  policy: 'stately',
  retryBackoff: true,
  retryDelay: 60,
  retryLimit: 3,
});

QUEUE_REGISTRY.set(TRANSFER_AUDIENCE_CHANGE_QUEUE, { ensure: ensureTransferAudienceChangeQueue, name: TRANSFER_AUDIENCE_CHANGE_QUEUE });
