import type { EntityManager } from '@mikro-orm/postgresql';
import { type ActivationNudgeEmailProps, renderActivationNudgeEmail, renderBankKeyWaitingNudgeEmail, renderFirstTransactionsNudgeEmail } from '@wondermoney/react-email';
import type { AnalyticsEmailCampaign } from '@wondermoney/shared';

import { instanceName } from '@config/instance-name';
import { AppuserAccountType } from '@entity/Appuser';
import { EnableBankingCredentialStatus } from '@entity/EnableBankingCredential';
import { recordCommsEmailSent, recordServiceEvent } from '@service/analytics/service-events.service';
import { type ClaimedEmailRun, claimSentEmail, sendClaimedEmails } from '@service/email/claimed-email-run';
import { confirmedAddressSql } from '@service/email/confirmed-address';
import { type RenderedEmailOutcome, sendRenderedEmail } from '@service/email/email';
import { EmailCategory } from '@service/email/email-preferences';
import { supportInbox } from '@service/email/email-transport';
import { type NotificationUnsubscribe, notificationUnsubscribe } from '@service/email/notification-unsubscribe';
import { withinOptionalEmailWeeklyCap } from '@service/email/recent-optional-email';
import { noSetupStepSince } from '@service/email/setup-activity';
import { PENDING_ENABLE_BANKING_CREDENTIAL_TTL_MS } from '@service/enable-banking/enable-banking-credential.service';
import { mayUseInstanceEnableBankingCredential } from '@service/enable-banking/instance-credential-policy';
import { type AccountLanguage, accountLocale, copyLocale } from '@utils/account-language';
import { FRONTEND_URL } from '@utils/constants';

/**
 * The first reminder's `sent_email` key: one row per account, so it goes once. The second and last
 * one (`last-activation-nudge.service.ts`) reads that row to know that this one went, and when.
 */
export const ACTIVATION_NUDGE_EMAIL_TYPE = 'activation-nudge:v2';
/**
 * The key of the first reminders that said they were the only one. Someone who got one gets no other
 * reminder, of either kind.
 */
const ONLY_ACTIVATION_NUDGE_EMAIL_TYPE = 'activation-nudge:v1';

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
/** An account is nudged once it is this old... */
export const ACTIVATION_NUDGE_AFTER_MS = HOUR_MS;
/**
 * ...and this long after the person last generated or activated a bank key, or an account was last
 * added to the household: connecting a bank often takes about an hour, and a reminder should not
 * land in the middle of it.
 */
export const ACTIVATION_NUDGE_QUIET_MS = HOUR_MS;
/**
 * ...and only until it is this old. The days of margin let a later run catch up after an outage of
 * the worker or the email provider. It is also what keeps the nudge to one per account ever: the
 * retention purge deletes the `sent_email` row 30 days after the send, long after the account has
 * left this window.
 */
export const ACTIVATION_NUDGE_UNTIL_MS = 4 * DAY_MS;
/** At most this many a run; a run's sign-ups are far fewer. Any left over go in the next run, inside the window. */
export const ACTIVATION_NUDGE_BATCH_SIZE = 300;
export interface ActivationNudgeDeps {
  em: EntityManager;
  env?: NodeJS.ProcessEnv;
  importAvailable: boolean;
  limit?: number;
  now: Date;
  send?: (input: ActivationNudgeEmailInput) => Promise<RenderedEmailOutcome>;
  /** Whether the server's shared Enable Banking key covers a household (the instance credential policy); tests pass their own. */
  mayUseSharedKey?: (em: EntityManager, tenantKey: number) => Promise<boolean>;
  /** The pause between sends; tests pass 0. */
  spacingMs?: number;
}

export interface ActivationNudgeEmailInput {
  appuserKey: number;
  emailAddress: string;
  firstName?: string;
  /** Whether the server can import files (file storage is configured); without it the import step is left out. */
  importAvailable: boolean;
  language: AccountLanguage;
  variant: ActivationNudgeVariant;
}

export interface ActivationNudgeRecipient {
  analyticsObjectedAt: Date | null;
  appuserKey: number;
  /**
   * When the person's Enable Banking key that waits for activation was generated: their own
   * pending key that has not lapsed, while they hold no active one. Null without one.
   */
  bankKeyCreatedAt: Date | null;
  emailAddress: string;
  /**
   * The account to add the first transactions to, when the household already has accounts (all
   * added by hand, none with a transaction): the oldest open one in `tenantKey` the person may
   * change. Null when the household has no account at all.
   */
  emptyAccountKey: null | number;
  externalUserId: string;
  firstName: null | string;
  language: AccountLanguage;
  /** The household they may add an account to (their active membership that is not a viewer's). */
  tenantKey: number;
}

export type ActivationNudgeRun = ClaimedEmailRun;

/**
 * What this nudge speaks of. Each account gets one of them, once, under the same
 * `sent_email` row, schedule and opt-outs; {@link activationNudgeVariant} picks it.
 *
 * - `first_account`: the three ways to add a first account.
 * - `bank_key_waiting`: the person generated an Enable Banking key and has not activated it; the
 *   email opens the web setup where they left off and says when the key lapses.
 * - `first_transactions`: the household has accounts, all added by hand and none with a
 *   transaction; the email opens `accountKey`'s page to add a transaction or import a statement.
 */
export type ActivationNudgeVariant =
  | { accountKey: number; kind: 'first_transactions' }
  | { keyExpiresAt: Date; kind: 'bank_key_waiting' }
  | { kind: 'first_account' };

/**
 * The nudge for a recipient: the waiting key when they hold one and need it, else the first
 * transactions when the household's accounts are all empty, else the first account. A household
 * the server's shared Enable Banking key covers links banks without a key of its own, so a personal
 * key waiting there is not what stands between it and a first account.
 */
export function activationNudgeVariant(recipient: Pick<ActivationNudgeRecipient, 'bankKeyCreatedAt' | 'emptyAccountKey'> & { sharedKeyCovers: boolean }): ActivationNudgeVariant {
  if (recipient.bankKeyCreatedAt && !recipient.sharedKeyCovers) {
    return { keyExpiresAt: new Date(new Date(recipient.bankKeyCreatedAt).getTime() + PENDING_ENABLE_BANKING_CREDENTIAL_TTL_MS), kind: 'bank_key_waiting' };
  }
  if (recipient.emptyAccountKey !== null) return { accountKey: recipient.emptyAccountKey, kind: 'first_transactions' };
  return { kind: 'first_account' };
}

/**
 * The accounts due their activation nudge at `now`: created between an hour and four days
 * earlier, with no setup step in the last hour ({@link ACTIVATION_NUDGE_QUIET_MS}), active and
 * not deleted, with a confirmed address where the server asks for one, not the demo account, not opted out of tips to get started (nor of every optional email), never nudged before, and a member who can add
 * an account (not a household viewer) of a household that has not started yet: one with no
 * account, or whose accounts were all added by hand and hold no transaction.
 *
 * Every account of the household counts, another member's private ones included: one linked to a
 * bank (before its first sync too), holding a transaction (a hidden one too) or holding an
 * investment portfolio (a portfolio linked to it) means it has started, and nobody in it is
 * nudged. Only whether such an account exists is read, never what it holds. With accounts, the
 * person is nudged only when they may change an open one (`emptyAccountKey`: the oldest that is
 * not closed and that they own, that is shared with the household, or that is shared with them to
 * change), since the email opens that account to add its first transactions.
 *
 * Each comes with their own Enable Banking key that waits for activation, if any
 * (`bankKeyCreatedAt`), never a partner's, and the household they may add an account to.
 *
 * The worker has no tenant context, so this reads every household; each person's own memberships
 * decide whether they are nudged, never another household's accounts.
 */
export async function findActivationNudgeRecipients(em: EntityManager, now: Date, limit = ACTIVATION_NUDGE_BATCH_SIZE, env: NodeJS.ProcessEnv = process.env): Promise<ActivationNudgeRecipient[]> {
  const noRecentSetupStep = noSetupStepSince({ appuserKey: '"a"."appuser_key"', tenantKey: '"home"."tenant_key"' }, new Date(now.getTime() - ACTIVATION_NUDGE_QUIET_MS), now);
  const withinCap = withinOptionalEmailWeeklyCap(now);
  return em.getConnection().execute<ActivationNudgeRecipient[]>(
    `select "a"."appuser_key" as "appuserKey", "a"."email_address" as "emailAddress", "a"."external_user_id" as "externalUserId",
            "a"."first_name" as "firstName", "a"."language", "a"."analytics_objected_at" as "analyticsObjectedAt",
            (select max("k"."created_at") from "enable_banking_credential" "k"
              where "k"."appuser_key" = "a"."appuser_key" and "k"."status" = ? and "k"."deleted_at" is null and "k"."created_at" > ?
                and not exists (
                  select 1 from "enable_banking_credential" "x"
                   where "x"."appuser_key" = "a"."appuser_key" and "x"."status" = ? and "x"."deleted_at" is null)) as "bankKeyCreatedAt",
            "home"."tenant_key" as "tenantKey", "target"."account_key" as "emptyAccountKey"
       from "appuser" "a"
       left join "email_notification_preference" "p" on "p"."appuser_key" = "a"."appuser_key" and "p"."deleted_at" is null
       cross join lateral (
         select min("m"."tenant_key") as "tenant_key" from "appuser_tenant" "m"
          where "m"."appuser_key" = "a"."appuser_key" and "m"."record_active" = true and "m"."deleted_at" is null and "m"."role" <> 'viewer') "home"
       left join lateral (
         select "w"."account_key" from "account" "w"
          where "w"."tenant_key" = "home"."tenant_key" and "w"."deleted_at" is null and "w"."closed" = false
            and ("w"."is_private" = false or "w"."account_owner_appuser_key" = "a"."appuser_key" or exists (
              select 1 from "account_share" "ws"
               where "ws"."account_key" = "w"."account_key" and "ws"."appuser_key" = "a"."appuser_key" and "ws"."access" = 'write' and "ws"."deleted_at" is null))
          order by "w"."created_at", "w"."account_key"
          limit 1) "target" on true
      where "a"."created_at" <= ? and "a"."created_at" > ?
        and "a"."deleted_at" is null and "a"."record_active" = true
        and "a"."account_type" <> ?
        and "a"."marketing_opt_out" is null
        and "a"."last_activation_email_at" is null
        and coalesce("p"."growth_emails_enabled", true)
        ${confirmedAddressSql(env)}
        and "home"."tenant_key" is not null
        and ${noRecentSetupStep.sql}
        and ${withinCap.sql}
        and not exists (
          select 1 from "appuser_tenant" "m"
            join "account" "acc" on "acc"."tenant_key" = "m"."tenant_key" and "acc"."deleted_at" is null
           where "m"."appuser_key" = "a"."appuser_key" and "m"."record_active" = true and "m"."deleted_at" is null
             and ("acc"."account_id" is not null or "acc"."nordigen_requisition_key" is not null
               or "acc"."enable_banking_connection_key" is not null or "acc"."bank_connection_key" is not null
               or exists (select 1 from "transaction" "t" where "t"."account_key" = "acc"."account_key" and "t"."deleted_at" is null)
               or exists (select 1 from "portfolio" "pf" where "pf"."linked_account_key" = "acc"."account_key" and "pf"."deleted_at" is null)))
        and ("target"."account_key" is not null or not exists (
          select 1 from "appuser_tenant" "m"
            join "account" "acc" on "acc"."tenant_key" = "m"."tenant_key" and "acc"."deleted_at" is null
           where "m"."appuser_key" = "a"."appuser_key" and "m"."record_active" = true and "m"."deleted_at" is null))
        and not exists (
          select 1 from "sent_email" "s" where "s"."appuser_appuser_key" = "a"."appuser_key" and "s"."email_type" in (?, ?))
      order by "a"."created_at", "a"."appuser_key"
      limit ?`,
    [
      EnableBankingCredentialStatus.PENDING, new Date(now.getTime() - PENDING_ENABLE_BANKING_CREDENTIAL_TTL_MS), EnableBankingCredentialStatus.ACTIVE,
      new Date(now.getTime() - ACTIVATION_NUDGE_AFTER_MS), new Date(now.getTime() - ACTIVATION_NUDGE_UNTIL_MS), AppuserAccountType.DEMO,
      ...noRecentSetupStep.params, ...withinCap.params, ACTIVATION_NUDGE_EMAIL_TYPE, ONLY_ACTIVATION_NUDGE_EMAIL_TYPE, limit,
    ],
  );
}

/**
 * Renders and sends one activation nudge, in the variant chosen for the account. The first-account
 * email's three steps and its button open the web app's home in the account's locale, where
 * `?start=` opens that way of adding the first account; the waiting-key email's button opens the
 * home with `?bankKeyStep=resume`, which opens the Enable Banking setup where they left off; the
 * first-transactions email opens the empty account's page, where `?start=add` or `?start=import`
 * opens that way of adding its transactions (the import only when the server imports files). A
 * notification (tips to get started): it carries that category's unsubscribe, in the footer and
 * as the one-click `List-Unsubscribe`. With a support inbox the email invites a reply and replies
 * go there.
 */
export async function sendActivationNudgeEmail(
  input: ActivationNudgeEmailInput,
  unsubscribeFor: (appuserKey: number, category: EmailCategory, language: AccountLanguage) => NotificationUnsubscribe = notificationUnsubscribe,
): Promise<RenderedEmailOutcome> {
  const home = `${FRONTEND_URL.replace(/\/$/u, '')}/${accountLocale(input.language)}`;
  const unsubscribe = unsubscribeFor(input.appuserKey, EmailCategory.GROWTH, input.language);
  const inbox = supportInbox();
  const shared = {
    brandName: instanceName(),
    ...(input.firstName ? { firstName: input.firstName } : {}),
    language: copyLocale(input.language),
    replyEnabled: Boolean(inbox),
    settingsUrl: `${home}/settings?tab=notifications`,
    unsubscribeUrl: unsubscribe.url,
  };
  const rendered = await renderVariant(input, home, shared);
  return sendRenderedEmail({
    headers: unsubscribe.headers,
    html: rendered.html,
    // One per account: a send the provider accepted but answered with an error is not repeated.
    idempotencyKey: `${ACTIVATION_NUDGE_EMAIL_TYPE}:${input.appuserKey}`,
    ...(inbox ? { replyTo: { email: inbox } } : {}),
    subject: rendered.subject,
    text: rendered.text,
    to: { email: input.emailAddress, ...(input.firstName ? { name: input.firstName } : {}) },
  });
}

/** What every variant of the email carries alike. */
interface SharedNudgeProps {
  brandName: string;
  firstName?: string;
  language: ActivationNudgeEmailProps['language'];
  replyEnabled: boolean;
  settingsUrl: string;
  unsubscribeUrl: string;
}

/** Renders the email of the variant chosen for the account; `home` is the web app's home in its locale. */
function renderVariant(input: ActivationNudgeEmailInput, home: string, shared: SharedNudgeProps) {
  const { variant } = input;
  switch (variant.kind) {
    case 'bank_key_waiting':
      return renderBankKeyWaitingNudgeEmail({ ...shared, ctaUrl: `${home}?bankKeyStep=resume`, keyExpiresAt: variant.keyExpiresAt });
    case 'first_account':
      return renderActivationNudgeEmail({
        ...shared,
        connectUrl: `${home}?start=connect`,
        ctaUrl: home,
        ...(input.importAvailable ? { importUrl: `${home}?start=import` } : {}),
        manualUrl: `${home}?start=manual`,
      });
    case 'first_transactions': {
      const account = `${home}/accounts/${variant.accountKey}`;
      return renderFirstTransactionsNudgeEmail({
        ...shared,
        addUrl: `${account}?start=add`,
        ctaUrl: account,
        ...(input.importAvailable ? { importUrl: `${account}?start=import` } : {}),
      });
    }
  }
}

/**
 * One run of the activation nudge: every account due one gets it, once. Each send first claims the
 * account's `sent_email` row, so two runs at once never send twice, and the row records the outcome
 * afterwards. An accepted send records the `activation_email_sent` service event, once per account,
 * with the variant it was.
 *
 * What each outcome does to the claim, and when a run stops early, is {@link sendClaimedEmails}'s.
 */
export async function sendActivationNudges(deps: ActivationNudgeDeps): Promise<ActivationNudgeRun> {
  const { em } = deps;
  const send = deps.send ?? sendActivationNudgeEmail;
  const mayUseSharedKey = deps.mayUseSharedKey ?? mayUseInstanceEnableBankingCredential;
  const recipients = await findActivationNudgeRecipients(em, deps.now, deps.limit, deps.env);
  const variants = new Map<number, ActivationNudgeVariant>();

  const withinCap = withinOptionalEmailWeeklyCap(deps.now);
  return sendClaimedEmails({
    claim: (recipient, tx) => claimSentEmail(tx, recipient.appuserKey, ACTIVATION_NUDGE_EMAIL_TYPE, {
      params: withinCap.params,
      sql: `"a"."last_activation_email_at" is null and ${withinCap.sql}`,
    }),
    em,
    label: 'Activation nudge',
    onAccepted: async (recipient) => {
      const variant = variants.get(recipient.appuserKey)?.kind ?? 'first_account';
      const subject = { accountType: AppuserAccountType.REGULAR, analyticsObjectedAt: recipient.analyticsObjectedAt, externalUserId: recipient.externalUserId };
      await recordServiceEvent(em, subject, 'activation_email_sent', { locale: recipient.language, variant }, {
        env: deps.env,
        eventId: `activation_email_sent.v1:${recipient.externalUserId}`,
      });
      const campaign: AnalyticsEmailCampaign = variant === 'bank_key_waiting'
        ? 'activation_bank_key_waiting'
        : variant === 'first_transactions'
          ? 'activation_first_transactions'
          : 'activation_first_account';
      await recordCommsEmailSent(em, subject, { campaign, category: EmailCategory.GROWTH, locale: recipient.language }, {
        env: deps.env,
      });
    },
    recipients,
    send: async (recipient) => {
      // Asked only of someone with a waiting key: the policy reads across households.
      const sharedKeyCovers = recipient.bankKeyCreatedAt ? await mayUseSharedKey(em, recipient.tenantKey) : false;
      const variant = activationNudgeVariant({ ...recipient, sharedKeyCovers });
      variants.set(recipient.appuserKey, variant);
      return send({
        appuserKey: recipient.appuserKey,
        emailAddress: recipient.emailAddress,
        ...(recipient.firstName?.trim() ? { firstName: recipient.firstName.trim() } : {}),
        importAvailable: deps.importAvailable,
        language: recipient.language,
        variant,
      });
    },
    spacingMs: deps.spacingMs,
  });
}
