import type { EntityManager } from '@mikro-orm/postgresql';
import { renderLastActivationNudgeEmail } from '@wondermoney/react-email';

import { instanceName } from '@config/instance-name';
import { AppuserAccountType } from '@entity/Appuser';
import { visibleAccountToPersonSql } from '@service/account/account-visibility-sql';
import { recordCommsEmailSent } from '@service/analytics/service-events.service';
import { ACTIVATION_NUDGE_EMAIL_TYPE } from '@service/email/activation-nudge.service';
import { type ClaimedEmailRun, type EmailClaim, sendClaimedEmails } from '@service/email/claimed-email-run';
import { confirmedAddressSql } from '@service/email/confirmed-address';
import { type RenderedEmailOutcome, sendRenderedEmail } from '@service/email/email';
import { EmailCategory } from '@service/email/email-preferences';
import { supportInbox } from '@service/email/email-transport';
import { type NotificationUnsubscribe, notificationUnsubscribe } from '@service/email/notification-unsubscribe';
import { withinOptionalEmailWeeklyCap } from '@service/email/recent-optional-email';
import { noArrivalInProgress, noSetupStepSince } from '@service/email/setup-activity';
import { type AccountLanguage, accountLocale, copyLocale } from '@utils/account-language';
import { FRONTEND_URL } from '@utils/constants';

/** The last reminder's `sent_email` key: one row per person, so it goes once. */
export const LAST_ACTIVATION_NUDGE_EMAIL_TYPE = 'activation-nudge-last:v1';

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
/** It goes once the account is this old... */
export const LAST_ACTIVATION_NUDGE_AFTER_MS = 3 * DAY_MS;
/** ...and the first reminder went at least this long ago... */
export const LAST_ACTIVATION_NUDGE_GAP_MS = 2 * DAY_MS;
/**
 * ...and at most this long ago. The days of margin let a later run catch up after an outage, and
 * people who signed up long before this email existed never get it. It is also what keeps the email
 * to one ever: the retention purge deletes `sent_email` rows 30 days after the send, so both rows
 * outlast this window, and once the first reminder's row is gone nothing is due. Keep it well under
 * `PERSONAL_DATA_RETENTION_DAYS`.
 */
export const LAST_ACTIVATION_NUDGE_UNTIL_MS = 5 * DAY_MS;
/** ...and this long after the person's last setup step or work on an import. */
export const LAST_ACTIVATION_NUDGE_QUIET_MS = HOUR_MS;
/** At most this many a run; any left over go in the next one. */
export const LAST_ACTIVATION_NUDGE_BATCH_SIZE = 300;

export interface LastActivationNudgeDeps {
  em: EntityManager;
  /** Read for whether this server asks people to confirm their address; the worker's own by default. */
  env?: NodeJS.ProcessEnv;
  importAvailable: boolean;
  limit?: number;
  now: Date;
  send?: (input: LastActivationNudgeEmailInput) => Promise<RenderedEmailOutcome>;
  /** The pause between sends; tests pass 0. */
  spacingMs?: number;
}

export interface LastActivationNudgeEmailInput {
  appuserKey: number;
  emailAddress: string;
  firstName?: string;
  /** Whether the server can import files (file storage is configured); without it the import is left out. */
  importAvailable: boolean;
  language: AccountLanguage;
  start: LastActivationNudgeStart;
}

export interface LastActivationNudgeRecipient {
  analyticsObjectedAt: Date | null;
  appuserKey: number;
  emailAddress: string;
  externalUserId: string;
  firstName: null | string;
  language: AccountLanguage;
  /** Their own open account to put transactions into, one added by hand before a bank-linked one. */
  ownAccountKey: null | number;
  /** Whether they see any account: the web home offers the ways to add a first one only to someone who sees none. */
  seesAccounts: boolean;
}

/**
 * Where the email's links open, by what the person has in the web app:
 *
 * - `own_account`: the page of an open account of theirs, which imports a statement or adds a transaction;
 * - `first_account`: home, which offers the ways to add a first account;
 * - `another_account`: the accounts page's add dialog, for someone who sees only accounts they do
 *   not own (or closed ones), all of them empty, where home offers none of those ways. No link
 *   starts an import there, so the email offers none.
 */
export type LastActivationNudgeStart = { accountKey: number; kind: 'own_account' } | { kind: 'another_account' } | { kind: 'first_account' };

/**
 * SQL: nothing has arrived for the person `a`, nor is about to at `now`.
 *
 * - No data of their own, which is the activation measure's (`docs/analytics/activation-reporting.md`):
 *   transactions on accounts they own or in portfolios they own. Any row counts here, a pending or
 *   deleted one too: someone who removed their data knows the way in.
 * - No transaction or trade they can see in their household, whoever it belongs to: they may have
 *   imported it into another member's account, and what they see is not empty either way. By the
 *   visibility rule (`account-access.ts`; every member sees every portfolio), so data on a private
 *   account that is not shared with them changes nothing, and the email cannot give it away.
 * - No sync or import of theirs queued or running.
 */
function nothingArrived(now: Date): { params: unknown[]; sql: string } {
  const nothingInProgress = noArrivalInProgress(now);
  return {
    params: nothingInProgress.params,
    sql: `not exists (
          select 1 from "account" "acc" join "transaction" "t" on "t"."account_key" = "acc"."account_key"
           where "acc"."account_owner_appuser_key" = "a"."appuser_key")
        and not exists (
          select 1 from "portfolio" "pf" join "financial_transaction" "f" on "f"."portfolio_key" = "pf"."portfolio_key"
           where "pf"."portfolio_owner_appuser_key" = "a"."appuser_key")
        and not exists (
          select 1 from "appuser_tenant" "m"
            join "account" "acc" on "acc"."tenant_key" = "m"."tenant_key" and "acc"."deleted_at" is null
            join "transaction" "t" on "t"."account_key" = "acc"."account_key" and "t"."deleted_at" is null
           where "m"."appuser_key" = "a"."appuser_key" and "m"."record_active" = true and "m"."deleted_at" is null
             and ${visibleAccountToPersonSql('acc', 'm')})
        and not exists (
          select 1 from "appuser_tenant" "m"
            join "portfolio" "pf" on "pf"."tenant_key" = "m"."tenant_key" and "pf"."deleted_at" is null
            join "financial_transaction" "f" on "f"."portfolio_key" = "pf"."portfolio_key" and "f"."deleted_at" is null
           where "m"."appuser_key" = "a"."appuser_key" and "m"."record_active" = true and "m"."deleted_at" is null)
        and ${nothingInProgress.sql}`,
  };
}

/**
 * The people due the last reminder at `now`: created at least three days earlier, sent the first
 * reminder between two and five days earlier (the provider took it: a send that was refused, or whose
 * answer never came, does not count), active and not deleted, not the demo account, not opted out of
 * tips to get started (nor of every optional email), with a confirmed address where the server asks
 * for one, a member who can add an account (not a household viewer), with no setup step or import
 * worked on in the last hour, never sent it before, and with no data ({@link nothingArrived}).
 *
 * First reminders that said they were the only one have a key of their own, and lead to none.
 *
 * The worker has no tenant context, so this reads every household; ownership and membership keep
 * the account a link opens, and what decides the links, to what the person sees in their own.
 */
export async function findLastActivationNudgeRecipients(em: EntityManager, now: Date, limit = LAST_ACTIVATION_NUDGE_BATCH_SIZE, env: NodeJS.ProcessEnv = process.env): Promise<LastActivationNudgeRecipient[]> {
  const ago = (ms: number) => new Date(now.getTime() - ms);
  const noData = nothingArrived(now);
  const quietSince = ago(LAST_ACTIVATION_NUDGE_QUIET_MS);
  const noRecentSetupStep = noSetupStepSince({ appuserKey: '"a"."appuser_key"', tenantKey: '"home"."tenant_key"' }, quietSince, now);
  const withinCap = withinOptionalEmailWeeklyCap(now);
  return em.getConnection().execute<LastActivationNudgeRecipient[]>(
    `select "a"."appuser_key" as "appuserKey", "a"."email_address" as "emailAddress", "a"."external_user_id" as "externalUserId",
            "a"."first_name" as "firstName", "a"."language", "a"."analytics_objected_at" as "analyticsObjectedAt",
            "own"."account_key" as "ownAccountKey",
            exists (
              select 1 from "account" "v"
               where "v"."tenant_key" = "home"."tenant_key" and "v"."deleted_at" is null
                 and ${visibleAccountToPersonSql('v', 'a')}) as "seesAccounts"
       from "appuser" "a"
       join "sent_email" "first" on "first"."appuser_appuser_key" = "a"."appuser_key" and "first"."email_type" = ? and "first"."status" = 'sent'
        and "first"."sent_at" <= ? and "first"."sent_at" > ?
       left join "email_notification_preference" "p" on "p"."appuser_key" = "a"."appuser_key" and "p"."deleted_at" is null
       cross join lateral (
         select min("m"."tenant_key") as "tenant_key" from "appuser_tenant" "m"
          where "m"."appuser_key" = "a"."appuser_key" and "m"."record_active" = true and "m"."deleted_at" is null and "m"."role" <> 'viewer') "home"
       left join lateral (
         select "o"."account_key" from "account" "o"
          where "o"."tenant_key" = "home"."tenant_key" and "o"."account_owner_appuser_key" = "a"."appuser_key" and "o"."deleted_at" is null and "o"."closed" = false
          order by "o"."bank_connection_key" is not null, "o"."created_at", "o"."account_key"
          limit 1) "own" on true
      where "a"."created_at" <= ?
        and "a"."deleted_at" is null and "a"."record_active" = true and "a"."account_type" <> ?
        and "a"."marketing_opt_out" is null
        and "a"."last_activation_email_at" is null
        ${confirmedAddressSql(env)}
        and coalesce("p"."growth_emails_enabled", true)
        and "home"."tenant_key" is not null
        and ${noRecentSetupStep.sql}
        and ${withinCap.sql}
        and not exists (
          select 1 from "transaction_import_session" "i" where "i"."appuser_key" = "a"."appuser_key" and "i"."updated_at" > ? and "i"."updated_at" <= ?)
        and not exists (
          select 1 from "portfolio_import_session" "i" where "i"."appuser_key" = "a"."appuser_key" and "i"."updated_at" > ? and "i"."updated_at" <= ?)
        and ${noData.sql}
        and not exists (
          select 1 from "sent_email" "s" where "s"."appuser_appuser_key" = "a"."appuser_key" and "s"."email_type" = ?)
      order by "first"."sent_at", "a"."appuser_key"
      limit ?`,
    [
      ACTIVATION_NUDGE_EMAIL_TYPE, ago(LAST_ACTIVATION_NUDGE_GAP_MS), ago(LAST_ACTIVATION_NUDGE_UNTIL_MS),
      ago(LAST_ACTIVATION_NUDGE_AFTER_MS), AppuserAccountType.DEMO,
      ...noRecentSetupStep.params, ...withinCap.params, quietSince, now, quietSince, now, ...noData.params, LAST_ACTIVATION_NUDGE_EMAIL_TYPE, limit,
    ],
  );
}

/** The links of the email for where the person starts; `home` is the web app's home in their locale. */
function startLinks(start: LastActivationNudgeStart, home: string, importAvailable: boolean) {
  switch (start.kind) {
    case 'another_account': {
      const add = `${home}/accounts?add=true`;
      return { connectUrl: add, ctaUrl: add, manualUrl: add };
    }
    case 'first_account': {
      const importUrl = `${home}?start=import`;
      return { connectUrl: `${home}?start=connect`, ctaUrl: importAvailable ? importUrl : home, ...(importAvailable ? { importUrl } : {}), manualUrl: `${home}?start=manual` };
    }
    case 'own_account': {
      const account = `${home}/accounts/${start.accountKey}`;
      const importUrl = `${account}?start=import`;
      return { addUrl: `${account}?start=add`, ctaUrl: importAvailable ? importUrl : account, ...(importAvailable ? { importUrl } : {}) };
    }
  }
}

/**
 * Renders and sends one last reminder. It leads with importing a statement where the server takes
 * files and a link can start that, each link opening where that starts for this person ({@link LastActivationNudgeStart}). A
 * notification (tips to get started): it carries that category's unsubscribe, in the footer and as
 * the one-click `List-Unsubscribe`. With a support inbox it asks what stopped them, and replies go there.
 */
export async function sendLastActivationNudgeEmail(
  input: LastActivationNudgeEmailInput,
  unsubscribeFor: (appuserKey: number, category: EmailCategory, language: AccountLanguage) => NotificationUnsubscribe = notificationUnsubscribe,
): Promise<RenderedEmailOutcome> {
  const home = `${FRONTEND_URL.replace(/\/$/u, '')}/${accountLocale(input.language)}`;
  const unsubscribe = unsubscribeFor(input.appuserKey, EmailCategory.GROWTH, input.language);
  const inbox = supportInbox();
  const rendered = await renderLastActivationNudgeEmail({
    ...startLinks(input.start, home, input.importAvailable),
    brandName: instanceName(),
    ...(input.firstName ? { firstName: input.firstName } : {}),
    language: copyLocale(input.language),
    replyEnabled: Boolean(inbox),
    settingsUrl: `${home}/settings?tab=notifications`,
    unsubscribeUrl: unsubscribe.url,
  });
  return sendRenderedEmail({
    headers: unsubscribe.headers,
    html: rendered.html,
    // One per person: a send the provider accepted but answered with an error is not repeated.
    idempotencyKey: `${LAST_ACTIVATION_NUDGE_EMAIL_TYPE}:${input.appuserKey}`,
    ...(inbox ? { replyTo: { email: inbox } } : {}),
    subject: rendered.subject,
    text: rendered.text,
    to: { email: input.emailAddress, ...(input.firstName ? { name: input.firstName } : {}) },
  });
}

/**
 * Claims the person's one last activation reminder: stamps `appuser.last_activation_email_at` and
 * writes the `sent_email` row in one statement, checking again that nothing has arrived, that no
 * last-email promise is already recorded, and that the weekly optional-email cap has room. Giving
 * the claim back on a transient failure clears `last_activation_email_at` and deletes the row so a
 * later run can try again.
 */
async function claimLastActivationNudge(em: EntityManager, appuserKey: number, now: Date): Promise<EmailClaim | null> {
  const connection = em.getConnection();
  const noData = nothingArrived(now);
  const withinCap = withinOptionalEmailWeeklyCap(now);
  const claimed = await connection.execute<{ sentEmailKey: number }>(
    `with "taken" as (
       update "appuser" "a" set "last_activation_email_at" = ?
        where "a"."appuser_key" = ? and "a"."last_activation_email_at" is null
          and "a"."deleted_at" is null and "a"."record_active" = true
          and not exists (
            select 1 from "sent_email" "s" where "s"."appuser_appuser_key" = "a"."appuser_key" and "s"."email_type" = ?)
          and ${noData.sql}
          and ${withinCap.sql}
        returning "a"."appuser_key")
     insert into "sent_email" ("appuser_appuser_key", "email_type", "sent_at", "status", "attempt_count", "created_at", "updated_at")
     select "appuser_key", ?, now(), 'sending', 1, now(), now() from "taken"
     on conflict ("appuser_appuser_key", "email_type") do nothing returning "sent_email_key" as "sentEmailKey"`,
    [now, appuserKey, LAST_ACTIVATION_NUDGE_EMAIL_TYPE, ...noData.params, ...withinCap.params, LAST_ACTIVATION_NUDGE_EMAIL_TYPE],
    'get',
    em.getTransactionContext(),
  ) as undefined | { sentEmailKey: number };
  if (!claimed) return null;
  return {
    onRecipientRefusal: () => connection.execute(
      'update "appuser" set "last_activation_email_at" = null where "appuser_key" = ? and "last_activation_email_at" = ?',
      [appuserKey, now],
    ),
    release: () => connection.execute(
      `with "returned" as (delete from "sent_email" where "sent_email_key" = ? returning "appuser_appuser_key")
       update "appuser" set "last_activation_email_at" = null from "returned"
        where "appuser"."appuser_key" = "returned"."appuser_appuser_key" and "appuser"."last_activation_email_at" = ?`,
      [claimed.sentEmailKey, now],
    ),
    sentEmailKey: claimed.sentEmailKey,
  };
}

/**
 * One run of the last reminder: everyone due it gets it, once ({@link sendClaimedEmails} has what each
 * outcome does). A run can take minutes, so each claim checks again that nothing has arrived.
 */
export async function sendLastActivationNudges(deps: LastActivationNudgeDeps): Promise<ClaimedEmailRun> {
  const { em } = deps;
  const send = deps.send ?? sendLastActivationNudgeEmail;
  return sendClaimedEmails({
    claim: (recipient, tx) => claimLastActivationNudge(tx, recipient.appuserKey, deps.now),
    em,
    label: 'Last activation nudge',
    onAccepted: async (recipient) => {
      await recordCommsEmailSent(
        em,
        { accountType: AppuserAccountType.REGULAR, analyticsObjectedAt: recipient.analyticsObjectedAt, externalUserId: recipient.externalUserId },
        { campaign: 'activation_last_reminder', category: EmailCategory.GROWTH, locale: recipient.language },
        { env: deps.env },
      );
    },
    recipients: await findLastActivationNudgeRecipients(em, deps.now, deps.limit, deps.env),
    send: (recipient) => send({
      appuserKey: recipient.appuserKey,
      emailAddress: recipient.emailAddress,
      ...(recipient.firstName?.trim() ? { firstName: recipient.firstName.trim() } : {}),
      importAvailable: deps.importAvailable,
      language: recipient.language,
      start: recipient.ownAccountKey !== null
        ? { accountKey: recipient.ownAccountKey, kind: 'own_account' }
        : { kind: recipient.seesAccounts ? 'another_account' : 'first_account' },
    }),
    spacingMs: deps.spacingMs,
  });
}
