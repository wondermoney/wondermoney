import { createHash } from 'node:crypto';

import type { EntityManager } from '@mikro-orm/postgresql';
import { renderSecurityAlertEmail, type SecurityAlertDevice, type SecurityAlertEvent } from '@wondermoney/react-email';

import { instanceName } from '@config/instance-name';
import { AppuserAccountType } from '@entity/Appuser';
import { type RenderedEmailOutcome, sendRenderedEmail } from '@service/email/email';
import { supportInbox } from '@service/email/email-transport';
import { type AccountLanguage, accountLocale, copyLocale } from '@utils/account-language';
import { FRONTEND_URL } from '@utils/constants';
import logger from '@utils/logger';

export type { SecurityAlertEvent } from '@wondermoney/react-email';

/**
 * Security emails: a change to how an account is signed in to (a new sign-in from a device it has
 * not been used on recently, a password changed or added, two-factor authentication on or off, a
 * passkey added or removed), triggered from better-auth's hooks (`services/auth/security-alerts.ts`).
 * Account mail: sent whatever the notification settings say, with no unsubscribe, and with the
 * support inbox as reply-to when there is one. Never to the demo account.
 */

/** One security change, as the hook saw it. */
export interface SecurityAlertEmailInput {
  device?: SecurityAlertDevice;
  emailAddress: string;
  event: SecurityAlertEvent;
  firstName?: string;
  language: AccountLanguage;
  occurredAt: Date;
}

export interface SecurityEmailProvider {
  send(input: SecurityAlertEmailInput): Promise<RenderedEmailOutcome>;
}

export interface SecurityEmailRequest {
  /** The better-auth user it happened to (`appuser.external_user_id`). */
  authUserId: string;
  /** Where it came from, read from the request's user agent. */
  device?: SecurityAlertDevice;
  event: SecurityAlertEvent;
  /**
   * What makes this change itself, stable when a hook runs again for it: the new session's id, the
   * passkey's id, the time the password or the user row was written. One email per event and key.
   */
  eventKey: string;
  occurredAt: Date;
}

/**
 * `already-sent`: this event's email was claimed before (sent, failed or under way). `skipped`: no
 * account to send to (a better-auth user the auth callback has not set up yet, or a deleted one),
 * or the demo account.
 */
export type SecurityEmailResult = 'already-sent' | 'failed' | 'sent' | 'skipped' | 'unknown';

const COPY_LOCALES = ['en', 'pt', 'es', 'it'] as const;
const SENT_EMAIL_TYPE_MAX = 100;

/** The `sent_email` key of one event: `security:<event>:<key>`, the key hashed when it would not fit. */
export function securityEmailType(event: SecurityAlertEvent, eventKey: string): string {
  const type = `security:${event}:${eventKey}`;
  return type.length <= SENT_EMAIL_TYPE_MAX ? type : `security:${event}:${createHash('sha256').update(eventKey).digest('hex').slice(0, 32)}`;
}

/** Renders the security alert in the account's language and sends it. Account mail: no unsubscribe. */
interface Recipient {
  accountType: AppuserAccountType;
  appuserKey: number;
  emailAddress: string;
  firstName: null | string;
  language: AccountLanguage;
}

export async function sendSecurityAlertEmail(input: SecurityAlertEmailInput): Promise<RenderedEmailOutcome> {
  const inbox = supportInbox();
  const rendered = await renderSecurityAlertEmail({
    brandName: instanceName(),
    ...(input.device ? { device: input.device } : {}),
    event: input.event,
    ...(input.firstName ? { firstName: input.firstName } : {}),
    language: copyLocale(input.language, COPY_LOCALES),
    occurredAt: input.occurredAt,
    replyEnabled: Boolean(inbox),
    securityUrl: `${FRONTEND_URL.replace(/\/$/u, '')}/${accountLocale(input.language)}/settings?tab=security`,
  });
  return sendRenderedEmail({
    headers: {},
    html: rendered.html,
    ...(inbox ? { replyTo: { email: inbox } } : {}),
    subject: rendered.subject,
    text: rendered.text,
    to: { email: input.emailAddress, ...(input.firstName ? { name: input.firstName } : {}) },
  });
}

/** The live account of a better-auth user, or undefined before the auth callback sets it up and after its deletion. */
export async function findSecurityRecipient(em: EntityManager, authUserId: string): Promise<Recipient | undefined> {
  return await em.getConnection().execute<Recipient>(
    `select "appuser_key" as "appuserKey", "email_address" as "emailAddress", "first_name" as "firstName",
            "language", "account_type" as "accountType"
       from "appuser"
      where "external_user_id" = ? and "record_active" = true and "deleted_at" is null
      order by "appuser_key" desc
      limit 1`,
    [authUserId],
    'get',
  );
}

/**
 * Sends one security email, once per event. The hooks call it fire-and-forget, after the change is
 * saved: a failure is recorded and logged, never thrown, so it cannot undo or fail the change. The
 * `sent_email` row is claimed before the send, so a hook that runs again for the same event (the
 * same `eventKey`) sends nothing; a failed send is not retried. The email names when the change
 * happened and the kind of device, and nothing secret: no code, token or address.
 */
export async function sendSecurityEmailOnce(
  em: EntityManager,
  request: SecurityEmailRequest,
  provider: SecurityEmailProvider = { send: sendSecurityAlertEmail },
): Promise<SecurityEmailResult> {
  const recipient = await findSecurityRecipient(em, request.authUserId);
  if (!recipient || recipient.accountType === AppuserAccountType.DEMO) return 'skipped';

  const connection = em.getConnection();
  const claimed = await connection.execute<{ sentEmailKey: number }>(
    `insert into "sent_email" ("appuser_appuser_key", "email_type", "sent_at", "status", "attempt_count", "created_at", "updated_at")
     values (?, ?, now(), 'sending', 1, now(), now())
     on conflict ("appuser_appuser_key", "email_type") do nothing returning "sent_email_key" as "sentEmailKey"`,
    [recipient.appuserKey, securityEmailType(request.event, request.eventKey)],
    'get',
  ) as undefined | { sentEmailKey: number };
  if (!claimed) return 'already-sent';

  const record = (status: 'failed' | 'sent' | 'unknown', providerOutcome: null | RenderedEmailOutcome['type'], messageIds: null | string[], terminalReason: null | string) =>
    connection.execute(
      `update "sent_email" set "status" = ?, "provider_outcome" = ?, "provider_message_ids" = ?::jsonb, "terminal_reason" = ?, "retryable" = false, "updated_at" = now()
       where "sent_email_key" = ?`,
      [status, providerOutcome === 'intercepted' ? null : providerOutcome, messageIds ? JSON.stringify(messageIds) : null, terminalReason, claimed.sentEmailKey],
    );

  let outcome: RenderedEmailOutcome;
  try {
    outcome = await provider.send({
      ...(request.device ? { device: request.device } : {}),
      emailAddress: recipient.emailAddress,
      event: request.event,
      ...(recipient.firstName?.trim() ? { firstName: recipient.firstName.trim() } : {}),
      language: recipient.language,
      occurredAt: request.occurredAt,
    });
  } catch (error) { // no-excuse-ok: catch -- a security email that fails to send must never undo the change it reports
    logger.error({ appuserKey: recipient.appuserKey, error, event: request.event }, 'Security email failed to send');
    await record('failed', null, null, 'send_error');
    return 'failed';
  }

  switch (outcome.type) {
    case 'accepted':
      await record('sent', 'accepted', outcome.providerMessageIds, null);
      return 'sent';
    case 'intercepted':
      await record('sent', 'intercepted', null, 'intercepted');
      return 'sent';
    case 'rejected':
      logger.warn({ appuserKey: recipient.appuserKey, errorCode: outcome.errorCode, event: request.event }, 'Security email refused by the email provider');
      await record('failed', 'rejected', null, outcome.errorCode ?? 'provider_rejected');
      return 'failed';
    case 'unknown':
      await record('unknown', 'unknown', null, 'provider_outcome_unknown');
      return 'unknown';
  }
}
