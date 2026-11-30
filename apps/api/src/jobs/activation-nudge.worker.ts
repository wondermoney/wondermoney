import type { EntityManager } from '@mikro-orm/postgresql';
import type { Logger } from 'pino';

import { DI } from '@app/database/di';
import { ACTIVATION_NUDGE_QUEUE } from '@app/jobs/activation-nudge.queue';
import { isActivationEmailsEnabled } from '@config/activation-emails';
import { type ActivationNudgeDeps, type ActivationNudgeRun, sendActivationNudges } from '@service/email/activation-nudge.service';
import { isEmailConfigured } from '@service/email/email-transport';
import { resolveStorageConfig } from '@service/storage/s3';
import logger from '@utils/logger';

/**
 * The daily activation nudge run (`sendActivationNudges`). It sends nothing while
 * `ACTIVATION_EMAILS_ENABLED` is off, which also keeps a schedule left by an earlier deploy from
 * sending, nor with no email provider configured: a reminder written to the API log is not one, and
 * the accounts are left for a run that can send. A run that stopped at a provider or setup problem
 * fails the job, so pg-boss retries it.
 */
export async function handleActivationNudgeJob(deps: {
  em?: EntityManager;
  env?: NodeJS.ProcessEnv;
  logger?: Pick<Logger, 'info'>;
  now?: Date;
  send?: ActivationNudgeDeps['send'];
  spacingMs?: number;
} = {}): Promise<ActivationNudgeRun | null> {
  const env = deps.env ?? process.env;
  const log = deps.logger ?? logger;
  if (!isActivationEmailsEnabled(env)) {
    log.info({ queue: ACTIVATION_NUDGE_QUEUE }, 'Activation nudge skipped: ACTIVATION_EMAILS_ENABLED is off');
    return null;
  }
  if (!deps.send && !isEmailConfigured(env)) {
    log.info({ queue: ACTIVATION_NUDGE_QUEUE }, 'Activation nudge skipped: no email provider configured');
    return null;
  }
  const run = await sendActivationNudges({
    em: deps.em ?? DI.em,
    env,
    importAvailable: resolveStorageConfig(env) !== null,
    now: deps.now ?? new Date(),
    ...(deps.send ? { send: deps.send } : {}),
    ...(deps.spacingMs === undefined ? {} : { spacingMs: deps.spacingMs }),
  });
  log.info({ ...run, queue: ACTIVATION_NUDGE_QUEUE }, 'Activation nudge run finished');
  if (run.stopped) throw new Error('Activation nudge run stopped at a sign of a provider or setup problem');
  return run;
}
