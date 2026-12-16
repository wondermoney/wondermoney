import type { EntityManager } from '@mikro-orm/core';

import { enqueueTransferAudienceChangeJob } from '@app/jobs/transfer-audience-change.queue';
import { TransactionAuditActorType } from '@entity/TransactionAuditLog';
import type { Enqueue } from '@service/queue/enqueue';
import logger from '@utils/logger';

import { reconcileTransfers, type TransferReconciliationResult } from './transfer-matching.service';

/**
 * Transfer pairs after a change of who sees an account ("After a change of who sees an account" in
 * `transfer-matching.service.ts`). A pair may only join two accounts seen by the same members, so
 * every such change (an account's shares, its switch between private and shared, a member leaving,
 * being removed, deleting their account or rejoining, and a data restore, which makes every restored
 * account the restoring member's) queues matching for the household once it has committed.
 */

/**
 * Queue matching for the household after a committed change of who sees one of its accounts.
 * Best-effort: the change stands whatever happens here, and a failure to queue is only logged. A
 * sync or an import matches again only from its own start date, and an edit only around its own
 * days, so pairs on older dates stay as they were until the household's next change of who sees an
 * account queues this again.
 */
export async function queueTransferMatchingAfterAudienceChange(enqueue: Enqueue | undefined, change: { tenantKey: number }): Promise<void> {
  if (!enqueue) {
    logger.error({ tenantKey: change.tenantKey }, 'No queue to run transfer matching after a change of who sees an account');
    return;
  }
  try {
    await enqueueTransferAudienceChangeJob({ tenantKey: change.tenantKey }, { enqueue });
  } catch (error) {
    logger.error({ error, tenantKey: change.tenantKey }, 'Could not queue transfer matching after a change of who sees an account');
  }
}

/**
 * The job's work: matching over the household's whole history, as the accounts' audiences are now,
 * in one transaction holding the household's transfer-matching lock (taken by `reconcileTransfers`
 * before it reads). Not best-effort: a failure rolls back and the job is retried.
 */
export async function rematchTransfersAfterAudienceChange(em: EntityManager, change: { tenantKey: number }): Promise<TransferReconciliationResult> {
  return em.fork({ clear: true }).transactional((tx) => reconcileTransfers(tx, { actorType: TransactionAuditActorType.SYSTEM, apply: true, source: 'transfer-matching', tenantKey: change.tenantKey }));
}
