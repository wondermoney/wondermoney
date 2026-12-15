import type { EntityManager } from '@mikro-orm/core';
import type { Logger } from 'pino';

import { DI } from '@app/database/di';
import { parseTransferRematchPayload, type TransferRematchPayload } from '@app/jobs/transfer-rematch.queue';
import { rematchTransfersAfterAudienceChange } from '@service/transaction/transfer-audience.service';
import logger from '@utils/logger';

/**
 * Work one `transfer.rematch` job: matching over the household's whole history after a change of who
 * sees one of its accounts (`services/transaction/transfer-audience.service.ts`). A payload that is
 * not one is dropped, never retried; a failed run is thrown, so pg-boss retries it (the run rolls
 * back as a whole).
 */
export async function handleTransferRematchJob(
  job: { data?: unknown; id: string },
  deps: { em?: EntityManager; logger?: Pick<Logger, 'info' | 'warn'>; run?: typeof rematchTransfersAfterAudienceChange } = {},
): Promise<void> {
  const log = deps.logger ?? logger;
  let change: TransferRematchPayload;
  try {
    change = parseTransferRematchPayload(job.data);
  } catch {
    log.warn({ jobId: job.id }, 'Dropped a transfer.rematch job whose payload is not a change of who sees an account');
    return;
  }
  const result = await (deps.run ?? rematchTransfersAfterAudienceChange)(deps.em ?? DI.em, change);
  if (result.rowsChanged > 0) log.info({ jobId: job.id, pairsDissolved: result.pairsDissolved, pairsMatched: result.pairsMatched, tenantKey: change.tenantKey }, 'Transfer matching after a change of who sees an account');
}
