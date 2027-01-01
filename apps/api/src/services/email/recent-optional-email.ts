import type { EntityManager } from '@mikro-orm/postgresql';

import { queryOne } from '@app/database/query-one';
import { BANK_KEY_SETUP_LINK_EMAIL_TYPE } from '@service/email/setup-activity';
import { WELCOME_EMAIL_TYPE } from '@service/email/welcome-email.service';

/** Maximum optional emails a person may receive in a rolling seven-day window before non-urgent senders hold back. */
export const OPTIONAL_EMAIL_WEEKLY_CAP = 3;
/** Rolling window for {@link OPTIONAL_EMAIL_WEEKLY_CAP}: seven days. */
export const OPTIONAL_EMAIL_WEEKLY_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * One row per optional email sent or reserved for person `a` after `since`. The quiet period
 * and weekly cap read the same four sources. Urgent emails count but are never blocked.
 * Exclude the current envelope when reclaiming an interrupted reservation.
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
  const rows = optionalEmailRowsSince(since);
  return { params: rows.params, sql: `not exists (${rows.sql})` };
}

function optionalEmailCountSince(since: Date, options: { excludeEmailType?: string } = {}) {
  const rows = optionalEmailRowsSince(since, options);
  return { params: rows.params, sql: `(select count(*)::int from (${rows.sql}) as optional_emails)` };
}

function optionalEmailRowsSince(since: Date, options: { excludeEmailType?: string } = {}) {
  const excludeClause = options.excludeEmailType ? ' and "recent"."email_type" <> ?' : '';
  const excludeParams = options.excludeEmailType ? [options.excludeEmailType] : [];
  return {
    params: [BANK_KEY_SETUP_LINK_EMAIL_TYPE, WELCOME_EMAIL_TYPE, ...excludeParams, since, since, since, since],
    sql: `select 1 from "sent_email" "recent"
           where "recent"."appuser_appuser_key" = "a"."appuser_key" and "recent"."status" <> 'failed'
             and "recent"."email_type" not like 'security:%' and "recent"."email_type" not like 'ba:c:%'
             and "recent"."email_type" <> ? and "recent"."email_type" <> ?${excludeClause}
             and greatest("recent"."sent_at", "recent"."provider_request_started_at") > ?
        union all
          select 1 from "bank_sync_alert_delivery" "recent"
           where "recent"."appuser_key" = "a"."appuser_key" and "recent"."channel" = 'email' and "recent"."status" not in ('failed', 'suppressed')
             and greatest("recent"."sent_at", "recent"."updated_at") > ?
        union all
          select 1 from "bank_recovery_delivery" "recent" join "bank_sync_incident" "i" on "i"."bank_sync_incident_key" = "recent"."bank_sync_incident_key"
           where "i"."appuser_key" = "a"."appuser_key" and "recent"."status" not in ('failed', 'suppressed')
             and greatest("recent"."sent_at", "recent"."updated_at") > ?
        union all
          select 1 from "credit_card_due_reminder_delivery" "recent" join "account" "card" on "card"."account_key" = "recent"."account_key"
           where "card"."account_owner_appuser_key" = "a"."appuser_key" and "recent"."channel" = 'email' and "recent"."status" not in ('failed', 'suppressed')
             and greatest("recent"."sent_at", "recent"."updated_at") > ?`,
  };
}

const weekBefore = (now: Date) => new Date(now.getTime() - OPTIONAL_EMAIL_WEEKLY_WINDOW_MS);

/** Whether the candidate `a` has room for another non-urgent email. */
export function withinOptionalEmailWeeklyCap(now: Date): { params: unknown[]; sql: string } {
  const count = optionalEmailCountSince(weekBefore(now));
  return { params: [...count.params, OPTIONAL_EMAIL_WEEKLY_CAP], sql: `${count.sql} < ?` };
}

/** Counts optional emails sent to `appuserKey` after `since` using {@link optionalEmailCountSince}. */
export async function countOptionalEmailsSince(
  em: EntityManager,
  appuserKey: number,
  since: Date,
  options: { excludeEmailType?: string } = {},
): Promise<number> {
  const count = optionalEmailCountSince(since, options);
  const row = await queryOne<{ count: number | string }>(
    em.getConnection(),
    `select ${count.sql} as "count" from (select ?::int as "appuser_key") "a"`,
    [...count.params, appuserKey],
    em.getTransactionContext(),
  );
  return Number(row?.count ?? 0);
}

/** Whether `appuserKey` is still under the rolling seven-day optional-email cap at `now`. */
export async function isWithinOptionalEmailWeeklyCap(
  em: EntityManager,
  appuserKey: number,
  now: Date,
  options: { excludeEmailType?: string } = {},
): Promise<boolean> {
  return (await countOptionalEmailsSince(em, appuserKey, weekBefore(now), options)) < OPTIONAL_EMAIL_WEEKLY_CAP;
}

/**
 * Serialize claims for the same person across digest, budget and reminder jobs. Check the cap
 * in a separate statement after taking the lock so READ COMMITTED sees the previous claim.
 * Release the lock before rendering or calling the provider.
 */
export function withEmailRecipientLock<T>(em: EntityManager, appuserKey: number, work: (tx: EntityManager) => Promise<T>): Promise<T> {
  return em.transactional(async (tx) => {
    await tx.getConnection().execute(
      'select "appuser_key" from "appuser" where "appuser_key" = ? for no key update',
      [appuserKey],
      'get',
      tx.getTransactionContext(),
    );
    return work(tx);
  });
}
