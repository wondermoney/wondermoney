import type { EntityManager } from '@mikro-orm/postgresql';
import type { Logger } from 'pino';

import { DI } from '@app/database/di';
import { ACTIVATION_NUDGE_QUEUE } from '@app/jobs/activation-nudge.queue';
import { type ActivationNudgeDeps, type ActivationNudgeRun, sendActivationNudges } from '@service/email/activation-nudge.service';
import { isEmailConfigured } from '@service/email/email-transport';
import { type LastActivationNudgeDeps, sendLastActivationNudges } from '@service/email/last-activation-nudge.service';
import { resolveStorageConfig } from '@service/storage/s3';
import logger from '@utils/logger';

/**
 * One activation nudge run: the first reminder (`sendActivationNudges`), then the second and last
 * (`sendLastActivationNudges`), whether or not the first got to its end: mailboxes that refuse one
 * must not hold up the other. It sends nothing with no email provider configured: a reminder written
 * to the API log is not one, and the accounts are left for a run that can send. When either stopped
 * at a sign of a provider or setup problem the job fails, so pg-boss retries it.
 */
export async function handleActivationNudgeJob(deps: {
  em?: EntityManager;
  env?: NodeJS.ProcessEnv;
  logger?: Pick<Logger, 'info'>;
  now?: Date;
  send?: ActivationNudgeDeps['send'];
  sendLast?: LastActivationNudgeDeps['send'];
  spacingMs?: number;
} = {}): Promise<null | { first: ActivationNudgeRun; last: ActivationNudgeRun }> {
  const env = deps.env ?? process.env;
  const log = deps.logger ?? logger;
  if (!deps.send && !isEmailConfigured(env)) {
    log.info({ queue: ACTIVATION_NUDGE_QUEUE }, 'Activation nudge skipped: no email provider configured');
    return null;
  }
  const shared = {
    em: deps.em ?? DI.em,
    env,
    importAvailable: resolveStorageConfig(env) !== null,
    ...(deps.spacingMs === undefined ? {} : { spacingMs: deps.spacingMs }),
  };
  const first = await sendActivationNudges({ ...shared, now: deps.now ?? new Date(), ...(deps.send ? { send: deps.send } : {}) });
  log.info({ ...first, queue: ACTIVATION_NUDGE_QUEUE }, 'Activation nudge run finished');
  // Its own time: the first can take minutes.
  const last = await sendLastActivationNudges({ ...shared, now: deps.now ?? new Date(), ...(deps.sendLast ? { send: deps.sendLast } : {}) });
  log.info({ ...last, queue: ACTIVATION_NUDGE_QUEUE }, 'Last activation nudge run finished');
  if (first.stopped || last.stopped) throw new Error('Activation nudge run stopped at a sign of a provider or setup problem');
  return { first, last };
}
