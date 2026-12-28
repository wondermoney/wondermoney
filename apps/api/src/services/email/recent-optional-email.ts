import { BANK_KEY_SETUP_LINK_EMAIL_TYPE } from '@service/email/setup-activity';

/**
 * SQL: no optional email went to the person `a` after `since`, or may be about to go. Optional
 * emails leave their record in four places:
 *
 * - `sent_email`: budget alerts, weekly insights, the monthly story, the import
 *   reminder and every tip to get started.
 *   It also holds security emails and the bank key setup's link the person asked for, which are not
 *   optional and do not count;
 * - the deliveries of the bank connection alerts, of the account recovery email and of the card
 *   payment reminders, whose email goes to the card's owner.
 *
 * One that was refused or suppressed reached nobody and does not count. A new kind of optional
 * email that keeps its record elsewhere is added here.
 */
export function noOptionalEmailSince(since: Date): { params: unknown[]; sql: string } {
  return {
    params: [BANK_KEY_SETUP_LINK_EMAIL_TYPE, since, since, since, since],
    sql: `not exists (
          select 1 from "sent_email" "recent"
           where "recent"."appuser_appuser_key" = "a"."appuser_key" and "recent"."status" <> 'failed' and "recent"."email_type" not like 'security:%' and "recent"."email_type" <> ?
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
