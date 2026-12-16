import { randomUUID } from 'node:crypto';

import type { EntityManager } from '@mikro-orm/core';

import { BackgroundOperation, BackgroundOperationStatus } from '@entity/BackgroundOperation';
import { Tenant } from '@entity/Tenant';
import { getRef } from '@utils/em-helpers';

/**
 * The transfer-matching outbox: `background_operation` rows the scheduled `transfer.match` worker
 * drains every minute (`transfer-matching-retry.service.ts`). A row is written in the transaction of
 * the change it follows, so it commits, or rolls back, with that change, whether or not pg-boss is
 * reachable. Two kinds:
 *
 *   days           `{ days: number[] }`: matching bounded to those calendar days (UTC day numbers),
 *                  for an edit whose own matching failed or was deferred.
 *   whole history  `{ wholeHistory: true }`: matching over the household's whole history, after a
 *                  change of who sees one of its accounts. A run of one takes in every row of the
 *                  household queued before it started, so a burst of changes is one run.
 */
export const TRANSFER_MATCH_OPERATION = 'transfer.match';
export const TRANSFER_MATCH_OUTBOX_PROVIDER = 'transfer-match-outbox';

export type TransferMatchOutboxEntry = { days: readonly number[] } | { wholeHistory: true };

/** Record an entry for the household on `em`, inside its transaction when it has one. */
export async function recordTransferMatchOutbox(em: EntityManager, tenantKey: number, entry: TransferMatchOutboxEntry): Promise<void> {
  const outbox = em.fork({ clear: true, keepTransactionContext: true });
  outbox.create(BackgroundOperation, {
    attemptCount: 0, correlationId: `${TRANSFER_MATCH_OPERATION}:${randomUUID()}`, operationType: TRANSFER_MATCH_OPERATION,
    progress: 'days' in entry ? { days: [...entry.days] } : { wholeHistory: true },
    queuedAt: new Date(), queueProvider: TRANSFER_MATCH_OUTBOX_PROVIDER, resourceId: `tenant:${tenantKey}`,
    retryable: true, status: BackgroundOperationStatus.QUEUED, tenantKey: getRef(outbox, Tenant, tenantKey),
  }, { partial: true });
  await outbox.flush();
}
