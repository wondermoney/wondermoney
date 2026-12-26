import type { EntityManager } from '@mikro-orm/postgresql';
import type { Logger } from 'pino';

import { DI } from '@app/database/di';
import { IMPORT_REMINDER_QUEUE } from '@app/jobs/import-reminder.queue';
import type { ClaimedEmailRun } from '@service/email/claimed-email-run';
import { isEmailConfigured } from '@service/email/email-transport';
import { type ImportReminderDeps, sendImportReminders } from '@service/email/import-reminder.service';
import { resolveStorageConfig } from '@service/storage/s3';
import logger from '@utils/logger';

/**
 * One import reminder run (`sendImportReminders`). It does nothing on a server with no email
 * provider, or with no file storage, which cannot take the import it asks for. A run that stopped at
 * a provider or setup problem fails the job, so pg-boss retries it.
 */
export async function handleImportReminderJob(deps: {
  em?: EntityManager;
  env?: NodeJS.ProcessEnv;
  logger?: Pick<Logger, 'info'>;
  now?: Date;
  send?: ImportReminderDeps['send'];
  spacingMs?: number;
} = {}): Promise<ClaimedEmailRun | null> {
  const env = deps.env ?? process.env;
  const log = deps.logger ?? logger;
  if (!isEmailConfigured(env) || resolveStorageConfig(env) === null) {
    log.info({ queue: IMPORT_REMINDER_QUEUE }, 'Import reminder skipped: no email provider or file storage configured');
    return null;
  }
  const run = await sendImportReminders({ em: deps.em ?? DI.em, env, now: deps.now ?? new Date(), send: deps.send, spacingMs: deps.spacingMs });
  log.info({ ...run, queue: IMPORT_REMINDER_QUEUE }, 'Import reminder run finished');
  if (run.stopped) throw new Error('Import reminder run stopped at a sign of a provider or setup problem');
  return run;
}
