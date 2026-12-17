import type { EntityManager } from '@mikro-orm/core';
import type { Logger } from 'pino';

import { DI } from '@app/database/di';
import { parseTransferAudienceChangePayload, type TransferAudienceChangePayload } from '@app/jobs/transfer-audience-change.queue';
import { recordTransferMatchingAfterAudienceChange } from '@service/transaction/transfer-audience.service';
import logger from '@utils/logger';

/**
 * Work one `transfer.audience-change` job, queued by an earlier release (`transfer-audience-change.queue.ts`),
 * by moving it into the transfer-matching outbox: one whole-history entry for the household,
 * the entry a change of who sees an account records today, which the scheduled `transfer.match`
 * worker drains (`transfer-matching-retry.service.ts`). The entry commits in its own transaction
 * before this returns, so pg-boss acknowledges the job only once the rematch is durable; a failed
 * commit is thrown and pg-boss retries the job. A second delivery of the job adds a second entry,
 * which the household's next run completes with the first.
 *
 * Dropped, never retried, with a warning: a payload that is not a change of who sees an account,
 * and a household that no longer exists (its row is held until the entry commits, so it cannot go
 * in between).
 */
export async function handleTransferAudienceChangeJob(
  job: { data?: unknown; id: string },
  deps: { em?: EntityManager; logger?: Pick<Logger, 'info' | 'warn'>; record?: typeof recordTransferMatchingAfterAudienceChange } = {},
): Promise<void> {
  const log = deps.logger ?? logger;
  let change: TransferAudienceChangePayload;
  try {
    change = parseTransferAudienceChangePayload(job.data);
  } catch {
    log.warn({ jobId: job.id }, 'Dropped a transfer.audience-change job whose payload is not a change of who sees an account');
    return;
  }
  const record = deps.record ?? recordTransferMatchingAfterAudienceChange;
  const em: EntityManager = deps.em ?? DI.em;
  const recorded = await em.fork({ clear: true }).transactional(async (tx) => {
    // A system job across households: this reads one household's row, by the key the job names.
    const [household] = await tx.getConnection().execute<{ tenant_key: number }[]>(
      'select tenant_key from tenant where tenant_key = ? for key share', [change.tenantKey], 'all', tx.getTransactionContext(),
    );
    if (!household) return false;
    await record(tx, change);
    return true;
  });
  if (!recorded) {
    log.warn({ jobId: job.id, tenantKey: change.tenantKey }, 'Dropped a transfer.audience-change job for a household that no longer exists');
    return;
  }
  log.info({ jobId: job.id, tenantKey: change.tenantKey }, 'Moved a transfer.audience-change job into the transfer-matching outbox');
}
