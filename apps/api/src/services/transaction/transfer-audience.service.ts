import type { EntityManager } from '@mikro-orm/core';

import { recordTransferMatchOutbox } from './transfer-match-outbox';

/**
 * Transfer pairs after a change of who sees an account ("After a change of who sees an account" in
 * `transfer-matching.service.ts`). A pair may only join two accounts seen by the same members, so
 * every such change (an account's shares, its switch between private and shared, a member leaving,
 * being removed, deleting their account or rejoining, a member taking up a joint account another
 * member linked, a data restore, which makes every restored account the restoring member's) records, in its own transaction, that the household's transfers are to be matched
 * again. The scheduled `transfer.match` worker drains the record (`transfer-matching-retry.service.ts`):
 * nothing depends on a queue being reachable once the change has committed, and a change that rolls
 * back leaves nothing behind. The `transfer.audience-change` jobs an earlier release queued instead
 * are moved into the same outbox as they arrive (`jobs/transfer-audience-change.worker.ts`).
 */

/**
 * Record, inside the transaction that changes who sees one of the household's accounts, that its
 * transfers are to be matched again over its whole history. Throws outside a transaction: the
 * record must commit with the change it follows, or not at all.
 */
export async function recordTransferMatchingAfterAudienceChange(em: EntityManager, change: { tenantKey: number }): Promise<void> {
  if (!em.isInTransaction()) throw new Error('Transfer matching after a change of who sees an account is recorded inside the transaction of the change');
  await recordTransferMatchOutbox(em, change.tenantKey, { wholeHistory: true });
}

