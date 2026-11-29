import type { EntityManager } from '@mikro-orm/postgresql';

import { type Appuser, AppuserAccountType } from '@entity/Appuser';
import { type RenderedEmailOutcome, sendWelcomeEmail, type WelcomeEmailInput } from '@service/email/email';
import logger from '@utils/logger';

/** The welcome's `sent_email` key: one row per account, so it goes once. */
export const WELCOME_EMAIL_TYPE = 'welcome:v1';

export interface WelcomeEmailProvider {
  send(input: WelcomeEmailInput): Promise<RenderedEmailOutcome>;
}

/** `already-sent`: this account's welcome was claimed before (sent, failed or under way). */
export type WelcomeEmailResult = 'already-sent' | 'failed' | 'sent' | 'skipped' | 'unknown';

/**
 * Sends a new account its welcome email, once. The sign-up calls it when it creates the account
 * (`recordSignup` reports `created`), fire-and-forget: a failure is recorded and logged, never
 * thrown, so it cannot fail the sign-up. The `sent_email` row is claimed before the send, so a
 * retried callback or a second device racing the first sends nothing; a failed send is not
 * retried. The demo account gets none.
 *
 * An account that joined someone else's household through an invite (its active membership is in
 * a household another person owns) gets the household-member copy, naming that household's owner.
 */
export async function sendWelcomeEmailOnce(
  em: EntityManager,
  appuser: Appuser,
  provider: WelcomeEmailProvider = { send: sendWelcomeEmail },
): Promise<WelcomeEmailResult> {
  if (appuser.accountType === AppuserAccountType.DEMO) return 'skipped';
  const connection = em.getConnection();
  const claimed = await connection.execute<{ sentEmailKey: number }>(
    `insert into "sent_email" ("appuser_appuser_key", "email_type", "sent_at", "status", "attempt_count", "created_at", "updated_at")
     values (?, ?, now(), 'sending', 1, now(), now())
     on conflict ("appuser_appuser_key", "email_type") do nothing returning "sent_email_key" as "sentEmailKey"`,
    [appuser.appuserKey, WELCOME_EMAIL_TYPE],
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
    const householdOwnerName = await joinedHouseholdOwnerName(em, appuser.appuserKey);
    outcome = await provider.send({
      emailAddress: appuser.emailAddress,
      ...(appuser.firstName ? { firstName: appuser.firstName } : {}),
      ...(householdOwnerName ? { householdOwnerName } : {}),
      language: appuser.language,
    });
  } catch (error) { // no-excuse-ok: catch -- a welcome that fails to send must never fail the sign-up
    logger.error({ appuserKey: appuser.appuserKey, error }, 'Welcome email failed to send');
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
      logger.warn({ appuserKey: appuser.appuserKey, errorCode: outcome.errorCode }, 'Welcome email refused by the email provider');
      await record('failed', 'rejected', null, outcome.errorCode ?? 'provider_rejected');
      return 'failed';
    case 'unknown':
      await record('unknown', 'unknown', null, 'provider_outcome_unknown');
      return 'unknown';
  }
}

/**
 * The owner's name of the household this account is an active member of, when somebody else owns
 * it: their first name, else their email address (as the invite email names its sender). Null for
 * the owner of their own household.
 */
async function joinedHouseholdOwnerName(em: EntityManager, appuserKey: number): Promise<null | string> {
  const row = await em.getConnection().execute<{ emailAddress: string; firstName: null | string }>(
    `select "owner"."first_name" as "firstName", "owner"."email_address" as "emailAddress"
       from "appuser_tenant" "membership"
       join "tenant" on "tenant"."tenant_key" = "membership"."tenant_key" and "tenant"."deleted_at" is null
       join "appuser" "owner" on "owner"."appuser_key" = "tenant"."owner_appuser_key"
      where "membership"."appuser_key" = ? and "membership"."record_active" = true and "membership"."deleted_at" is null
        and "tenant"."owner_appuser_key" <> "membership"."appuser_key"
      order by "membership"."appuser_tenant_key" desc
      limit 1`,
    [appuserKey],
    'get',
  ) as undefined | { emailAddress: string; firstName: null | string };
  if (!row) return null;
  return row.firstName?.trim() || row.emailAddress;
}
