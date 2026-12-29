import type { EntityManager } from '@mikro-orm/postgresql';
import { renderImportReminderEmail } from '@wondermoney/react-email';

import { instanceName } from '@config/instance-name';
import { AppuserAccountType } from '@entity/Appuser';
import { HouseholdRole } from '@entity/AppuserTenant';
import { BankConnectionStatus } from '@entity/BankConnection';
import { TenantType } from '@entity/Tenant';
import { TransactionImportSessionStatus } from '@entity/TransactionImportSession';
import { writableAccountToPersonSql } from '@service/account/account-visibility-sql';
import { recordCommsEmailSent } from '@service/analytics/service-events.service';
import { type ClaimedEmailRun, type EmailClaim, sendClaimedEmails } from '@service/email/claimed-email-run';
import { confirmedAddressSql } from '@service/email/confirmed-address';
import { type RenderedEmailOutcome, sendRenderedEmail } from '@service/email/email';
import { EmailCategory } from '@service/email/email-preferences';
import { IMPORTED_WITHIN, type ReminderMonth, reminderMonth } from '@service/email/import-reminder-window';
import { type NotificationUnsubscribe, notificationUnsubscribe } from '@service/email/notification-unsubscribe';
import { noOptionalEmailSince, withinOptionalEmailWeeklyCap } from '@service/email/recent-optional-email';
import { noArrivalInProgress } from '@service/email/setup-activity';
import { fromFileSql } from '@service/transaction-import/imported-transaction';
import { committedReachSql, importedAtSql, reviewedReachSql } from '@service/transaction-import/reached-accounts';
import { type AccountLanguage, accountLocale, copyLocale } from '@utils/account-language';
import { FRONTEND_URL } from '@utils/constants';

/** The reminder's `sent_email` key, one per month: `import-reminder:2026-12` asks for December's statement. */
export const importReminderEmailType = (month: Pick<ReminderMonth, 'firstDay'>) => `import-reminder:${month.firstDay.slice(0, 7)}`;

const DAY_MS = 24 * 60 * 60 * 1000;
/** Not within this long of another optional email... */
const GAP_MS = 3 * DAY_MS;
/** ...nor this long after the email to someone who had gone quiet, which already asked them back. */
const AFTER_QUIET_EMAIL_MS = 30 * DAY_MS;
/** At most this many a run, and there are five runs a month. */
export const IMPORT_REMINDER_BATCH_SIZE = 100;
/** Reminders with no import after them, after which they stop. */
const MAX_UNANSWERED = 2;

export interface ImportReminderDeps {
  em: EntityManager;
  /** Read for whether this server asks people to confirm their address; the worker's own by default. */
  env?: NodeJS.ProcessEnv;
  limit?: number;
  now: Date;
  send?: (input: ImportReminderEmailInput) => Promise<RenderedEmailOutcome>;
  /** The pause between sends; tests pass 0. */
  spacingMs?: number;
}

export interface ImportReminderEmailInput {
  accounts: RemindedAccount[];
  appuserKey: number;
  emailAddress: string;
  firstName?: string;
  language: AccountLanguage;
  /** The first day of the month to import, `yyyy-mm-dd`. */
  month: string;
}

export interface ImportReminderRecipient {
  accounts: RemindedAccount[];
  analyticsObjectedAt: Date | null;
  appuserKey: number;
  emailAddress: string;
  externalUserId: string;
  firstName: null | string;
  language: AccountLanguage;
}

export interface RemindedAccount {
  accountKey: number;
  name: null | string;
}

const isCommitted = (alias: string) => `("${alias}"."status" in ('${TransactionImportSessionStatus.SUCCEEDED}', '${TransactionImportSessionStatus.PARTIAL}') and "${alias}"."deleted_at" is null)`;

/**
 * SQL: the finished imports of the last three months, one row per account reached, with the newest
 * day of the lines there (`committedReachSql`, or what the sweep kept of it). A summary from before
 * that was kept names only the account the import was started on: `known` says whether it wrote
 * there, or wrote nothing new at all. When it left lines out, whose days are gone, they may have
 * reached the day of the import. `scope` narrows the imports `s`.
 */
const importsSql = (scope: string) => `
  select "s"."appuser_key", "s"."tenant_key", "reach"."account_key", "reach"."newest", "reach"."known", ${importedAtSql('s')} as "at"
    from "transaction_import_session" "s" cross join "clock"
    cross join lateral (
      select "lines"."account_key", "lines"."newest", true as "known" from ${committedReachSql('s')} "lines" where "s"."details_deleted_at" is null
      union all
      select "kept"."key"::int, "kept"."value", true from jsonb_each_text("s"."reached_accounts") "kept" where "s"."details_deleted_at" is not null
      union all
      select "s"."account_key",
             case when coalesce(("s"."row_counts" ->> 'skipped')::int, 0) > 0 then to_char(${importedAtSql('s')} at time zone 'UTC', 'YYYY-MM-DD') end,
             coalesce(("s"."row_counts" ->> 'imported')::int, 0) = 0 or exists (
               select 1 from "transaction" "t"
                where "t"."account_key" = "s"."account_key" and "t"."deleted_at" is null
                  and "t"."created_at" between "s"."created_at" and ${importedAtSql('s')} and ${fromFileSql('t')})
       where "s"."details_deleted_at" is not null and "s"."reached_accounts" is null and "s"."account_key" is not null) "reach"
   where ${isCommitted('s')} and ${scope}
     and ${importedAtSql('s')} > "clock"."now" - interval '${IMPORTED_WITHIN}' and ${importedAtSql('s')} <= "clock"."now"`;

/**
 * SQL: the files read and not imported, by the accounts in which every line repeats what is there
 * (`reviewedReachSql`, or what a cancel kept of it). They say an account has the month, until
 * the days a reminder may go have passed (`reviewsReadFrom`). They make nobody the last to import, and answer no reminder.
 */
const reviewsSql = (scope: string) => `
  select "s"."tenant_key", "reach"."account_key", "reach"."newest", "s"."updated_at" as "at"
    from "transaction_import_session" "s"
    cross join lateral (
      select "lines"."account_key", "lines"."newest" from ${reviewedReachSql('s')} "lines" where "s"."status" <> '${TransactionImportSessionStatus.CANCELLED}'
      union all
      select "kept"."key"::int, "kept"."value" from jsonb_each_text("s"."reached_accounts") "kept" where "s"."status" = '${TransactionImportSessionStatus.CANCELLED}') "reach"
   where "s"."status" in ('${TransactionImportSessionStatus.READY}', '${TransactionImportSessionStatus.NEEDS_MAPPING}', '${TransactionImportSessionStatus.CANCELLED}') and "s"."deleted_at" is null and ${scope}`;

/**
 * SQL: the account `acc` has the month that ended, whoever brought it. In doubt it does, so that
 * nobody who did import is told they did not:
 *
 * - any import into it finished after the month, whatever its lines are dated: a quiet account's
 *   file may only repeat what is there;
 * - or a file, or a bank, reached the second half of the month: a statement may close mid-month.
 *
 * A file reviewed in which every line repeats counts as an import. A line dated after it was brought
 * (a payment still to come) says nothing, nor does a transaction typed by hand.
 */
const hasMonth = `(exists (
      select 1 from (select "tenant_key", "account_key", "newest", "at" from "import" union all select "tenant_key", "account_key", "newest", "at" from "review") "brought"
       where "brought"."account_key" = "acc"."account_key" and "brought"."tenant_key" = "acc"."tenant_key"
         and ("brought"."at" >= "clock"."imported_from" or "brought"."newest" >= "clock"."second_half"))
    or exists (
      select 1 from "transaction" "t"
       where "t"."account_key" = "acc"."account_key" and "t"."deleted_at" is null
         and ("t"."enable_banking_transaction_id" is not null or "t"."nordigen_internal_transaction_id" is not null or ${fromFileSql('t')})
         and ("t"."created_at" >= "clock"."imported_from"
           or ("t"."transaction_date" >= "clock"."second_half"::date and "t"."transaction_date" <= "t"."created_at" + interval '1 day'))))`;

/** SQL: a file was imported into the account `accountKey` after `since`, by anyone. */
const importedIntoSince = (accountKey: string, since: string) => `(exists (
      select 1 from "import" "later" where "later"."account_key" = ${accountKey} and "later"."at" > ${since})
    or exists (
      select 1 from "transaction" "later" where "later"."account_key" = ${accountKey} and "later"."deleted_at" is null and "later"."created_at" > ${since} and ${fromFileSql('later')}))`;

/** SQL: no import followed the reminder `reminded` into any account it named. */
const isUnanswered = `not exists (
      select 1 from "import_reminder" "named"
       where "named"."appuser_key" = "reminded"."appuser_key" and "named"."month" = "reminded"."month" and ${importedIntoSince('"named"."account_key"', '"reminded"."reminded_at"')})`;

interface ReminderQuery {
  appuserKey?: number;
  env?: NodeJS.ProcessEnv;
}

/**
 * The people due the reminder at `now`, each with the accounts it names; nobody outside the days it
 * may go ({@link reminderMonth}). The quiet check-in needs only the keys, even beyond the daily batch.
 *
 * An account is named when, all of it judged on that account alone:
 *
 * - its last import by someone who may still change it is at most three months old, and the
 *   reminder is that person's: one account is never named to two people, even when that one has the
 *   reminders off. May change is the rule of `account-access.ts`: an active member of the household,
 *   not a viewer, and for a private account its owner or a member it is shared with for changes;
 * - it is not a credit card, whose statements close on a day of their own;
 * - it is open, and no live bank connection syncs it. One whose bank no longer gives access to the
 *   account syncs nothing;
 * - it does not have the month that ended ({@link hasMonth});
 * - it was not named already in two reminders that went unanswered.
 *
 * The person is active, not the demo account, with import reminders on, a confirmed address where
 * the server asks for one, no import or sync running, no optional email in three days and no quiet
 * email in thirty, and has not been reminded this month. After two reminders in a row with no import
 * at all, or none into what they named, nothing goes until the person imports again.
 *
 * The worker has no tenant context, so this reads every household; membership and the write rule
 * keep each name to someone who may see it. Someone whose mailbox refused this month's reminder
 * comes last, then whoever imported most recently comes first.
 */
export function findImportReminderRecipients(em: EntityManager, now: Date, options: ReminderQuery & { keysOnly: true }): Promise<{ appuserKey: number }[]>;
export function findImportReminderRecipients(em: EntityManager, now: Date, options?: ReminderQuery & { limit?: number }): Promise<ImportReminderRecipient[]>;
export async function findImportReminderRecipients(em: EntityManager, now: Date, options: ReminderQuery & { keysOnly?: boolean; limit?: number } = {}): Promise<{ appuserKey: number }[]> {
  const month = reminderMonth(now);
  if (!month) return [];
  const { appuserKey } = options;
  const noRecentEmail = noOptionalEmailSince(new Date(now.getTime() - GAP_MS));
  const withinCap = withinOptionalEmailWeeklyCap(now);
  const nothingInProgress = noArrivalInProgress(now);
  // Another member's import decides whose the reminder is, so one person is read with their household.
  const scope = appuserKey === undefined ? 'true' : '"s"."tenant_key" in (select "tenant_key" from "appuser_tenant" where "appuser_key" = ?)';
  const fields = options.keysOnly ? '"a"."appuser_key" as "appuserKey"' : `"a"."appuser_key" as "appuserKey", "a"."email_address" as "emailAddress", "a"."external_user_id" as "externalUserId",
            "a"."first_name" as "firstName", "a"."language", "a"."analytics_objected_at" as "analyticsObjectedAt",
            jsonb_agg(jsonb_build_object('accountKey', "acc"."account_key", 'name', "acc"."account_name") order by "acc"."at" desc, "acc"."account_key") as "accounts"`;
  return em.getConnection().execute<{ appuserKey: number }[]>(
    `with "clock" as (
       select ?::timestamptz as "now", ?::timestamptz as "imported_from", ?::text as "second_half", ?::date as "month"),
     "import" as materialized (${importsSql(scope)}),
     "review" as materialized (${reviewsSql(scope)}),
     "importer" as (
       select distinct on ("acc"."account_key") "acc"."account_key", "acc"."account_name", "acc"."tenant_key", "import"."appuser_key", "import"."at"
         from "import" cross join "clock"
         join "appuser" "person" on "person"."appuser_key" = "import"."appuser_key" and "person"."deleted_at" is null and "person"."record_active" = true
         join "appuser_tenant" "m" on "m"."appuser_key" = "person"."appuser_key" and "m"."tenant_key" = "import"."tenant_key" and "m"."record_active" = true and "m"."deleted_at" is null and "m"."role" <> ?
         join "tenant" "h" on "h"."tenant_key" = "m"."tenant_key" and "h"."tenant_type" = ? and "h"."record_active" = true and "h"."deleted_at" is null
         join "account" "acc" on "acc"."account_key" = "import"."account_key" and "acc"."tenant_key" = "m"."tenant_key" and "acc"."deleted_at" is null and "acc"."closed" = false
        where "import"."known" and ${writableAccountToPersonSql('acc', 'person')}
          and not exists (select 1 from "account_type" "type" where "type"."account_type_key" = "acc"."account_type_key" and "type"."description" = 'CREDIT_CARD')
          and ("acc"."bank_unavailable_since" is not null or not exists (
            select 1 from "bank_connection" "c"
             where "c"."bank_connection_key" = "acc"."bank_connection_key" and "c"."deleted_at" is null and "c"."status" = ?
               and ("c"."access_valid_until" is null or "c"."access_valid_until" > "clock"."now")))
        order by "acc"."account_key", "import"."at" desc, "import"."appuser_key")
     select ${fields}
       from "importer" "acc" cross join "clock"
       join "appuser" "a" on "a"."appuser_key" = "acc"."appuser_key"
       left join "sent_email" "refused" on "refused"."appuser_appuser_key" = "a"."appuser_key" and "refused"."email_type" = ? and "refused"."status" = 'failed'
      where not ${hasMonth}
        and (select count(*) from "import_reminder" "reminded"
              where "reminded"."appuser_key" = "a"."appuser_key" and "reminded"."account_key" = "acc"."account_key" and ${isUnanswered}) < ${MAX_UNANSWERED}
        and (select count(distinct "reminded"."month") from "import_reminder" "reminded"
              where "reminded"."appuser_key" = "a"."appuser_key" and ${isUnanswered}
                and not exists (select 1 from "transaction_import_session" "own" where "own"."appuser_key" = "a"."appuser_key" and ${isCommitted('own')} and ${importedAtSql('own')} > "reminded"."reminded_at")) < ${MAX_UNANSWERED}
        and not exists (select 1 from "import_reminder" "this" where "this"."appuser_key" = "a"."appuser_key" and "this"."month" = "clock"."month")
        and not exists (select 1 from "sent_email" "this" where "this"."appuser_appuser_key" = "a"."appuser_key" and "this"."email_type" = ? and not ("this"."status" = 'failed' and "this"."retryable" is true))
        and "a"."account_type" <> ? and "a"."marketing_opt_out" is null
        and not exists (
          select 1 from "email_notification_preference" "p"
           where "p"."appuser_key" = "a"."appuser_key" and "p"."deleted_at" is null and "p"."import_reminders_enabled" = false)
        ${confirmedAddressSql(options.env ?? process.env)}
        and ("a"."quiet_email_at" is null or "a"."quiet_email_at" <= ?)
        and ${noRecentEmail.sql}
        and ${withinCap.sql}
        and ${nothingInProgress.sql}
        ${appuserKey === undefined ? '' : 'and "a"."appuser_key" = ?'}
      group by "a"."appuser_key", "refused"."updated_at"
      ${options.keysOnly ? '' : 'order by "refused"."updated_at" nulls first, max("acc"."at") desc, "a"."appuser_key" limit ?'}`,
    [
      now, month.importedFrom, month.secondHalf, month.firstDay,
      ...(appuserKey === undefined ? [] : [appuserKey, appuserKey]),
      HouseholdRole.VIEWER, TenantType.REGULAR, BankConnectionStatus.LINKED,
      importReminderEmailType(month), importReminderEmailType(month), AppuserAccountType.DEMO, new Date(now.getTime() - AFTER_QUIET_EMAIL_MS),
      ...noRecentEmail.params, ...withinCap.params, ...nothingInProgress.params,
      ...(appuserKey === undefined ? [] : [appuserKey]),
      ...(options.keysOnly ? [] : [options.limit ?? IMPORT_REMINDER_BATCH_SIZE]),
    ],
    'all',
    em.getTransactionContext(),
  );
}

/**
 * Renders and sends one import reminder: the month, the accounts by name, and for each a link that
 * opens its import. Never an amount or a balance. A notification with a category of its own, whose
 * unsubscribe it carries in the footer and as the one-click `List-Unsubscribe`.
 */
export async function sendImportReminderEmail(
  input: ImportReminderEmailInput,
  unsubscribeFor: (appuserKey: number, category: EmailCategory, language: AccountLanguage) => NotificationUnsubscribe = notificationUnsubscribe,
): Promise<RenderedEmailOutcome> {
  const home = `${FRONTEND_URL.replace(/\/$/u, '')}/${accountLocale(input.language)}`;
  const unsubscribe = unsubscribeFor(input.appuserKey, EmailCategory.IMPORT_REMINDERS, input.language);
  const rendered = await renderImportReminderEmail({
    accounts: input.accounts.map(({ accountKey, name }) => ({ importUrl: `${home}/accounts/${accountKey}?start=import`, ...(name ? { name } : {}) })),
    brandName: instanceName(),
    ...(input.firstName ? { firstName: input.firstName } : {}),
    language: copyLocale(input.language),
    month: input.month,
    settingsUrl: `${home}/settings?tab=notifications`,
    unsubscribeUrl: unsubscribe.url,
  });
  return sendRenderedEmail({
    headers: unsubscribe.headers,
    html: rendered.html,
    // One per month: a send the provider accepted but answered with an error is not repeated.
    idempotencyKey: `${importReminderEmailType({ firstDay: input.month })}:${input.appuserKey}`,
    subject: rendered.subject,
    text: rendered.text,
    to: { email: input.emailAddress, ...(input.firstName ? { name: input.firstName } : {}) },
  });
}

/**
 * Takes the person's one reminder of the month: the `sent_email` row and the accounts named, in one
 * statement. The row is unique per person and month, so of two runs at once one gets it. Null when
 * it is taken, or when nothing is due any more: a run takes a minute or more, so the accounts are
 * read again here, and those are the ones the email names. Giving it back forgets the accounts and
 * leaves the row as refused, which puts the person last in the next runs.
 */
async function claimImportReminder(em: EntityManager, recipient: ImportReminderRecipient, now: Date, month: ReminderMonth, env?: NodeJS.ProcessEnv): Promise<EmailClaim | null> {
  const connection = em.getConnection();
  const [due] = await findImportReminderRecipients(em, now, { appuserKey: recipient.appuserKey, env });
  if (!due) return null;
  recipient.accounts = due.accounts;
  const claimed = await connection.execute<{ sentEmailKey: number }>(
    `with "taken" as (
       insert into "sent_email" ("appuser_appuser_key", "email_type", "sent_at", "status", "attempt_count", "created_at", "updated_at")
       values (?, ?, now(), 'sending', 1, now(), now())
       on conflict ("appuser_appuser_key", "email_type") do update
         set "sent_at" = now(), "status" = 'sending', "provider_outcome" = null, "retryable" = null, "updated_at" = now()
         where "sent_email"."status" = 'failed' and "sent_email"."retryable" is true
       returning "sent_email_key", "appuser_appuser_key"),
     "named" as (
       insert into "import_reminder" ("appuser_key", "account_key", "month", "reminded_at", "created_at", "updated_at")
       select "taken"."appuser_appuser_key", "account"."key"::int, ?::date, ?, now(), now()
         from "taken" cross join jsonb_array_elements_text(?::jsonb) as "account" ("key"))
     select "sent_email_key" as "sentEmailKey" from "taken"`,
    [recipient.appuserKey, importReminderEmailType(month), month.firstDay, now, JSON.stringify(due.accounts.map((account) => account.accountKey))],
    'get',
    em.getTransactionContext(),
  ) as undefined | { sentEmailKey: number };
  if (!claimed) return null;
  return {
    release: () => connection.execute(
      `with "returned" as (
         update "sent_email" set "status" = 'failed', "provider_outcome" = 'rejected', "retryable" = true, "updated_at" = now()
          where "sent_email_key" = ? returning "appuser_appuser_key")
       delete from "import_reminder" using "returned" where "import_reminder"."appuser_key" = "returned"."appuser_appuser_key" and "import_reminder"."month" = ?::date`,
      [claimed.sentEmailKey, month.firstDay],
    ),
    sentEmailKey: claimed.sentEmailKey,
  };
}

/** One run: the next {@link IMPORT_REMINDER_BATCH_SIZE} people due the reminder get it ({@link sendClaimedEmails} has what each outcome does). */
export async function sendImportReminders(deps: ImportReminderDeps): Promise<ClaimedEmailRun> {
  const { em, env, now } = deps;
  const month = reminderMonth(now);
  const send = deps.send ?? sendImportReminderEmail;
  return sendClaimedEmails({
    claim: (recipient, tx) => month ? claimImportReminder(tx, recipient, now, month, env) : Promise.resolve(null),
    em,
    label: 'Import reminder',
    onAccepted: async (recipient) => {
      await recordCommsEmailSent(
        em,
        { accountType: AppuserAccountType.REGULAR, analyticsObjectedAt: recipient.analyticsObjectedAt, externalUserId: recipient.externalUserId },
        { campaign: 'import_reminder', category: EmailCategory.IMPORT_REMINDERS, locale: recipient.language },
        { deliveryKey: month?.firstDay ?? '', env },
      );
    },
    recipients: await findImportReminderRecipients(em, now, { env, limit: deps.limit }),
    send: (recipient) => send({
      accounts: recipient.accounts,
      appuserKey: recipient.appuserKey,
      emailAddress: recipient.emailAddress,
      ...(recipient.firstName?.trim() ? { firstName: recipient.firstName.trim() } : {}),
      language: recipient.language,
      month: month?.firstDay ?? '',
    }),
    spacingMs: deps.spacingMs,
  });
}
