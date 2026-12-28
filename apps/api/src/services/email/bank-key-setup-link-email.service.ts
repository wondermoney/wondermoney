import type { EntityManager } from '@mikro-orm/postgresql';
import { renderBankKeySetupLinkEmail } from '@wondermoney/react-email';

import { instanceName } from '@config/instance-name';
import { type Appuser, AppuserAccountType } from '@entity/Appuser';
import { type RenderedEmailOutcome, sendRenderedEmail } from '@service/email/email';
import { isEmailConfigured, supportInbox } from '@service/email/email-transport';
import { BANK_KEY_SETUP_LINK_EMAIL_TYPE } from '@service/email/setup-activity';
import { enableBankingApplicationSetup } from '@service/enable-banking/enable-banking-application-setup';
import { type AccountLanguage, accountLocale, copyLocale } from '@utils/account-language';
import { FRONTEND_URL } from '@utils/constants';
import logger from '@utils/logger';

/**
 * The bank key setup's steps a link can open, as the web app's `?bankKeyStep=` and the mobile app
 * name them. The setup's last step, choosing the bank, comes once the key is active: no link to it.
 */
export const BANK_KEY_SETUP_LINK_STEPS = ['sign_in', 'create_application', 'activate', 'application_id'] as const;
export type BankKeySetupLinkStep = (typeof BANK_KEY_SETUP_LINK_STEPS)[number];

/** The languages the template is written in; any other account language reads English. */
const COPY_LOCALES = ['en', 'pt', 'es', 'it'] as const;

export interface BankKeySetupLinkEmailInput {
  emailAddress: string;
  firstName?: string;
  language: AccountLanguage;
  step: BankKeySetupLinkStep;
}

/**
 * `refused`: the provider did not take it, so nobody got it. `failed`: no answer to say so, and it may
 * have gone. `skipped`: the demo account, which is sent nothing.
 */
export type BankKeySetupLinkResult = 'failed' | 'refused' | 'sent' | 'skipped';

/** Whether an address can go in an email: an absolute http(s) URL. */
function isWebAddress(url: string): boolean {
  return URL.canParse(url) && /^https?:$/u.test(new URL(url).protocol);
}

/**
 * Whether this server can email the link (`features.bankKeySetupEmail` on `GET /v1/instance`): it has
 * a real email provider (the log is not an inbox), a web address to link to, and people connect
 * banks with Enable Banking here.
 */
export function canEmailBankKeySetupLink(env: NodeJS.ProcessEnv = process.env, webAddress: string = FRONTEND_URL): boolean {
  return isEmailConfigured(env) && isWebAddress(webAddress) && enableBankingApplicationSetup() !== null;
}

/**
 * Emails the person a link to the bank key setup on the web, at the step they are on, because they
 * asked for it. It goes to the account's own address, whatever the request says, and carries no
 * token: the person signs in on the other device. Account mail: sent whatever the notification
 * settings say, with no unsubscribe and no campaign on its link. The demo account gets none.
 *
 * The `sent_email` row is written before the send, and each request moves it to `now`: it is what
 * makes the activation reminders wait after someone asks (`noSetupStepSince`), sent or not. Two
 * requests can overlap: `sent` is always written, and anything else only by the last request, and
 * only while neither has been sent, so a slow answer never hides an email that went.
 */
export async function sendBankKeySetupLink(
  em: EntityManager,
  appuser: Pick<Appuser, 'accountType' | 'appuserKey' | 'emailAddress' | 'firstName' | 'language'>,
  step: BankKeySetupLinkStep,
  { now = new Date(), send = sendBankKeySetupLinkEmail }: { now?: Date; send?: (input: BankKeySetupLinkEmailInput) => Promise<RenderedEmailOutcome> } = {},
): Promise<BankKeySetupLinkResult> {
  if (appuser.accountType === AppuserAccountType.DEMO) return 'skipped';
  const connection = em.getConnection();
  const { attemptCount, sentEmailKey } = await connection.execute<{ attemptCount: number; sentEmailKey: number }>(
    `insert into "sent_email" ("appuser_appuser_key", "email_type", "sent_at", "status", "retryable", "attempt_count", "created_at", "updated_at")
     values (?, ?, ?, 'sending', false, 1, now(), now())
     on conflict ("appuser_appuser_key", "email_type") do update
       set "sent_at" = excluded."sent_at", "status" = 'sending', "attempt_count" = "sent_email"."attempt_count" + 1,
           "provider_outcome" = null, "provider_message_ids" = null, "terminal_reason" = null, "updated_at" = now()
     returning "sent_email_key" as "sentEmailKey", "attempt_count" as "attemptCount"`,
    [appuser.appuserKey, BANK_KEY_SETUP_LINK_EMAIL_TYPE, now],
    'get',
  );
  const record = (status: 'failed' | 'sent' | 'unknown', providerOutcome: 'accepted' | 'rejected' | 'unknown' | null, messageIds: null | string[], terminalReason: null | string) =>
    connection.execute(
      `update "sent_email" set "status" = ?, "provider_outcome" = ?, "provider_message_ids" = ?::jsonb, "terminal_reason" = ?, "updated_at" = now()
        where "sent_email_key" = ? and (? or ("attempt_count" = ? and "status" <> 'sent'))`,
      [status, providerOutcome, messageIds ? JSON.stringify(messageIds) : null, terminalReason, sentEmailKey, status === 'sent', attemptCount],
    );

  let outcome: RenderedEmailOutcome;
  try {
    outcome = await send({
      emailAddress: appuser.emailAddress,
      ...(appuser.firstName?.trim() ? { firstName: appuser.firstName.trim() } : {}),
      language: appuser.language,
      step,
    });
  } catch (error) { // no-excuse-ok: catch -- the person is told it did not go out, and tries again
    logger.error({ appuserKey: appuser.appuserKey, error }, 'Bank key setup link failed to send');
    await record('failed', null, null, 'send_error');
    return 'failed';
  }

  switch (outcome.type) {
    case 'accepted':
      await record('sent', 'accepted', outcome.providerMessageIds, null);
      return 'sent';
    // Intercepted outside production: it reached nobody, so the person is not told it did.
    case 'intercepted':
      await record('failed', null, null, 'intercepted');
      return 'refused';
    case 'rejected':
      logger.warn({ appuserKey: appuser.appuserKey, errorCode: outcome.errorCode }, 'Bank key setup link refused by the email provider');
      await record('failed', 'rejected', null, outcome.errorCode ?? 'provider_rejected');
      return 'refused';
    case 'unknown':
      await record('unknown', 'unknown', null, 'provider_outcome_unknown');
      return 'failed';
  }
}

/** Renders the link's email in the account's language and sends it. Account mail: no unsubscribe. */
export async function sendBankKeySetupLinkEmail(input: BankKeySetupLinkEmailInput): Promise<RenderedEmailOutcome> {
  const home = `${FRONTEND_URL.replace(/\/$/u, '')}/${accountLocale(input.language)}`;
  const inbox = supportInbox();
  const rendered = await renderBankKeySetupLinkEmail({
    brandName: instanceName(),
    ...(input.firstName ? { firstName: input.firstName } : {}),
    language: copyLocale(input.language, COPY_LOCALES),
    settingsUrl: `${home}/settings`,
    // Answered by the web home's `BankKeyWaitingCard`, which opens the setup at the step.
    setupUrl: `${home}?bankKeyStep=${input.step}`,
  });
  return sendRenderedEmail({
    headers: {},
    html: rendered.html,
    ...(inbox ? { replyTo: { email: inbox } } : {}),
    subject: rendered.subject,
    text: rendered.text,
    to: { email: input.emailAddress, ...(input.firstName ? { name: input.firstName } : {}) },
  });
}
