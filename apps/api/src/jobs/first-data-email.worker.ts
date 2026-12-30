import type { EntityManager } from '@mikro-orm/postgresql';
import type { Logger } from 'pino';

import { DI } from '@app/database/di';
import { FIRST_DATA_EMAIL_QUEUE } from '@app/jobs/first-data-email.queue';
import type { ClaimedEmailRun } from '@service/email/claimed-email-run';
import { isEmailConfigured } from '@service/email/email-transport';
import { type FirstDataEmailDeps, sendFirstDataEmails } from '@service/email/first-data-email.service';
import { type sendGoalFirstPlan, sendGoalFirstPlans } from '@service/email/goal-first-plan.service';
import logger from '@utils/logger';

/**
 * One first-data email run (`sendFirstDataEmails`). It does nothing with no email provider
 * configured: an email written to the API log reaches nobody. A run that stopped at a provider or
 * setup problem fails the job, so pg-boss retries it.
 */
export async function handleFirstDataEmailJob(deps: {
  em?: EntityManager;
  env?: NodeJS.ProcessEnv;
  logger?: Pick<Logger, 'info'>;
  now?: Date;
  send?: FirstDataEmailDeps['send'];
  sendPlan?: typeof sendGoalFirstPlan;
  spacingMs?: number;
} = {}): Promise<ClaimedEmailRun | null> {
  const log = deps.logger ?? logger;
  if (!isEmailConfigured(deps.env ?? process.env)) {
    log.info({ queue: FIRST_DATA_EMAIL_QUEUE }, 'First data email skipped: no email provider configured');
    return null;
  }
  const run = await sendFirstDataEmails({ em: deps.em ?? DI.em, env: deps.env, now: deps.now ?? new Date(), send: deps.send, spacingMs: deps.spacingMs });
  log.info({ ...run, queue: FIRST_DATA_EMAIL_QUEUE }, 'First data email run finished');
  if (run.stopped) throw new Error('First data email run stopped at a sign of a provider or setup problem');
  const plans = await sendGoalFirstPlans({ em: deps.em ?? DI.em, env: deps.env, now: deps.now ?? new Date(), send: deps.sendPlan, spacingMs: deps.spacingMs });
  log.info({ ...plans, queue: FIRST_DATA_EMAIL_QUEUE }, 'First plan email run finished');
  if (plans.stopped) throw new Error('First plan email run stopped at a sign of a provider or setup problem');
  return run;
}
