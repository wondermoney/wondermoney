import type { EntityManager } from '@mikro-orm/postgresql';
import { renderQuietCheckInEmail, renderQuietEmail } from '@wondermoney/react-email';
import { fromZonedTime } from 'date-fns-tz';

import { instanceName } from '@config/instance-name';
import { AppuserAccountType } from '@entity/Appuser';
import { HouseholdRole } from '@entity/AppuserTenant';
import { BankConnectionStatus } from '@entity/BankConnection';
import { EnableBankingConnectionStatus } from '@entity/EnableBankingConnection';
import { TenantType } from '@entity/Tenant';
import { recordCommsEmailSent } from '@service/analytics/service-events.service';
import { loadConnectionHealth } from '@service/bank-sync-alerts/bank-sync-alert-health.repository';
import { decideBankSyncAlert } from '@service/bank-sync-alerts/bank-sync-alert-policy';
import { LISBON_TIME_ZONE } from '@service/budget/aggregation-periods';
import { type ClaimedEmailRun, type EmailClaim, sendClaimedEmails } from '@service/email/claimed-email-run';
import { confirmedAddressSql } from '@service/email/confirmed-address';
import { type RenderedEmailOutcome, sendRenderedEmail } from '@service/email/email';
import { EmailCategory } from '@service/email/email-preferences';
import { supportInbox } from '@service/email/email-transport';
import { reminderMonth } from '@service/email/import-reminder-window';
import { findImportReminderRecipients } from '@service/email/import-reminder.service';
import { type NotificationUnsubscribe, notificationUnsubscribe } from '@service/email/notification-unsubscribe';
import { CHECK_IN_AFTER_DAYS, IMPORT_REMINDER_LOOKAHEAD_DAYS, QUIET_AFTER_DAYS, QUIET_EMAIL_EVERY, QUIET_UNTIL_DAYS } from '@service/email/quiet-email-window';
import { noOptionalEmailSince, withinOptionalEmailWeeklyCap } from '@service/email/recent-optional-email';
import { noArrivalInProgress } from '@service/email/setup-activity';
import { resolveStorageConfig } from '@service/storage/s3';
import { type AccountLanguage, accountLocale, copyLocale } from '@utils/account-language';
import { FRONTEND_URL } from '@utils/constants';

/** The email's `sent_email` key. `appuser.quiet_email_at` is what keeps it to one in six months. */
export const QUIET_EMAIL_TYPE = 'quiet:v1';

const DAY_MS = 24 * 60 * 60 * 1000;
/** Not within this long of another optional email. */
export const QUIET_EMAIL_GAP_MS = 3 * DAY_MS;
/** One daily batch shared by both messages, longest quiet first. */
export const QUIET_EMAIL_BATCH_SIZE = 100;
/** Only transactions of the last 60 days are news: the web app's list of all accounts opens on those. */
const NEWS_REACH_MS = 60 * DAY_MS;

export interface QuietEmailDeps {
  em: EntityManager;
  env?: NodeJS.ProcessEnv;
  limit?: number;
  now: Date;
  send?: (input: QuietEmailInput) => Promise<RenderedEmailOutcome>;
  /** The pause between sends; tests pass 0. */
  spacingMs?: number;
}

export interface QuietEmailInput {
  appuserKey: number;
  emailAddress: string;
  firstName?: string;
  language: AccountLanguage;
  lastUsedOn: string;
  /** Null for the plain check-in. */
  news: null | QuietNews;
}

/** What arrived in the person's own accounts since the last day they used the app. */
export interface QuietNews {
  /** How many of their accounts it arrived in. */
  accounts: number;
  /** The account that holds the newest transaction. */
  newestAccountKey: number;
  transactions: number;
}

export interface QuietRecipient {
  analyticsObjectedAt: Date | null;
  appuserKey: number;
  emailAddress: string;
  externalUserId: string;
  firstName: null | string;
  language: AccountLanguage;
  lastUsedOn: string;
  /** Null for the plain check-in. */
  news: null | QuietNews;
  /** `appuser.quiet_email_at` before this send, put back when it is to be tried again. */
  previousAt: Date | null;
}

type RecipientRow = Omit<QuietRecipient, 'news' | 'previousAt'> & {
  accounts: number;
  newestAccountKey: null | number;
  previousAt: Date | null | string;
  transactions: number;
};

const utcDay = (now: Date, daysAgo: number) => new Date(now.getTime() - daysAgo * DAY_MS).toISOString().slice(0, 10);

/**
 * SQL: the person `a` may get the email at `now`, whatever there is to tell: active, not the demo
 * account, a known last day of use {@link CHECK_IN_AFTER_DAYS} to {@link QUIET_UNTIL_DAYS} days ago, not
 * opted out of tips to get started (nor of every optional email), none of these emails in six
 * months, no optional email in three days, room under the weekly cap, and no bank connection of
 * theirs that ended or was refused while an open account still hangs on it.
 */
function mayGetQuietEmail(now: Date): { params: unknown[]; sql: string } {
  const noRecentEmail = noOptionalEmailSince(new Date(now.getTime() - QUIET_EMAIL_GAP_MS));
  const withinCap = withinOptionalEmailWeeklyCap(now);
  return {
    params: [
      AppuserAccountType.DEMO, utcDay(now, QUIET_UNTIL_DAYS), utcDay(now, CHECK_IN_AFTER_DAYS), now, ...noRecentEmail.params, ...withinCap.params,
      BankConnectionStatus.ERROR, BankConnectionStatus.EXPIRED, BankConnectionStatus.REVOKED, now,
    ],
    sql: `"a"."deleted_at" is null and "a"."record_active" = true and "a"."account_type" <> ?
        and "a"."last_used_on" between ? and ?
        and ("a"."quiet_email_at" is null or "a"."quiet_email_at" <= ?::timestamptz - interval '${QUIET_EMAIL_EVERY}')
        and "a"."marketing_opt_out" is null
        and not exists (
          select 1 from "email_notification_preference" "p"
           where "p"."appuser_key" = "a"."appuser_key" and "p"."deleted_at" is null and "p"."growth_emails_enabled" = false)
        and ${noRecentEmail.sql}
        and ${withinCap.sql}
        and not exists (
          select 1 from "bank_connection" "c"
           where "c"."appuser_key" = "a"."appuser_key" and "c"."deleted_at" is null and ("c"."status" in (?, ?, ?) or "c"."access_valid_until" <= ?)
             and exists (
               select 1 from "account" "synced"
                where "synced"."bank_connection_key" = "c"."bank_connection_key" and "synced"."deleted_at" is null and "synced"."closed" = false))`,
  };
}

// Both messages require visible, booked data owned by a current non-viewer in a regular household.
const ownTransactions = `
           from "account" "acc"
           join "appuser_tenant" "m" on "m"."tenant_key" = "acc"."tenant_key" and "m"."appuser_key" = "a"."appuser_key" and "m"."record_active" = true and "m"."deleted_at" is null and "m"."role" <> ?
           join "tenant" "h" on "h"."tenant_key" = "acc"."tenant_key" and "h"."tenant_type" = ? and "h"."record_active" = true and "h"."deleted_at" is null
           join "transaction" "t" on "t"."account_key" = "acc"."account_key" and "t"."tenant_key" = "acc"."tenant_key"
           join "transaction_status" "st" on "st"."transaction_status_key" = "t"."transaction_status_key" and "st"."name" = 'BOOKED'
          where "acc"."account_owner_appuser_key" = "a"."appuser_key" and "acc"."deleted_at" is null
            and "t"."deleted_at" is null and "t"."hidden" = false`;

/** Check again when claiming, in case the account closed, they became a viewer or a bank was linked. */
function mayGetCheckIn(now: Date) {
  const idle = noArrivalInProgress(now);
  return {
    params: [utcDay(now, QUIET_AFTER_DAYS), HouseholdRole.VIEWER, TenantType.REGULAR, ...idle.params],
    sql: `and "a"."last_used_on" >= ?
        and exists (select 1 ${ownTransactions} and "acc"."closed" = false)
        and not exists (
          select 1 from "account" "linked"
           where "linked"."account_owner_appuser_key" = "a"."appuser_key" and "linked"."deleted_at" is null and "linked"."closed" = false
             and ("linked"."account_id" is not null or "linked"."nordigen_requisition_key" is not null
               or "linked"."enable_banking_connection_key" is not null or "linked"."bank_connection_key" is not null))
        and ${idle.sql}`,
  };
}

/**
 * Use the reminder's actual eligibility at its next run, including the person's switch and the
 * statement month. A check-in candidate already clears the cooldowns and has no import in progress.
 */
async function pendingReminders(em: EntityManager, now: Date, env: NodeJS.ProcessEnv, appuserKey?: number) {
  if (!resolveStorageConfig(env)) return new Set<number>();
  for (let days = 0; days <= IMPORT_REMINDER_LOOKAHEAD_DAYS; days++) {
    const day = new Date(now.getTime() + days * DAY_MS);
    if (!reminderMonth(day)) continue;
    const run = fromZonedTime(`${utcDay(day, 0)}T15:30:00`, LISBON_TIME_ZONE);
    const due = await findImportReminderRecipients(em, run, { appuserKey, env, keysOnly: true });
    return new Set(due.map((person) => person.appuserKey));
  }
  return new Set<number>();
}

/**
 * The people due the quiet email at `now`, the longest quiet first: those {@link mayGetQuietEmail}
 * lets through with news, or with manual or imported data and no reminder due soon. News takes
 * precedence on day 21. Neither goes to someone whose bank connections raise an alert.
 *
 * Nobody is called quiet for want of a record: with no known day of last use, as for someone who
 * has not come back since the server began to record it, nothing goes.
 *
 * News is booked transactions that arrived after the last day of use and are dated in the last 60
 * days, in accounts the person owns, in a regular household they belong to now, but not as a viewer:
 * the email asks them to correct categories, which a viewer cannot. The owner always sees their own
 * account, and no one else's is read, so nothing here gives another member's data away. Hidden and
 * deleted ones do not count.
 *
 * Someone whose mailbox refused this email before comes after everyone else, so a few that keep
 * refusing neither fill the batch nor stop the run ({@link sendClaimedEmails}) ahead of the rest.
 *
 * The worker has no tenant context, so this reads every household; ownership and membership keep
 * each person's counts to their own.
 */
export async function findQuietRecipients(em: EntityManager, now: Date, limit = QUIET_EMAIL_BATCH_SIZE, env: NodeJS.ProcessEnv = process.env): Promise<QuietRecipient[]> {
  const may = mayGetQuietEmail(now);
  const checkIn = mayGetCheckIn(now);
  const rows = await em.getConnection().execute<RecipientRow[]>(
    `select "a"."appuser_key" as "appuserKey", "a"."email_address" as "emailAddress", "a"."external_user_id" as "externalUserId",
            "a"."first_name" as "firstName", "a"."language", "a"."analytics_objected_at" as "analyticsObjectedAt",
            "a"."last_used_on"::text as "lastUsedOn", "a"."quiet_email_at" as "previousAt",
            "news"."transactions", "news"."accounts", "news"."newest_account_key" as "newestAccountKey"
       from "appuser" "a"
       cross join lateral (
         select count(*)::int as "transactions", count(distinct "acc"."account_key")::int as "accounts",
                (array_agg("acc"."account_key" order by coalesce("t"."transaction_date", "t"."created_at") desc, "t"."transaction_key" desc))[1] as "newest_account_key"
           ${ownTransactions}
            and "t"."created_at" >= ("a"."last_used_on" + 1)::timestamp at time zone 'UTC' and "t"."created_at" <= ?
            and coalesce("t"."transaction_date", "t"."created_at") between ? and ?) "news"
       left join "sent_email" "refused" on "refused"."appuser_appuser_key" = "a"."appuser_key" and "refused"."email_type" = ? and "refused"."status" = 'failed'
      where ${may.sql}
        and (("news"."transactions" > 0 and "a"."last_used_on" <= ? ${confirmedAddressSql(env)})
          or ("news"."transactions" = 0 ${checkIn.sql}))
      order by "refused"."updated_at" nulls first, "a"."last_used_on", "a"."appuser_key"`,
    [HouseholdRole.VIEWER, TenantType.REGULAR, now, new Date(now.getTime() - NEWS_REACH_MS), now, QUIET_EMAIL_TYPE, ...may.params, utcDay(now, QUIET_AFTER_DAYS), ...checkIn.params],
  );
  if (rows.length === 0) return [];
  const troubled = await ownersOfTroubledConnections(em, now);
  const pending = rows.some((row) => row.transactions === 0) ? await pendingReminders(em, now, env) : new Set<number>();
  return rows.filter((row) => !troubled.has(row.appuserKey) && (row.transactions > 0 || !pending.has(row.appuserKey))).slice(0, limit).map((row) => ({
    analyticsObjectedAt: row.analyticsObjectedAt,
    appuserKey: row.appuserKey,
    emailAddress: row.emailAddress,
    externalUserId: row.externalUserId,
    firstName: row.firstName,
    language: row.language,
    lastUsedOn: row.lastUsedOn,
    news: row.newestAccountKey === null ? null : { accounts: row.accounts, newestAccountKey: row.newestAccountKey, transactions: row.transactions },
    previousAt: row.previousAt === null ? null : new Date(row.previousAt),
  }));
}

/**
 * The people with a bank connection that needs them: one the bank connection alerts speak of now
 * (`bank-sync-alert-policy.ts`), whenever that alert went, or one whose access has ended.
 */
async function ownersOfTroubledConnections(em: EntityManager, now: Date): Promise<Set<number>> {
  const connections = await loadConnectionHealth(em, { scope: 'all' });
  return new Set(connections
    .filter((health) => health.status === EnableBankingConnectionStatus.EXPIRED
      || (health.accessValidUntil !== null && health.accessValidUntil <= now)
      || decideBankSyncAlert(health, now) !== null)
    .map((health) => health.appuserKey));
}

/**
 * Sends news with one button to the transactions, or a generic check-in linking to Home.
 * The check-in never includes a name or account details. A notification (tips to get
 * started): it carries that category's unsubscribe, in the footer and as the one-click
 * `List-Unsubscribe`. With a support inbox the news email invites a reply, and replies go there.
 */
export async function sendQuietEmail(
  input: QuietEmailInput,
  unsubscribeFor: (appuserKey: number, category: EmailCategory, language: AccountLanguage) => NotificationUnsubscribe = notificationUnsubscribe,
): Promise<RenderedEmailOutcome> {
  const { news } = input;
  const home = `${FRONTEND_URL.replace(/\/$/u, '')}/${accountLocale(input.language)}`;
  const unsubscribe = unsubscribeFor(input.appuserKey, EmailCategory.GROWTH, input.language);
  const inbox = news ? supportInbox() : undefined;
  const shared = {
    brandName: instanceName(),
    language: copyLocale(input.language),
    settingsUrl: `${home}/settings?tab=notifications`,
    unsubscribeUrl: unsubscribe.url,
  };
  const rendered = news ? await renderQuietEmail({
    ...shared,
    accounts: news.accounts,
    ctaUrl: `${home}/accounts/${news.accounts > 1 ? 'transactions' : news.newestAccountKey}`,
    ...(input.firstName ? { firstName: input.firstName } : {}),
    replyEnabled: Boolean(inbox),
    transactions: news.transactions,
  }) : await renderQuietCheckInEmail({ ...shared, ctaUrl: home });
  return sendRenderedEmail({
    headers: unsubscribe.headers,
    html: rendered.html,
    // One per quiet spell: a send the provider accepted but answered with an error is not repeated.
    idempotencyKey: `${QUIET_EMAIL_TYPE}:${input.appuserKey}:${input.lastUsedOn}`,
    ...(inbox ? { replyTo: { email: inbox } } : {}),
    subject: rendered.subject,
    text: rendered.text,
    to: { email: input.emailAddress, ...(news && input.firstName ? { name: input.firstName } : {}) },
  });
}

/**
 * Takes the person's one quiet email of the six months: stamps `quiet_email_at` and writes the
 * `sent_email` row in one statement, and only if they may still get it, since a run takes a
 * minute or more: null when they came back, opted out or got another email meanwhile, or another
 * run took it. Giving it back restores the date and leaves the row as refused, which puts the
 * person last in the next runs ({@link findQuietRecipients}).
 */
async function claimQuietEmail(em: EntityManager, recipient: QuietRecipient, now: Date, env: NodeJS.ProcessEnv): Promise<EmailClaim | null> {
  const connection = em.getConnection();
  if (!recipient.news && (await pendingReminders(em, now, env, recipient.appuserKey)).has(recipient.appuserKey)) return null;
  const may = mayGetQuietEmail(now);
  const variant = recipient.news ? { params: [], sql: confirmedAddressSql(env) } : mayGetCheckIn(now);
  const claimed = await connection.execute<{ sentEmailKey: number }>(
    `with "taken" as (
       update "appuser" "a" set "quiet_email_at" = ? where "a"."appuser_key" = ? and "a"."last_used_on" = ? and ${may.sql} ${variant.sql} returning "a"."appuser_key")
     insert into "sent_email" ("appuser_appuser_key", "email_type", "sent_at", "status", "attempt_count", "created_at", "updated_at")
     select "appuser_key", ?, now(), 'sending', 1, now(), now() from "taken"
     -- A row still there, refused before or from the last one on a server whose purge has not run, starts over.
     on conflict ("appuser_appuser_key", "email_type") do update
       set "sent_at" = now(), "status" = 'sending', "attempt_count" = 1, "provider_outcome" = null, "provider_message_ids" = null, "terminal_reason" = null, "retryable" = null, "updated_at" = now()
     returning "sent_email_key" as "sentEmailKey"`,
    [now, recipient.appuserKey, recipient.lastUsedOn, ...may.params, ...variant.params, QUIET_EMAIL_TYPE],
    'get',
    em.getTransactionContext(),
  ) as undefined | { sentEmailKey: number };
  if (!claimed) return null;
  return {
    release: () => connection.execute(
      `with "returned" as (
         update "sent_email" set "status" = 'failed', "provider_outcome" = 'rejected', "retryable" = true, "updated_at" = now()
          where "sent_email_key" = ? returning "appuser_appuser_key")
       update "appuser" set "quiet_email_at" = ? from "returned" where "appuser"."appuser_key" = "returned"."appuser_appuser_key" and "appuser"."deleted_at" is null`,
      [claimed.sentEmailKey, recipient.previousAt],
    ),
    sentEmailKey: claimed.sentEmailKey,
  };
}

/** One run: the next {@link QUIET_EMAIL_BATCH_SIZE} people due the quiet email get it ({@link sendClaimedEmails} has what each outcome does). */
export async function sendQuietEmails(deps: QuietEmailDeps): Promise<ClaimedEmailRun> {
  const { em, now } = deps;
  const env = deps.env ?? process.env;
  const send = deps.send ?? sendQuietEmail;
  return sendClaimedEmails({
    claim: (recipient, tx) => claimQuietEmail(tx, recipient, now, env),
    em,
    label: 'Quiet email',
    onAccepted: async (recipient) => {
      await recordCommsEmailSent(
        em,
        { accountType: AppuserAccountType.REGULAR, analyticsObjectedAt: recipient.analyticsObjectedAt, externalUserId: recipient.externalUserId },
        { campaign: recipient.news ? 'while_away' : 'quiet_check_in', category: EmailCategory.GROWTH, locale: recipient.language },
        { deliveryKey: recipient.lastUsedOn, env },
      );
    },
    recipients: await findQuietRecipients(em, now, deps.limit, env),
    send: (recipient) => send({
      appuserKey: recipient.appuserKey,
      emailAddress: recipient.emailAddress,
      ...(recipient.news && recipient.firstName?.trim() ? { firstName: recipient.firstName.trim() } : {}),
      language: recipient.language,
      lastUsedOn: recipient.lastUsedOn,
      news: recipient.news,
    }),
    spacingMs: deps.spacingMs,
  });
}
