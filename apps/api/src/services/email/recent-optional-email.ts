import type { EntityManager } from '@mikro-orm/postgresql';

import { BANK_KEY_SETUP_LINK_EMAIL_TYPE } from '@service/email/setup-activity';
import { WELCOME_EMAIL_TYPE } from '@service/email/welcome-email.service';

/** Maximum optional emails a person may receive in a rolling seven-day window before non-urgent senders hold back. */
export const OPTIONAL_EMAIL_WEEKLY_CAP = 3;
/** Rolling window for {@link OPTIONAL_EMAIL_WEEKLY_CAP}: seven days. */
export const OPTIONAL_EMAIL_WEEKLY_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * SQL: no optional email went to the person `a` after `since`, or may be about to go. Optional
 * emails leave their record in four places:
 *
 * - `sent_email`: budget alerts (one daily envelope `ba:d:...`; per-crossing sub-rows `ba:c:...`
 *   belong to that envelope and are not separate emails), weekly insights, the monthly story, the
 *   import reminder and every tip to get started.
 *   It also holds always-sent emails (`welcome:v1`, `security:*` and the bank key setup's link the
 *   person asked for), which are not optional and never count;
 * - the deliveries of the bank connection alerts, of the account recovery email and of the card
 *   payment reminders, whose email goes to the card's owner.
 *
 * One that was refused or suppressed reached nobody and does not count. A new kind of optional
 * email that keeps its record elsewhere is added here.
 */
export function noOptionalEmailSince(since: Date): { params: unknown[]; sql: string } {
  return {
    params: [BANK_KEY_SETUP_LINK_EMAIL_TYPE, WELCOME_EMAIL_TYPE, since, since, since, since],
    sql: `not exists (
          select 1 from "sent_email" "recent"
           where "recent"."appuser_appuser_key" = "a"."appuser_key" and "recent"."status" <> 'failed'
             and "recent"."email_type" not like 'security:%' and "recent"."email_type" not like 'ba:c:%'
             and "recent"."email_type" <> ? and "recent"."email_type" <> ?
             and greatest("recent"."sent_at", "recent"."provider_request_started_at") > ?)
        and not exists (
          select 1 from "bank_sync_alert_delivery" "recent"
           where "recent"."appuser_key" = "a"."appuser_key" and "recent"."channel" = 'email' and "recent"."status" not in ('failed', 'suppressed')
             and greatest("recent"."sent_at", "recent"."updated_at") > ?)
        and not exists (
          select 1 from "bank_recovery_delivery" "recent" join "bank_sync_incident" "i" on "i"."bank_sync_incident_key" = "recent"."bank_sync_incident_key"
           where "i"."appuser_key" = "a"."appuser_key" and "recent"."status" not in ('failed', 'suppressed')
             and greatest("recent"."sent_at", "recent"."updated_at") > ?)
        and not exists (
          select 1 from "credit_card_due_reminder_delivery" "recent" join "account" "card" on "card"."account_key" = "recent"."account_key"
           where "card"."account_owner_appuser_key" = "a"."appuser_key" and "recent"."channel" = 'email' and "recent"."status" not in ('failed', 'suppressed')
             and greatest("recent"."sent_at", "recent"."updated_at") > ?)`,
  };
}

/**
 * SQL scalar integer expression: how many optional emails went to the person `a` after `since`, or
 * may be about to go, across the same four tables as {@link noOptionalEmailSince}.
 *
 * Always-sent emails (`welcome:v1`, `security:*`, `bank-key-setup-link:v1`) never count, and
 * per-crossing budget rows (`ba:c:*`) are excluded so each daily budget alert counts once via its
 * `ba:d:*` envelope. Urgent optional emails (bank connection alerts, account recovery and card
 * payment reminders) are exempt from being blocked by the weekly cap, yet are still counted here so
 * non-urgent senders hold back after a busy week.
 *
 * Pass `excludeEmailType` when checking inside a reservation retry/reclaim so the envelope being
 * reclaimed does not count against itself.
 */
export function optionalEmailCountSince(
  since: Date,
  options: { excludeEmailType?: string } = {},
): { params: unknown[]; sql: string } {
  const excludeClause = options.excludeEmailType ? ' and "recent"."email_type" <> ?' : '';
  const excludeParams = options.excludeEmailType ? [options.excludeEmailType] : [];
  return {
    params: [BANK_KEY_SETUP_LINK_EMAIL_TYPE, WELCOME_EMAIL_TYPE, ...excludeParams, since, since, since, since],
    sql: `((select count(*)::int from "sent_email" "recent"
           where "recent"."appuser_appuser_key" = "a"."appuser_key" and "recent"."status" <> 'failed'
             and "recent"."email_type" not like 'security:%' and "recent"."email_type" not like 'ba:c:%'
             and "recent"."email_type" <> ? and "recent"."email_type" <> ?${excludeClause}
             and greatest("recent"."sent_at", "recent"."provider_request_started_at") > ?)
         + (select count(*)::int from "bank_sync_alert_delivery" "recent"
           where "recent"."appuser_key" = "a"."appuser_key" and "recent"."channel" = 'email' and "recent"."status" not in ('failed', 'suppressed')
             and greatest("recent"."sent_at", "recent"."updated_at") > ?)
         + (select count(*)::int from "bank_recovery_delivery" "recent" join "bank_sync_incident" "i" on "i"."bank_sync_incident_key" = "recent"."bank_sync_incident_key"
           where "i"."appuser_key" = "a"."appuser_key" and "recent"."status" not in ('failed', 'suppressed')
             and greatest("recent"."sent_at", "recent"."updated_at") > ?)
         + (select count(*)::int from "credit_card_due_reminder_delivery" "recent" join "account" "card" on "card"."account_key" = "recent"."account_key"
           where "card"."account_owner_appuser_key" = "a"."appuser_key" and "recent"."channel" = 'email' and "recent"."status" not in ('failed', 'suppressed')
             and greatest("recent"."sent_at", "recent"."updated_at") > ?))`,
  };
}

/**
 * SQL boolean predicate on person `a`: fewer than `limit` (default {@link OPTIONAL_EMAIL_WEEKLY_CAP})
 * optional emails have gone out in the rolling seven days ending at `now`.
 */
export function withinOptionalEmailWeeklyCap(
  now: Date,
  options: { excludeEmailType?: string; limit?: number } = {},
): { params: unknown[]; sql: string } {
  const since = new Date(now.getTime() - OPTIONAL_EMAIL_WEEKLY_WINDOW_MS);
  const count = optionalEmailCountSince(since, { excludeEmailType: options.excludeEmailType });
  return {
    params: [...count.params, options.limit ?? OPTIONAL_EMAIL_WEEKLY_CAP],
    sql: `${count.sql} < ?`,
  };
}

/** Counts optional emails sent to `appuserKey` after `since` using {@link optionalEmailCountSince}. */
export async function countOptionalEmailsSince(
  em: EntityManager,
  appuserKey: number,
  since: Date,
  options: { excludeEmailType?: string } = {},
): Promise<number> {
  const count = optionalEmailCountSince(since, options);
  const row = await em.getConnection().execute<{ count: number | string }>(
    `select ${count.sql} as "count" from (select ?::int as "appuser_key") "a"`,
    [...count.params, appuserKey],
    'get',
    em.getTransactionContext(),
  ) as undefined | { count: number | string };
  return Number(row?.count ?? 0);
}

/** Whether `appuserKey` is still under the rolling seven-day optional-email cap at `now`. */
export async function isWithinOptionalEmailWeeklyCap(
  em: EntityManager,
  appuserKey: number,
  now: Date,
  options: { excludeEmailType?: string; limit?: number } = {},
): Promise<boolean> {
  const since = new Date(now.getTime() - OPTIONAL_EMAIL_WEEKLY_WINDOW_MS);
  const limit = options.limit ?? OPTIONAL_EMAIL_WEEKLY_CAP;
  return (await countOptionalEmailsSince(em, appuserKey, since, { excludeEmailType: options.excludeEmailType })) < limit;
}
