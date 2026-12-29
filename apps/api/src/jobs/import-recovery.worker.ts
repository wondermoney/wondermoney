import type { EntityManager } from '@mikro-orm/postgresql';
import type { Logger } from 'pino';

import { DI } from '@app/database/di';
import { IMPORT_RECOVERY_QUEUE } from '@app/jobs/import-recovery.queue';
import type { ClaimedEmailRun } from '@service/email/claimed-email-run';
import { isEmailConfigured } from '@service/email/email-transport';
import { sendImportRecoveries } from '@service/email/import-recovery.service';
import { resolveStorageConfig } from '@service/storage/s3';
import logger from '@utils/logger';

/**
 * One import recovery run (`sendImportRecoveries`). It does nothing on a server with no email
 * provider, or with no file storage, which cannot take the import it asks for. A run that stopped at
 * a provider or setup problem fails the job, so pg-boss retries it.
 */
export async function handleImportRecoveryJob(deps: {
  em?: EntityManager;
  env?: NodeJS.ProcessEnv;
  logger?: Pick<Logger, 'info'>;
  now?: Date;
  send?: Parameters<typeof sendImportRecoveries>[0]['send'];
  spacingMs?: number;
} = {}): Promise<ClaimedEmailRun | null> {
  const env = deps.env ?? process.env;
  const log = deps.logger ?? logger;
  if (!isEmailConfigured(env) || resolveStorageConfig(env) === null) {
    log.info({ queue: IMPORT_RECOVERY_QUEUE }, 'Import recovery skipped: no email provider or file storage configured');
    return null;
  }
  const run = await sendImportRecoveries({ em: deps.em ?? DI.em, env, now: deps.now ?? new Date(), send: deps.send, spacingMs: deps.spacingMs });
  log.info({ ...run, queue: IMPORT_RECOVERY_QUEUE }, 'Import recovery run finished');
  if (run.stopped) throw new Error('Import recovery run stopped at a sign of a provider or setup problem');
  return run;
}
