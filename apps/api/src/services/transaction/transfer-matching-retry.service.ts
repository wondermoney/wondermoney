import type { EntityManager } from '@mikro-orm/core';

import { BackgroundOperation, BackgroundOperationStatus } from '@entity/BackgroundOperation';
import { TransactionAuditActorType } from '@entity/TransactionAuditLog';
import logger from '@utils/logger';

import { TRANSFER_MATCH_OPERATION, TRANSFER_MATCH_OUTBOX_PROVIDER } from './transfer-match-outbox';
import { reconcileTransfers } from './transfer-matching.service';

const MS_PER_DAY = 24 * 60 * 60 * 1000;

/**
 * Drain the transfer-matching outbox (`transfer-match-outbox.ts`) and catch up terminal rule runs'
 * committed batches. Each operation and its matching commit together: a crash or a failed match
 * leaves it pending. SKIP LOCKED permits overlapping deliveries without holding a claim after a
 * worker dies. The custom outbox provider keeps pg-boss operation recovery from treating these
 * scheduled items as missing jobs.
 *
 * A whole-history entry (a change of who sees an account) matches the household's whole history
 * and completes with it every other outbox entry of the household it could lock before matching
 * read anything: those were committed before the run's reads, so the run saw their changes. An entry
 * committed later stays queued for the next tick, so a burst of changes is one run, and a change
 * made during a run is never marked done by it. Whole histories run after the bounded entries of
 * the sweep, and a household whose whole-history run fails waits for the next tick.
 */
interface Candidate { background_operation_key: number; tenant_key: number; wholeHistory?: true }

export async function retryPendingTransferMatches(em: EntityManager, limit = 50): Promise<{ completed: number; failed: number }> {
  // System worker scan across households; every subsequent match is scoped to the stored tenant.
  // Bounded days (edits, rule runs) first, then whole histories, so one long household run never
  // holds up edit retries, and neither kind can crowd the other out of the sweep.
  const bounded = await em.getConnection().execute<Candidate[]>(
    `select background_operation_key, tenant_key from background_operation
      where deleted_at is null and tenant_key is not null and (
        (operation_type = ? and queue_provider = ? and status = 'queued' and coalesce(progress ->> 'wholeHistory', 'false') <> 'true')
        or (operation_type = 'rule.apply' and status in ('failed', 'needs_action', 'stale')
            and progress -> 'recategorizedDays' is not null
            and coalesce(progress ->> 'transferMatchingDone', 'false') <> 'true'))
      order by updated_at, background_operation_key limit ?`, [TRANSFER_MATCH_OPERATION, TRANSFER_MATCH_OUTBOX_PROVIDER, limit], 'all',
  );
  const wholeHistories = await em.getConnection().execute<Candidate[]>(
    `select background_operation_key, tenant_key from background_operation
      where deleted_at is null and tenant_key is not null
        and operation_type = ? and queue_provider = ? and status = 'queued' and progress ->> 'wholeHistory' = 'true'
      order by updated_at, background_operation_key limit ?`, [TRANSFER_MATCH_OPERATION, TRANSFER_MATCH_OUTBOX_PROVIDER, limit], 'all',
  );
  const summary = { completed: 0, failed: 0 };
  // A household whose whole-history run failed in this sweep (a lock it waited on too long, a row
  // changed under it) is tried again at the next tick, not once more for each entry it has queued.
  const failedHouseholds = new Set<number>();
  for (const candidate of [...bounded, ...wholeHistories.map((entry: Candidate): Candidate => ({ ...entry, wholeHistory: true }))]) {
    if (candidate.wholeHistory && failedHouseholds.has(candidate.tenant_key)) continue;
    try {
      if (await retryOne(em, candidate.background_operation_key)) summary.completed += 1;
    } catch (error) {
      summary.failed += 1;
      if (candidate.wholeHistory) failedHouseholds.add(candidate.tenant_key);
      // Rotate failing households behind other pending work, without changing their durable days.
      await em.fork().nativeUpdate(BackgroundOperation, { backgroundOperationKey: candidate.background_operation_key }, { updatedAt: new Date() });
      logger.warn({ backgroundOperationKey: candidate.background_operation_key, error }, 'Deferred transfer matching failed; will retry');
    }
  }
  return summary;
}

/** Claim one operation and run its matching in one transaction; false when there was nothing to run. */
async function retryOne(em: EntityManager, backgroundOperationKey: number): Promise<boolean> {
  return em.fork({ clear: true, keepTransactionContext: false }).transactional(async (tx) => {
    const [claimed] = await tx.getConnection().execute<{ background_operation_key: number }[]>(
      `select background_operation_key from background_operation
        where background_operation_key = ? and deleted_at is null
        for update skip locked`, [backgroundOperationKey], 'all', tx.getTransactionContext(),
    );
    if (!claimed) return false;
    const operation = await tx.findOneOrFail(BackgroundOperation, { backgroundOperationKey: claimed.background_operation_key }, { filters: false });
    const ruleRun = operation.operationType === 'rule.apply';
    if (ruleRun) {
      if (![BackgroundOperationStatus.FAILED, BackgroundOperationStatus.NEEDS_ACTION, BackgroundOperationStatus.STALE].includes(operation.status) || operation.progress?.['transferMatchingDone'] === true) return false;
    } else if (operation.status !== BackgroundOperationStatus.QUEUED) return false;
    const tenantKey = operation.tenantKey?.tenantKey;
    if (tenantKey === undefined) return false;
    const wholeHistory = !ruleRun && operation.progress?.['wholeHistory'] === true;
    const days = wholeHistory ? null : operation.progress?.[ruleRun ? 'recategorizedDays' : 'days'];
    if (days !== null && (!Array.isArray(days) || !days.every((day): day is number => typeof day === 'number' && Number.isSafeInteger(day)))) throw new Error('Transfer matching operation has invalid days');
    // A busy household cannot hold up the whole sweep. On timeout this transaction rolls back,
    // leaving its days for the next tick, and the next household can still proceed.
    await tx.getConnection().execute("select set_config('lock_timeout', '250ms', true)", [], 'all', tx.getTransactionContext());
    // Before matching reads: an entry locked here committed before the run's reads, so the run covers it.
    const absorbed = wholeHistory ? await lockQueuedOutboxEntries(tx, tenantKey, operation.backgroundOperationKey) : [];
    if (days === null || days.length > 0) await reconcileTransfers(tx, {
      actorType: TransactionAuditActorType.SYSTEM, apply: true,
      ...(days === null ? {} : { ranges: days.map((day) => ({ from: new Date(day * MS_PER_DAY), to: new Date(day * MS_PER_DAY) })) }),
      source: 'transfer-matching', tenantKey,
    });
    const finishedAt = new Date();
    for (const done of [operation, ...absorbed]) {
      done.progress = { ...done.progress, transferMatchingDone: true };
      if (ruleRun) continue;
      done.status = BackgroundOperationStatus.SUCCEEDED;
      done.finishedAt = finishedAt;
      done.retryable = false;
    }
    return true;
  });
}

/**
 * The household's other queued outbox entries, locked for this transaction. SKIP LOCKED: an entry
 * another delivery is running stays its own.
 */
async function lockQueuedOutboxEntries(tx: EntityManager, tenantKey: number, except: number): Promise<BackgroundOperation[]> {
  const rows = await tx.getConnection().execute<{ background_operation_key: number }[]>(
    `select background_operation_key from background_operation
      where tenant_key = ? and operation_type = ? and queue_provider = ? and status = 'queued'
        and deleted_at is null and background_operation_key <> ?
      for update skip locked`, [tenantKey, TRANSFER_MATCH_OPERATION, TRANSFER_MATCH_OUTBOX_PROVIDER, except], 'all', tx.getTransactionContext(),
  );
  if (rows.length === 0) return [];
  return tx.find(BackgroundOperation, { backgroundOperationKey: { $in: rows.map((row: { background_operation_key: number }) => row.background_operation_key) } }, { filters: false });
}
