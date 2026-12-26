import type { EntityManager } from '@mikro-orm/postgresql';
import { renderFirstDataEmail } from '@wondermoney/react-email';

import { ACCOUNT_AUTO_SYNC_REQUISITION_OPERATION_TYPE } from '@app/jobs/account-auto-sync.queue';
import { ACCOUNT_INITIAL_SYNC_QUEUE } from '@app/jobs/account-initial-sync.queue';
import { instanceName } from '@config/instance-name';
import { AppuserAccountType } from '@entity/Appuser';
import { BackgroundOperationStatus } from '@entity/BackgroundOperation';
import { PortfolioImportSessionStatus } from '@entity/PortfolioImportSession';
import { TenantType } from '@entity/Tenant';
import { TransactionImportSessionStatus } from '@entity/TransactionImportSession';
import { aiRequiresVerifiedEmail } from '@service/auth/email-verification-policy';
import { type ClaimedEmailRun, type EmailClaim, sendClaimedEmails } from '@service/email/claimed-email-run';
import { type RenderedEmailOutcome, sendRenderedEmail } from '@service/email/email';
import { EmailCategory } from '@service/email/email-preferences';
import { supportInbox } from '@service/email/email-transport';
import { type NotificationUnsubscribe, notificationUnsubscribe } from '@service/email/notification-unsubscribe';
import { noSetupStepSince } from '@service/email/setup-activity';
import { type AccountLanguage, accountLocale, copyLocale } from '@utils/account-language';
import { FRONTEND_URL } from '@utils/constants';

/** The email's `sent_email` key. `appuser.first_data_email_from` is what keeps it to one ever. */
export const FIRST_DATA_EMAIL_TYPE = 'first-data:v1';

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
/**
 * The email waits until nothing has arrived for this long, so a first sync that takes several runs
 * is counted whole, and until the person has done nothing the server records for as long.
 */
export const FIRST_DATA_QUIET_MS = HOUR_MS;
/** It goes at most this long after the first data arrived. After that it is news to nobody, and never goes. */
export const FIRST_DATA_UNTIL_MS = 4 * DAY_MS;
/** At most this many a run; any left over go in the next one. */
export const FIRST_DATA_BATCH_SIZE = 300;
/** A sync or import still marked in progress after this long has stopped without saying so, and holds nothing up. */
const IN_PROGRESS_MS = DAY_MS;
/** The web app's lists of all accounts', one portfolio's and all portfolios' transactions open on the last 60 days. */
const LIST_REACH_MS = 60 * DAY_MS;
/** Several accounts lead to their shared list only when it will still reach the newest weeks from now: the newest one's account page always does. */
const ACCOUNTS_LIST_MS = 30 * DAY_MS;
/**
 * The syncs and imports a person's data arrives through (`background_operation.operation_type`). The
 * last is `TRANSACTION_IMPORT_OPERATION`, spelled out: its module loads the whole import service.
 */
const ARRIVAL_OPERATIONS = [ACCOUNT_INITIAL_SYNC_QUEUE, ACCOUNT_AUTO_SYNC_REQUISITION_OPERATION_TYPE, 'transaction-import'];
/** The languages the template is written in; any other account language reads English. */
const COPY_LOCALES = ['en', 'pt', 'es', 'it'] as const;

export interface FirstDataArrival {
  /** Where the transactions are: bank or cash accounts, or investment portfolios. */
  arrivedIn: 'accounts' | 'portfolios';
  /** The date of the newest transaction. */
  newest: Date;
  /** The account or portfolio that holds the newest transaction. */
  newestPlaceKey: number;
  /** How many accounts or portfolios. */
  places: number;
  /** The date of the oldest transaction. */
  since: Date;
  transactions: number;
}

export interface FirstDataEmailDeps {
  em: EntityManager;
  /** Read for whether this server asks people to confirm their address; the worker's own by default. */
  env?: NodeJS.ProcessEnv;
  limit?: number;
  now: Date;
  send?: (input: FirstDataEmailInput) => Promise<RenderedEmailOutcome>;
  /** The pause between sends; tests pass 0. */
  spacingMs?: number;
}

export interface FirstDataEmailInput {
  appuserKey: number;
  arrival: FirstDataArrival;
  emailAddress: string;
  firstName?: string;
  language: AccountLanguage;
  now: Date;
}

export interface FirstDataRecipient {
  appuserKey: number;
  arrival: FirstDataArrival;
  emailAddress: string;
  firstName: null | string;
  /** `appuser.first_data_email_from`, put back when a send is to be tried again. */
  from: Date;
  language: AccountLanguage;
}

type RecipientRow = Omit<FirstDataRecipient, 'arrival' | 'from'> & Pick<FirstDataArrival, 'arrivedIn' | 'newestPlaceKey' | 'places' | 'transactions'> & Record<'from' | 'newest' | 'since', Date | string>;

/** SQL: a transaction `t` that a bank sync or a file brought. One typed by hand carries neither id nor import row. */
const BROUGHT_IN_SQL = `("t"."enable_banking_transaction_id" is not null or "t"."nordigen_internal_transaction_id" is not null
  or exists (select 1 from "transaction_import_row" "r" where "r"."imported_transaction_key" = "t"."transaction_key"))`;

/** SQL: the login behind the person `a` has confirmed its address. */
const CONFIRMED_ADDRESS_SQL = 'and exists (select 1 from "better_auth"."user" "u" where "u"."id" = "a"."external_user_id" and "u"."emailVerified" = true)';

/** SQL: household `alias` is a real one the person `a` belongs to now, so they see their accounts and portfolios in it. */
const inOwnHouseholdSql = (alias: string) => `exists (
  select 1 from "appuser_tenant" "m" join "tenant" "h" on "h"."tenant_key" = "m"."tenant_key"
   where "m"."appuser_key" = "a"."appuser_key" and "m"."tenant_key" = "${alias}"."tenant_key"
     and "m"."record_active" = true and "m"."deleted_at" is null
     and "h"."tenant_type" = ? and "h"."record_active" = true and "h"."deleted_at" is null)`;

/**
 * Closes the email for good for the people whose moment has passed: those with data of their own
 * from before `first_data_email_from` (before the email existed, or restored from a backup), and
 * those whose first sync or import is older than {@link FIRST_DATA_UNTIL_MS}, whatever kept the email
 * from going. Data typed by hand since does neither. Deleted data counts, so removing it and
 * bringing it in again is not a first time.
 */
export async function closePassedFirstDataEmails(em: EntityManager, now: Date): Promise<void> {
  const until = new Date(now.getTime() - FIRST_DATA_UNTIL_MS);
  await em.getConnection().execute(
    `update "appuser" "a" set "first_data_email_from" = null
      where "a"."first_data_email_from" is not null and (
        exists (
          select 1 from "account" "acc" join "transaction" "t" on "t"."account_key" = "acc"."account_key"
           where "acc"."account_owner_appuser_key" = "a"."appuser_key"
             and ("t"."created_at" < "a"."first_data_email_from" or ("t"."created_at" <= ? and ${BROUGHT_IN_SQL})))
        or exists (
          select 1 from "portfolio" "pf" join "financial_transaction" "f" on "f"."portfolio_key" = "pf"."portfolio_key"
           where "pf"."portfolio_owner_appuser_key" = "a"."appuser_key"
             and ("f"."created_at" < "a"."first_data_email_from" or ("f"."created_at" <= ? and exists (
               select 1 from "portfolio_import_row" "r" where "r"."imported_financial_transaction_key" = "f"."transaction_key")))))`,
    [until, until],
  );
}

/**
 * The people due the first-data email at `now`: active, not the demo account, not opted out of tips
 * to get started (nor of every optional email), never sent it, and whose first bank sync or import
 * brought transactions in the last days ({@link closePassedFirstDataEmails} runs first and leaves
 * only those). On a server that asks people to confirm their address (`aiRequiresVerifiedEmail`),
 * only to a confirmed one: a name, counts and dates should not reach somebody else's mailbox. Someone
 * who confirms before {@link FIRST_DATA_UNTIL_MS} is up still gets it.
 *
 * What counts as their own data is the activation measure's rule (`docs/analytics/activation-reporting.md`):
 * booked transactions on accounts they own, and transactions in portfolios they own, in a regular
 * household. Narrowed to what this email is about and may say:
 *
 * - it arrived through a bank link that has synced successfully, or a file they imported themselves.
 *   Nothing typed by hand, and no file another member imported into their account;
 * - they can see it now: the household is one they belong to, and no hidden or deleted row counts.
 *   Their own accounts and portfolios are always visible to them, and no one else's are read, so
 *   another member's private account never adds to the counts.
 *
 * Each waits while a sync or import of theirs is in progress, until {@link FIRST_DATA_QUIET_MS} after
 * the last row arrived, and while they are still using the app. The server keeps no record of
 * mere browsing, so that is what it does record, from the web and the mobile app alike: a setup
 * step ({@link noSetupStepSince}), a bank connection started, an import worked on, a transaction
 * edited, a sign-in or a session renewed, or the phone's push registration refreshed.
 *
 * The worker has no tenant context, so this reads every household; ownership and membership keep
 * each person's counts to their own.
 */
export async function findFirstDataRecipients(em: EntityManager, now: Date, limit = FIRST_DATA_BATCH_SIZE, env: NodeJS.ProcessEnv = process.env): Promise<FirstDataRecipient[]> {
  const quietSince = new Date(now.getTime() - FIRST_DATA_QUIET_MS);
  const noRecentSetupStep = noSetupStepSince({ appuserKey: '"a"."appuser_key"', tenantKey: '"mine"."tenant_key"' }, quietSince, now);
  const rows = await em.getConnection().execute<RecipientRow[]>(
    `select "a"."appuser_key" as "appuserKey", "a"."email_address" as "emailAddress", "a"."first_name" as "firstName", "a"."language",
            "a"."first_data_email_from" as "from",
            "arrival"."arrived_in" as "arrivedIn", "arrival"."transactions", "arrival"."places", "arrival"."since", "arrival"."newest", "arrival"."newest_key" as "newestPlaceKey"
       from "appuser" "a"
       left join "email_notification_preference" "p" on "p"."appuser_key" = "a"."appuser_key" and "p"."deleted_at" is null
       cross join lateral (
         select count(*)::int as "transactions", count(distinct "acc"."account_key")::int as "places", max("t"."created_at") as "arrived_at",
                min(coalesce("t"."transaction_date", "t"."created_at")) as "since", max(coalesce("t"."transaction_date", "t"."created_at")) as "newest",
                (array_agg("acc"."account_key" order by coalesce("t"."transaction_date", "t"."created_at") desc, "t"."transaction_key" desc))[1] as "newest_key"
           from "account" "acc"
           join "transaction" "t" on "t"."account_key" = "acc"."account_key" and "t"."tenant_key" = "acc"."tenant_key"
           join "transaction_status" "st" on "st"."transaction_status_key" = "t"."transaction_status_key" and "st"."name" = 'BOOKED'
           left join "transaction_import_row" "r" on "r"."imported_transaction_key" = "t"."transaction_key"
           left join "transaction_import_session" "s" on "s"."transaction_import_session_key" = "r"."transaction_import_session_key"
          where "acc"."account_owner_appuser_key" = "a"."appuser_key" and "acc"."deleted_at" is null
            and "t"."deleted_at" is null and "t"."hidden" = false and "t"."created_at" <= ?
            and ${inOwnHouseholdSql('acc')}
            and case when "r"."transaction_import_row_key" is not null
                  then "s"."appuser_key" = "a"."appuser_key" and "s"."status" in (?, ?)
                  else "acc"."bank_connection_key" is not null and "acc"."transactions_refreshed_at" is not null
                    and ("t"."enable_banking_transaction_id" is not null or "t"."nordigen_internal_transaction_id" is not null)
                end) "cash"
       cross join lateral (
         select count(*)::int as "transactions", count(distinct "pf"."portfolio_key")::int as "places", max("f"."created_at") as "arrived_at",
                min(coalesce("f"."transaction_date", "f"."created_at")) as "since", max(coalesce("f"."transaction_date", "f"."created_at")) as "newest",
                (array_agg("pf"."portfolio_key" order by coalesce("f"."transaction_date", "f"."created_at") desc, "f"."transaction_key" desc))[1] as "newest_key"
           from "portfolio" "pf"
           join "financial_transaction" "f" on "f"."portfolio_key" = "pf"."portfolio_key" and "f"."tenant_key" = "pf"."tenant_key"
          where "pf"."portfolio_owner_appuser_key" = "a"."appuser_key" and "pf"."deleted_at" is null
            and "f"."deleted_at" is null and "f"."created_at" <= ?
            and ${inOwnHouseholdSql('pf')}
            and exists (
              select 1 from "portfolio_import_row" "r"
                join "portfolio_import_session" "s" on "s"."portfolio_import_session_key" = "r"."portfolio_import_session_key"
               where "r"."imported_financial_transaction_key" = "f"."transaction_key"
                 and "s"."appuser_key" = "a"."appuser_key" and "s"."status" in (?, ?))) "trades"
       -- The account transactions when there are any, else the portfolio ones.
       cross join lateral (
         select * from (select 'accounts' as "arrived_in", "cash".* union all select 'portfolios', "trades".*) "kinds"
          where "kinds"."transactions" > 0 order by "kinds"."arrived_in" limit 1) "arrival"
      where "a"."first_data_email_from" is not null
        and "a"."deleted_at" is null and "a"."record_active" = true and "a"."account_type" <> ?
        and "a"."marketing_opt_out" is null
        ${aiRequiresVerifiedEmail(env) ? CONFIRMED_ADDRESS_SQL : ''}
        and coalesce("p"."growth_emails_enabled", true)
        and greatest("cash"."arrived_at", "trades"."arrived_at") <= ?
        and not exists (
          select 1 from "background_operation" "o"
           where "o"."appuser_key" = "a"."appuser_key" and "o"."operation_type" in (${ARRIVAL_OPERATIONS.map(() => '?').join(', ')})
             and "o"."status" in (?, ?) and "o"."updated_at" > ?)
        and not exists (
          select 1 from "appuser_tenant" "mine"
           where "mine"."appuser_key" = "a"."appuser_key" and "mine"."record_active" = true and "mine"."deleted_at" is null
             and not (${noRecentSetupStep.sql}
               and not exists (
                 select 1 from "transaction_audit_log" "l"
                  where "l"."tenant_key" = "mine"."tenant_key" and "l"."actor_appuser_key" = "a"."appuser_key" and "l"."created_at" > ? and "l"."created_at" <= ?)))
        and not exists (
          select 1 from "bank_connection" "c" where "c"."appuser_key" = "a"."appuser_key" and "c"."created_at" > ? and "c"."created_at" <= ?)
        and not exists (
          select 1 from "transaction_import_session" "i" where "i"."appuser_key" = "a"."appuser_key" and "i"."updated_at" > ? and "i"."updated_at" <= ?)
        and not exists (
          select 1 from "portfolio_import_session" "i" where "i"."appuser_key" = "a"."appuser_key" and "i"."updated_at" > ? and "i"."updated_at" <= ?)
        and not exists (
          select 1 from "push_device" "d" where "d"."appuser_key" = "a"."appuser_key" and "d"."last_seen_at" > ? and "d"."last_seen_at" <= ?)
        and not exists (
          select 1 from "better_auth"."session" "b" where "b"."userId" = "a"."external_user_id" and "b"."updatedAt" > ? and "b"."updatedAt" <= ?)
      order by "a"."appuser_key"
      limit ?`,
    [
      now, TenantType.REGULAR, TransactionImportSessionStatus.SUCCEEDED, TransactionImportSessionStatus.PARTIAL,
      now, TenantType.REGULAR, PortfolioImportSessionStatus.SUCCEEDED, PortfolioImportSessionStatus.PARTIAL,
      AppuserAccountType.DEMO, quietSince,
      ...ARRIVAL_OPERATIONS, BackgroundOperationStatus.QUEUED, BackgroundOperationStatus.RUNNING, new Date(now.getTime() - IN_PROGRESS_MS),
      ...noRecentSetupStep.params, quietSince, now,
      quietSince, now, quietSince, now, quietSince, now, quietSince, now, quietSince, now, limit,
    ],
  );
  return rows.map((row) => ({
    appuserKey: row.appuserKey,
    arrival: {
      arrivedIn: row.arrivedIn, newest: new Date(row.newest), newestPlaceKey: row.newestPlaceKey,
      places: row.places, since: new Date(row.since), transactions: row.transactions,
    },
    emailAddress: row.emailAddress,
    firstName: row.firstName,
    from: new Date(row.from),
    language: row.language,
  }));
}

/**
 * The web page the button opens, and what it shows. One account's own page lists its latest
 * transactions whatever their age, so accounts always have one. Portfolio transactions are listed only
 * on pages that open on the last 60 days ({@link LIST_REACH_MS}): when the newest is older, the button
 * opens the portfolio that holds it, and says so.
 */
export function firstDataPage({ arrivedIn, newest, newestPlaceKey, places }: FirstDataArrival, now: Date): { path: string; shows: 'portfolio' | 'transactions' } {
  const age = now.getTime() - newest.getTime();
  if (arrivedIn === 'accounts') {
    return { path: places > 1 && age < ACCOUNTS_LIST_MS ? 'accounts/transactions' : `accounts/${newestPlaceKey}`, shows: 'transactions' };
  }
  if (age >= LIST_REACH_MS) return { path: `portfolio/${newestPlaceKey}`, shows: 'portfolio' };
  return { path: places > 1 ? 'portfolio/transactions' : `portfolio/${newestPlaceKey}/transactions`, shows: 'transactions' };
}

/**
 * Renders and sends one first-data email, with a single button to the new transactions in the web
 * app ({@link firstDataPage}). A notification (tips to get started): it carries that category's unsubscribe, in the footer
 * and as the one-click `List-Unsubscribe`. With a support inbox it invites a reply and replies go there.
 */
export async function sendFirstDataEmail(
  input: FirstDataEmailInput,
  unsubscribeFor: (appuserKey: number, category: EmailCategory, language: AccountLanguage) => NotificationUnsubscribe = notificationUnsubscribe,
): Promise<RenderedEmailOutcome> {
  const { arrival } = input;
  const home = `${FRONTEND_URL.replace(/\/$/u, '')}/${accountLocale(input.language)}`;
  const unsubscribe = unsubscribeFor(input.appuserKey, EmailCategory.GROWTH, input.language);
  const inbox = supportInbox();
  const page = firstDataPage(arrival, input.now);
  const rendered = await renderFirstDataEmail({
    arrivedIn: arrival.arrivedIn,
    brandName: instanceName(),
    ctaShows: page.shows,
    ctaUrl: `${home}/${page.path}`,
    ...(input.firstName ? { firstName: input.firstName } : {}),
    language: copyLocale(input.language, COPY_LOCALES),
    places: arrival.places,
    replyEnabled: Boolean(inbox),
    settingsUrl: `${home}/settings?tab=notifications`,
    since: arrival.since,
    transactions: arrival.transactions,
    unsubscribeUrl: unsubscribe.url,
  });
  return sendRenderedEmail({
    headers: unsubscribe.headers,
    html: rendered.html,
    // One per person: a send the provider accepted but answered with an error is not repeated.
    idempotencyKey: `${FIRST_DATA_EMAIL_TYPE}:${input.appuserKey}`,
    ...(inbox ? { replyTo: { email: inbox } } : {}),
    subject: rendered.subject,
    text: rendered.text,
    to: { email: input.emailAddress, ...(input.firstName ? { name: input.firstName } : {}) },
  });
}

/**
 * Takes the person's one first-data email: clears `first_data_email_from` and writes the
 * `sent_email` row in one statement, so two runs at once never both get it. Null when it was already
 * taken. Giving it back undoes both.
 */
async function claimFirstDataEmail(em: EntityManager, { appuserKey, from }: Pick<FirstDataRecipient, 'appuserKey' | 'from'>): Promise<EmailClaim | null> {
  const connection = em.getConnection();
  const claimed = await connection.execute<{ sentEmailKey: number }>(
    `with "taken" as (
       update "appuser" set "first_data_email_from" = null where "appuser_key" = ? and "first_data_email_from" is not null returning "appuser_key")
     insert into "sent_email" ("appuser_appuser_key", "email_type", "sent_at", "status", "attempt_count", "created_at", "updated_at")
     select "appuser_key", ?, now(), 'sending', 1, now(), now() from "taken"
     on conflict ("appuser_appuser_key", "email_type") do nothing returning "sent_email_key" as "sentEmailKey"`,
    [appuserKey, FIRST_DATA_EMAIL_TYPE],
    'get',
  ) as undefined | { sentEmailKey: number };
  if (!claimed) return null;
  return {
    release: () => connection.execute(
      `with "returned" as (delete from "sent_email" where "sent_email_key" = ? returning "appuser_appuser_key")
       update "appuser" set "first_data_email_from" = ? from "returned" where "appuser"."appuser_key" = "returned"."appuser_appuser_key"`,
      [claimed.sentEmailKey, from],
    ),
    sentEmailKey: claimed.sentEmailKey,
  };
}

/** One run: closes the email for those whose moment passed, then sends it to everyone due, once each. */
export async function sendFirstDataEmails(deps: FirstDataEmailDeps): Promise<ClaimedEmailRun> {
  const { em, now } = deps;
  const send = deps.send ?? sendFirstDataEmail;
  await closePassedFirstDataEmails(em, now);
  return sendClaimedEmails({
    claim: (recipient) => claimFirstDataEmail(em, recipient),
    em,
    label: 'First data email',
    recipients: await findFirstDataRecipients(em, now, deps.limit, deps.env),
    send: (recipient) => send({
      appuserKey: recipient.appuserKey,
      arrival: recipient.arrival,
      emailAddress: recipient.emailAddress,
      ...(recipient.firstName?.trim() ? { firstName: recipient.firstName.trim() } : {}),
      language: recipient.language,
      now,
    }),
    spacingMs: deps.spacingMs,
  });
}
