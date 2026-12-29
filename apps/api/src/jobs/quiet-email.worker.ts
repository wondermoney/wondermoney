import type { EntityManager } from '@mikro-orm/postgresql';
import type { Logger } from 'pino';

import { DI } from '@app/database/di';
import { QUIET_EMAIL_QUEUE } from '@app/jobs/quiet-email.queue';
import type { ClaimedEmailRun } from '@service/email/claimed-email-run';
import { isEmailConfigured } from '@service/email/email-transport';
import { type QuietEmailDeps, sendQuietEmails } from '@service/email/quiet-email.service';
import logger from '@utils/logger';

/**
 * One quiet email run (`sendQuietEmails`). It does nothing with no email provider
 * configured: an email written to the API log reaches nobody. A run that stopped at a provider or
 * setup problem fails the job, so pg-boss retries it.
 */
export async function handleQuietEmailJob(deps: {
  em?: EntityManager;
  env?: NodeJS.ProcessEnv;
  logger?: Pick<Logger, 'info'>;
  now?: Date;
  send?: QuietEmailDeps['send'];
  spacingMs?: number;
} = {}): Promise<ClaimedEmailRun | null> {
  const log = deps.logger ?? logger;
  if (!isEmailConfigured(deps.env ?? process.env)) {
    log.info({ queue: QUIET_EMAIL_QUEUE }, 'Quiet email skipped: no email provider configured');
    return null;
  }
  const run = await sendQuietEmails({ em: deps.em ?? DI.em, env: deps.env, now: deps.now ?? new Date(), send: deps.send, spacingMs: deps.spacingMs });
  log.info({ ...run, queue: QUIET_EMAIL_QUEUE }, 'Quiet email run finished');
  if (run.stopped) throw new Error('Quiet email run stopped at a sign of a provider or setup problem');
  return run;
}
