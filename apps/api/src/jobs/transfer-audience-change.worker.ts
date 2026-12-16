import type { EntityManager } from '@mikro-orm/core';
import type { Logger } from 'pino';

import { DI } from '@app/database/di';
import { parseTransferAudienceChangePayload, type TransferAudienceChangePayload } from '@app/jobs/transfer-audience-change.queue';
import { rematchTransfersAfterAudienceChange } from '@service/transaction/transfer-audience.service';
import logger from '@utils/logger';

/**
 * Work one `transfer.audience-change` job, queued by an earlier release (`transfer-audience-change.queue.ts`):
 * matching over the household's whole history after a change of who sees one of its accounts. A
 * payload that is not one is dropped, never retried; a failed run is thrown, so pg-boss retries it
 * (the run rolls back as a whole).
 */
export async function handleTransferAudienceChangeJob(
  job: { data?: unknown; id: string },
  deps: { em?: EntityManager; logger?: Pick<Logger, 'info' | 'warn'>; run?: typeof rematchTransfersAfterAudienceChange } = {},
): Promise<void> {
  const log = deps.logger ?? logger;
  let change: TransferAudienceChangePayload;
  try {
    change = parseTransferAudienceChangePayload(job.data);
  } catch {
    log.warn({ jobId: job.id }, 'Dropped a transfer.audience-change job whose payload is not a change of who sees an account');
    return;
  }
  const result = await (deps.run ?? rematchTransfersAfterAudienceChange)(deps.em ?? DI.em, change);
  if (result.rowsChanged > 0) log.info({ jobId: job.id, pairsDissolved: result.pairsDissolved, pairsMatched: result.pairsMatched, tenantKey: change.tenantKey }, 'Transfer matching after a change of who sees an account');
}
