import type { EntityManager } from '@mikro-orm/postgresql';
import { renderBankKeyLapseRescueEmail } from '@wondermoney/react-email';

import { instanceName } from '@config/instance-name';
import { AppuserAccountType } from '@entity/Appuser';
import { HouseholdRole } from '@entity/AppuserTenant';
import { EnableBankingCredentialStatus } from '@entity/EnableBankingCredential';
import { TenantType } from '@entity/Tenant';
import { recordCommsEmailSent } from '@service/analytics/service-events.service';
import { type ClaimedEmailRun, type EmailClaim, sendClaimedEmails } from '@service/email/claimed-email-run';
import { type RenderedEmailOutcome, sendRenderedEmail } from '@service/email/email';
import { EmailCategory } from '@service/email/email-preferences';
import { supportInbox } from '@service/email/email-transport';
import { type NotificationUnsubscribe, notificationUnsubscribe } from '@service/email/notification-unsubscribe';
import { noOptionalEmailSince, withinOptionalEmailWeeklyCap } from '@service/email/recent-optional-email';
import { noArrivalInProgress } from '@service/email/setup-activity';
import { PENDING_ENABLE_BANKING_CREDENTIAL_TTL_MS } from '@service/enable-banking/enable-banking-credential.service';
import { type AccountLanguage, accountLocale, copyLocale } from '@utils/account-language';
import { FRONTEND_URL } from '@utils/constants';

import { BANK_KEY_LAPSE_RESCUE_COOLDOWN_MS, BANK_KEY_LAPSE_RESCUE_EMAIL_TYPE } from './bank-key-lapse-rescue-window';

const GAP_MS = 3 * 24 * 60 * 60 * 1000;

export interface BankKeyLapseRescueDeps {
  /** Only owners returned by the committed Day 7 purge. */
  appuserKeys: readonly number[];
  em: EntityManager;
  env?: NodeJS.ProcessEnv;
  importAvailable: boolean;
  now: Date;
  send?: (input: BankKeyLapseRescueEmailInput) => Promise<RenderedEmailOutcome>;
  /** The pause between sends; tests pass 0. */
  spacingMs?: number;
}

export interface BankKeyLapseRescueEmailInput {
  appuserKey: number;
  emailAddress: string;
  firstName?: string;
  /** Whether the server can import files (file storage is configured); without it the import option is left out. */
  importAvailable: boolean;
  language: AccountLanguage;
  now: Date;
}

interface BankKeyLapseRescueRecipient {
  analyticsObjectedAt: Date | null;
  appuserKey: number;
  emailAddress: string;
  externalUserId: string;
  firstName: null | string;
  language: AccountLanguage;
}

/** Reused when claiming so new data, a new key or a changed preference cancels a queued send. */
function eligibleForLapseRescue(now: Date) {
  const noRecentEmail = noOptionalEmailSince(new Date(now.getTime() - GAP_MS));
  const belowCap = withinOptionalEmailWeeklyCap(now);
  const nothingInProgress = noArrivalInProgress(now);
  const livePendingCutoff = new Date(now.getTime() - PENDING_ENABLE_BANKING_CREDENTIAL_TTL_MS);
  const cooldownCutoff = new Date(now.getTime() - BANK_KEY_LAPSE_RESCUE_COOLDOWN_MS);
  return {
    params: [
      AppuserAccountType.DEMO,
      TenantType.REGULAR,
      HouseholdRole.VIEWER,
      EnableBankingCredentialStatus.ACTIVE,
      EnableBankingCredentialStatus.PENDING,
      livePendingCutoff,
      ...nothingInProgress.params,
      ...noRecentEmail.params,
      ...belowCap.params,
      BANK_KEY_LAPSE_RESCUE_EMAIL_TYPE,
      cooldownCutoff,
    ],
    sql: `"a"."deleted_at" is null and "a"."record_active" = true and "a"."account_type" <> ?
        and "a"."marketing_opt_out" is null
        and not exists (
          select 1 from "email_notification_preference" "p"
           where "p"."appuser_key" = "a"."appuser_key" and "p"."deleted_at" is null and not "p"."growth_emails_enabled")
        and exists (
          select 1 from "appuser_tenant" "m"
            join "tenant" "h" on "h"."tenant_key" = "m"."tenant_key" and "h"."tenant_type" = ? and "h"."record_active" and "h"."deleted_at" is null
           where "m"."appuser_key" = "a"."appuser_key" and "m"."record_active" and "m"."deleted_at" is null and "m"."role" <> ?)
        and not exists (
          select 1 from "enable_banking_credential" "active_k"
           where "active_k"."appuser_key" = "a"."appuser_key" and "active_k"."status" = ? and "active_k"."deleted_at" is null)
        and not exists (
          select 1 from "enable_banking_credential" "live_k"
           where "live_k"."appuser_key" = "a"."appuser_key" and "live_k"."status" = ? and "live_k"."deleted_at" is null and "live_k"."created_at" > ?)
        and not exists (
          select 1 from "account" "acc" join "transaction" "t" on "t"."account_key" = "acc"."account_key"
           where "acc"."account_owner_appuser_key" = "a"."appuser_key")
        and not exists (
          select 1 from "portfolio" "pf" join "financial_transaction" "f" on "f"."portfolio_key" = "pf"."portfolio_key"
           where "pf"."portfolio_owner_appuser_key" = "a"."appuser_key")
        and not exists (
          select 1 from "appuser_tenant" "m"
            join "account" "acc" on "acc"."tenant_key" = "m"."tenant_key" and "acc"."deleted_at" is null
            join "transaction" "t" on "t"."account_key" = "acc"."account_key" and "t"."deleted_at" is null
           where "m"."appuser_key" = "a"."appuser_key" and "m"."record_active" = true and "m"."deleted_at" is null)
        and not exists (
          select 1 from "appuser_tenant" "m"
            join "portfolio" "pf" on "pf"."tenant_key" = "m"."tenant_key" and "pf"."deleted_at" is null
            join "financial_transaction" "f" on "f"."portfolio_key" = "pf"."portfolio_key" and "f"."deleted_at" is null
           where "m"."appuser_key" = "a"."appuser_key" and "m"."record_active" = true and "m"."deleted_at" is null)
        and ${nothingInProgress.sql}
        and ${noRecentEmail.sql}
        and ${belowCap.sql}
        and not exists (
          select 1 from "sent_email" "s"
           where "s"."appuser_appuser_key" = "a"."appuser_key" and "s"."email_type" = ?
             and not ("s"."status" = 'failed' and "s"."retryable" is true)
             and "s"."sent_at" > ?)`,
  };
}

/**
 * Renders and sends one bank key lapse rescue email. Leads with importing a statement when file
 * storage is on, with starting a fresh bank key as the
 * secondary option; otherwise leads directly with starting a fresh bank key. Notification mail
 * (`GROWTH` — tips to get started): carries that category's unsubscribe link and one-click
 * `List-Unsubscribe`.
 */
export async function sendBankKeyLapseRescueEmail(
  input: BankKeyLapseRescueEmailInput,
  unsubscribeFor: (appuserKey: number, category: EmailCategory, language: AccountLanguage) => NotificationUnsubscribe = notificationUnsubscribe,
): Promise<RenderedEmailOutcome> {
  const home = `${FRONTEND_URL.replace(/\/$/u, '')}/${accountLocale(input.language)}`;
  const unsubscribe = unsubscribeFor(input.appuserKey, EmailCategory.GROWTH, input.language);
  const inbox = supportInbox();
  const rendered = await renderBankKeyLapseRescueEmail({
    freshKeyUrl: `${home}?bankKeyStep=create_application`,
    ...(input.importAvailable ? { importUrl: `${home}?start=import` } : {}),
    brandName: instanceName(),
    ...(input.firstName ? { firstName: input.firstName } : {}),
    language: copyLocale(input.language),
    replyEnabled: Boolean(inbox),
    settingsUrl: `${home}/settings?tab=notifications`,
    unsubscribeUrl: unsubscribe.url,
  });
  const day = input.now.toISOString().slice(0, 10);
  return sendRenderedEmail({
    headers: unsubscribe.headers,
    html: rendered.html,
    idempotencyKey: `${BANK_KEY_LAPSE_RESCUE_EMAIL_TYPE}:${input.appuserKey}:${day}`,
    ...(inbox ? { replyTo: { email: inbox } } : {}),
    subject: rendered.subject,
    text: rendered.text,
    to: { email: input.emailAddress, ...(input.firstName ? { name: input.firstName } : {}) },
  });
}

/**
 * Atomically claims the person's rescue email for this 90-day window, re-verifying eligibility so
 * concurrent runs or arriving data cannot trigger a duplicate or stale send.
 */
async function claimBankKeyLapseRescue(tx: EntityManager, recipient: BankKeyLapseRescueRecipient, now: Date): Promise<EmailClaim | null> {
  const connection = tx.getConnection();
  const eligible = eligibleForLapseRescue(now);
  const cooldownCutoff = new Date(now.getTime() - BANK_KEY_LAPSE_RESCUE_COOLDOWN_MS);
  const claimed = await connection.execute<{ sentEmailKey: number }>(
    `insert into "sent_email" ("appuser_appuser_key", "email_type", "sent_at", "status", "attempt_count", "created_at", "updated_at")
     select "a"."appuser_key", ?, ?, 'sending', 1, ?, ?
       from "appuser" "a"
      where "a"."appuser_key" = ? and "a"."email_address" = ? and ${eligible.sql}
     on conflict ("appuser_appuser_key", "email_type") do update
       set "sent_at" = excluded."sent_at", "status" = 'sending', "attempt_count" = 1,
           "provider_outcome" = null, "provider_message_ids" = null, "terminal_reason" = null,
           "retryable" = null, "updated_at" = excluded."updated_at"
      where "sent_email"."sent_at" <= ? or ("sent_email"."status" = 'failed' and "sent_email"."retryable" is true)
     returning "sent_email_key" as "sentEmailKey"`,
    [
      BANK_KEY_LAPSE_RESCUE_EMAIL_TYPE, now, now, now,
      recipient.appuserKey, recipient.emailAddress,
      ...eligible.params,
      cooldownCutoff,
    ],
    'get',
    tx.getTransactionContext(),
  ) as undefined | { sentEmailKey: number };
  if (!claimed) return null;
  return {
    release: () => connection.execute('delete from "sent_email" where "sent_email_key" = ?', [claimed.sentEmailKey]),
    sentEmailKey: claimed.sentEmailKey,
  };
}

/**
 * One run of the bank key lapse rescue email: each eligible person whose pending Enable Banking
 * key just lapsed at Day 7 with zero transactions/trades gets one rescue email (max once per 90d).
 */
export async function sendBankKeyLapseRescueEmails(deps: BankKeyLapseRescueDeps): Promise<ClaimedEmailRun> {
  const { em, now } = deps;
  const send = deps.send ?? sendBankKeyLapseRescueEmail;
  const eligible = eligibleForLapseRescue(now);
  // The key has been erased. A LIMIT here would lose every owner beyond it permanently.
  // Confirmation is only for personalising the greeting. An unverified mailbox still gets the tip.
  const recipients = deps.appuserKeys.length === 0 ? [] : await em.getConnection().execute<BankKeyLapseRescueRecipient[]>(
    `select "a"."appuser_key" as "appuserKey", "a"."email_address" as "emailAddress", "a"."language",
            "a"."external_user_id" as "externalUserId", "a"."analytics_objected_at" as "analyticsObjectedAt",
            case when exists (
              select 1 from "better_auth"."user" "u"
               where "u"."id" = "a"."external_user_id" and "u"."email" = "a"."email_address" and "u"."emailVerified"
            ) then "a"."first_name" end as "firstName"
       from "appuser" "a"
      where "a"."appuser_key" in (${deps.appuserKeys.map(() => '?').join(', ')}) and ${eligible.sql}
      order by "a"."appuser_key"`,
    [...deps.appuserKeys, ...eligible.params],
  );

  return sendClaimedEmails({
    claim: (recipient, tx) => claimBankKeyLapseRescue(tx, recipient, now),
    em,
    label: 'Bank key lapse rescue',
    // The claim row can be renewed after 90 days. The provider and the outbox both deduplicate by day.
    onAccepted: (recipient) => recordCommsEmailSent(
      em,
      recipient,
      { campaign: 'bank_key_lapse_rescue', category: EmailCategory.GROWTH, locale: recipient.language },
      { deliveryKey: now.toISOString().slice(0, 10), env: deps.env },
    ),
    recipients,
    send: (recipient) => send({
      appuserKey: recipient.appuserKey,
      emailAddress: recipient.emailAddress,
      ...(recipient.firstName?.trim() ? { firstName: recipient.firstName.trim() } : {}),
      importAvailable: deps.importAvailable,
      language: recipient.language,
      now,
    }),
    spacingMs: deps.spacingMs,
  });
}
