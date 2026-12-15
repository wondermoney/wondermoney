import type { EntityManager } from '@mikro-orm/core';

import { BackgroundOperation, BackgroundOperationStatus } from '@entity/BackgroundOperation';
import { TransactionAuditActorType } from '@entity/TransactionAuditLog';
import logger from '@utils/logger';

import { reconcileTransfers } from './transfer-matching.service';

const MS_PER_DAY = 24 * 60 * 60 * 1000;

/**
 * Drain the edit outbox and catch up terminal rule runs' committed batches. Each operation and
 * its matching commit together: a crash or a failed match leaves the days pending. SKIP LOCKED
 * permits overlapping deliveries without holding a claim after a worker dies. The custom outbox
 * provider keeps pg-boss operation recovery from treating these scheduled items as missing jobs.
 */
export async function retryPendingTransferMatches(em: EntityManager, limit = 50): Promise<{ completed: number; failed: number }> {
  // System worker scan across households; every subsequent match is scoped to the stored tenant.
  const candidates = await em.getConnection().execute<{ background_operation_key: number }[]>(
    `select background_operation_key from background_operation
      where deleted_at is null and tenant_key is not null and (
        (operation_type = 'transfer.match' and queue_provider = 'transfer-match-outbox' and status = 'queued')
        or (operation_type = 'rule.apply' and status in ('failed', 'needs_action', 'stale')
            and progress -> 'recategorizedDays' is not null
            and coalesce(progress ->> 'transferMatchingDone', 'false') <> 'true'))
      order by updated_at, background_operation_key limit ?`, [limit], 'all',
  );
  const summary = { completed: 0, failed: 0 };
  for (const candidate of candidates) {
    try {
      const completed = await em.fork({ clear: true, keepTransactionContext: false }).transactional(async (tx) => {
        const [claimed] = await tx.getConnection().execute<{ background_operation_key: number }[]>(
          `select background_operation_key from background_operation
            where background_operation_key = ? and deleted_at is null
            for update skip locked`, [candidate.background_operation_key], 'all', tx.getTransactionContext(),
        );
        if (!claimed) return false;
        const operation = await tx.findOneOrFail(BackgroundOperation, { backgroundOperationKey: claimed.background_operation_key }, { filters: false });
        const ruleRun = operation.operationType === 'rule.apply';
        if (ruleRun) {
          if (![BackgroundOperationStatus.FAILED, BackgroundOperationStatus.NEEDS_ACTION, BackgroundOperationStatus.STALE].includes(operation.status) || operation.progress?.['transferMatchingDone'] === true) return false;
        } else if (operation.status !== BackgroundOperationStatus.QUEUED) return false;
        const tenantKey = operation.tenantKey?.tenantKey;
        if (tenantKey === undefined) return false;
        const days = operation.progress?.[ruleRun ? 'recategorizedDays' : 'days'];
        if (!Array.isArray(days) || !days.every((day): day is number => typeof day === 'number' && Number.isSafeInteger(day))) throw new Error('Transfer matching operation has invalid days');
        // A busy household cannot hold up the whole sweep. On timeout this transaction rolls back,
        // leaving its days for the next tick, and the next household can still proceed.
        await tx.getConnection().execute("select set_config('lock_timeout', '250ms', true)", [], 'all', tx.getTransactionContext());
        if (days.length > 0) await reconcileTransfers(tx, {
          actorType: TransactionAuditActorType.SYSTEM, apply: true,
          ranges: days.map((day) => ({ from: new Date(day * MS_PER_DAY), to: new Date(day * MS_PER_DAY) })),
          source: 'transfer-matching', tenantKey,
        });
        operation.progress = { ...operation.progress, transferMatchingDone: true };
        if (!ruleRun) {
          operation.status = BackgroundOperationStatus.SUCCEEDED;
          operation.finishedAt = new Date();
          operation.retryable = false;
        }
        return true;
      });
      if (completed) summary.completed += 1;
    } catch (error) {
      summary.failed += 1;
      // Rotate failing households behind other pending work, without changing their durable days.
      await em.fork().nativeUpdate(BackgroundOperation, { backgroundOperationKey: candidate.background_operation_key }, { updatedAt: new Date() });
      logger.warn({ backgroundOperationKey: candidate.background_operation_key, error }, 'Deferred transfer matching failed; will retry');
    }
  }
  return summary;
}
