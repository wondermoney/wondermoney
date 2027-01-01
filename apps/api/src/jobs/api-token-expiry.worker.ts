import type { EntityManager } from '@mikro-orm/postgresql';
import type { Job } from 'pg-boss';
import type { Logger } from 'pino';

import { DI } from '@app/database/di';
import { ApiToken } from '@entity/ApiToken';
import { AppuserTenant } from '@entity/AppuserTenant';
import { sendApiTokenExpiryEmail } from '@service/email/email';
import { type EmailOutcome, isEmailConfigured, resolveEmailDriver } from '@service/email/email-transport';
import logger from '@utils/logger';

const REMINDER_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

interface ApiTokenExpiryDeps {
  em?: EntityManager;
  isEmailConfigured?: () => boolean;
  logger?: Pick<Logger, 'info' | 'warn'>;
  now?: () => Date;
  sendEmail?: typeof sendApiTokenExpiryEmail;
}

/**
 * Email a seven-day reminder for every live token that expires inside the window.
 *
 * The worker EM has no tenant context, so the query spans every household; each token is
 * handled independently. `reminderSentAt` makes the daily run idempotent: it is set only when
 * the provider accepted the reminder, so a token is reminded once, and a retry after a partial
 * failure skips the ones already sent. By outcome:
 *
 * - accepted: `reminderSentAt` is set.
 * - the recipient refused (a bad address, a missing mailbox): `reminderRejectedAt` is set, and
 *   it is not retried.
 * - any other rejection, permanent ones included (a bad API key, an unverified domain, SMTP
 *   authentication: the server's setup, which the operator can fix), an unknown outcome from
 *   Resend, or a thrown send: nothing is recorded, so the job's own retry and the next daily run
 *   send it again, until the token expires. Such a failure fails the job. The idempotency key per
 *   token and expiry lets Resend drop a repeat of a reminder it already accepted.
 * - an unknown outcome over SMTP: `reminderSentAt` is set. The server had the whole message, and
 *   SMTP has no idempotency key, so every repeat could be another copy.
 * - intercepted (outside production): nothing is recorded; nothing was sent.
 *
 * With no email provider configured (`EMAIL_DRIVER=log` or nothing set) the job does nothing:
 * a reminder written to the API log is not a reminder.
 */
export const handleApiTokenExpiryReminderJob = async (
  job: Job<Record<string, never>>,
  deps: ApiTokenExpiryDeps = {},
) => {
  const em = deps.em ?? DI.em;
  const log = deps.logger ?? logger;
  const now = deps.now?.() ?? new Date();
  const emailConfigured = deps.isEmailConfigured ?? (() => isEmailConfigured());

  if (!emailConfigured()) {
    log.info({ jobId: job.id, queue: 'api-token.expiry-reminder' }, 'API token expiry reminder skipped: no email provider configured');
    return { sent: 0, skipped: 0 };
  }

  const tokens = await em.find(
    ApiToken,
    {
      appuserKey: { deletedAt: null, recordActive: true },
      deletedAt: null,
      expiresAt: { $gt: now, $lte: new Date(now.getTime() + REMINDER_WINDOW_MS) },
      reminderRejectedAt: null,
      reminderSentAt: null,
      revokedAt: null,
      tenantKey: { deletedAt: null, recordActive: true },
    },
    { filters: false, populate: ['appuserKey'] },
  );

  const sendEmail = deps.sendEmail ?? sendApiTokenExpiryEmail;
  let sent = 0;
  let failed = 0;
  let intercepted = 0;
  let rejected = 0;
  let unknown = 0;
  for (const apiToken of tokens) {
    const appuser = apiToken.appuserKey;
    if (!appuser.emailAddress) continue;
    const membership = await em.findOne(AppuserTenant, {
      appuserKey: appuser, deletedAt: null, recordActive: true, tenantKey: apiToken.tenantKey,
    }, { fields: ['appuserTenantKey'], filters: false });
    if (!membership) continue;
    let outcome: EmailOutcome;
    try {
      outcome = await sendEmail(
        { email: appuser.emailAddress, name: [appuser.firstName, appuser.lastName].filter(Boolean).join(' ') || undefined },
        {
          expiresAt: apiToken.expiresAt,
          idempotencyKey: `api-token-expiry:${apiToken.apiTokenKey}:${apiToken.expiresAt.toISOString()}`,
          language: appuser.language,
          tokenName: apiToken.name,
        },
      );
    } catch (error) {
      failed += 1;
      log.warn({ apiTokenKey: apiToken.apiTokenKey, error, jobId: job.id }, 'API token expiry reminder failed for a token');
      continue;
    }
    if (outcome.type === 'accepted') {
      apiToken.reminderSentAt = now;
      sent += 1;
    } else if (outcome.type === 'intercepted') {
      intercepted += 1;
    } else if (outcome.type === 'rejected' && outcome.recipient) {
      apiToken.reminderRejectedAt = now;
      rejected += 1;
      log.warn({ apiTokenKey: apiToken.apiTokenKey, errorCode: outcome.errorCode, jobId: job.id }, 'API token expiry reminder refused for its recipient; it will not be retried');
    } else if (outcome.type === 'unknown' && resolveEmailDriver() === 'smtp') {
      apiToken.reminderSentAt = now;
      unknown += 1;
      log.warn({ apiTokenKey: apiToken.apiTokenKey, jobId: job.id }, 'API token expiry reminder: the SMTP server did not say whether it took it; it will not be retried');
    } else {
      failed += 1;
      log.warn(
        { apiTokenKey: apiToken.apiTokenKey, errorCode: outcome.type === 'rejected' ? outcome.errorCode : undefined, jobId: job.id, outcome: outcome.type },
        'API token expiry reminder not accepted; it will be retried',
      );
    }
  }

  await em.flush();
  const result = { failed, intercepted, rejected, scanned: tokens.length, sent, unknown };
  log.info({ jobId: job.id, ...result, queue: 'api-token.expiry-reminder' }, 'API token expiry reminder finished');
  if (failed > 0) throw new Error(`API token expiry reminder failed for ${failed} of ${tokens.length} tokens`);
  return result;
};
