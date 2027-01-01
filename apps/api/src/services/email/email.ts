import { randomUUID } from 'node:crypto';

import {
  type InternalAlertEmailProps,
  renderAccountDeletedEmail,
  renderAccountSharedEmail,
  renderApiTokenExpiryEmail,
  renderBankRecoveryEmail,
  renderDataExportReadyEmail,
  renderEmailVerificationEmail,
  renderInternalAlertEmail,
  renderPasswordResetEmail,
  renderWelcomeEmail,
} from '@wondermoney/react-email';
import { type CreateEmailOptions, type CreateEmailRequestOptions, type CreateEmailResponse, type CreateEmailResponseSuccess, Resend } from 'resend';

import { SHOULD_INTERCEPT_EMAILS } from '@config/env';
import { instanceName } from '@config/instance-name';
import { loadDotenv } from '@config/load-dotenv';
import { SupportedLanguages } from '@entity/Appuser';
import { formatAddress } from '@service/email/email-address';
import { type EmailOutcome, emailSender, resolveEmailDriver, sendWithTransport, supportInbox } from '@service/email/email-transport';
import type { NotificationUnsubscribe } from '@service/email/notification-unsubscribe';
import { type AccountLanguage, accountLocale, copyLocale } from '@utils/account-language';
import { FRONTEND_URL } from '@utils/constants';
import logger from '@utils/logger';

loadDotenv();

/**
 * An email goes out in the account's language (`copyLocale`), and its links open the web app in it
 * too, or in English while the web app lacks it (`accountLocale`). Every email's subject and copy
 * live in its template; this file passes facts (names, dates, links) and sends what it renders.
 */
const appBase = () => FRONTEND_URL.replace(/\/$/u, '');
const notificationSettingsUrl = (language: LANGUAGE) => `${appBase()}/${accountLocale(language)}/settings?tab=notifications`;

const getResend = () => {
  const { RESEND_API_KEY } = process.env;
  if (!RESEND_API_KEY) {
    throw new Error('Resend API key required in .env file');
  }
  return new Resend(RESEND_API_KEY);
};


/**
 * Default wall-clock budget for one Resend send. Applies to `sendRenderedEmail`.
 */
const DEFAULT_SEND_TIMEOUT_MS = 20_000;

export interface RenderedEmailInput {
  attachments?: { content: string; contentType: string; filename: string }[];
  /**
   * Provider-side dedup key. Worth passing on any send that a job may retry: it turns a
   * double-send window into a provider-side no-op even if the local claim is lost.
   */
  idempotencyKey?: string;
  /** Overrides {@link DEFAULT_SEND_TIMEOUT_MS}. */
  timeoutMs?: number;
  /**
   * Overrides the default sender (`EMAIL_FROM`). Only for mail that is
   * genuinely from a person rather than from the product — founder outreach
   * asks for a reply and would read as marketing if it arrived from
   * `hello@`. Must be an address on an already-verified Resend domain.
   */
  from?: { email: string; name?: string };
  headers: Record<string, string>;
  html: string;
  preheader?: string;
  replyTo?: { email: string; name?: string };
  subject: string;
  text: string;
  to: { email: string; name?: string };
}

export type RenderedEmailOutcome = EmailOutcome;

type LANGUAGE = AccountLanguage;
const LANGUAGES: readonly string[] = Object.values(SupportedLanguages);

export function isEmailInterceptionEnabled() {
  return SHOULD_INTERCEPT_EMAILS;
}

export async function sendRenderedEmail(input: RenderedEmailInput): Promise<RenderedEmailOutcome> {
  validateRenderedInput(input);
  if (isEmailInterceptionEnabled()) return { type: 'intercepted' };
  const sender = emailSender();
  const from = input.from ? formatAddress(input.from.email, input.from.name) : formatAddress(sender.email, sender.name);
  if (resolveEmailDriver() !== 'resend') {
    return sendWithTransport({
      ...(input.attachments?.length ? { attachments: input.attachments } : {}),
      from,
      ...(Object.keys(input.headers).length ? { headers: input.headers } : {}),
      html: input.html,
      ...(input.replyTo ? { replyTo: formatAddress(input.replyTo.email, input.replyTo.name) } : {}),
      subject: input.subject,
      text: input.text,
      to: formatAddress(input.to.email, input.to.name),
    }, { signal: AbortSignal.timeout(input.timeoutMs ?? DEFAULT_SEND_TIMEOUT_MS) });
  }
  // Resend's SDK sets no transport timeout, so this call could hang forever. Every queue
  // that sends email runs at `batchSize: 1`, so one hung send freezes that queue outright.
  // The signal is forwarded to the SDK (rather than raced against it) so aborting actually
  // tears the socket down — a deadline that leaves the request in flight produces the
  // worst possible outcome: recorded as timed out, delivered anyway. The SDK passes the
  // options straight to `fetch`; on abort it returns `statusCode: null`, which
  // `classifyRenderedOutcome` maps to `unknown` ("we cannot know whether this was delivered"),
  // and the delivery state machines treat that as terminal rather than retrying it.
  const abort = AbortSignal.timeout(input.timeoutMs ?? DEFAULT_SEND_TIMEOUT_MS);
  const result = await getResend().emails.send({
    ...(input.attachments?.length ? { attachments: input.attachments.map((a) => ({ content: a.content, contentType: a.contentType, filename: a.filename })) } : {}),
    from,
    ...(Object.keys(input.headers).length ? { headers: input.headers } : {}),
    html: input.html,
    ...(input.replyTo ? { replyTo: formatAddress(input.replyTo.email, input.replyTo.name) } : {}),
    subject: input.subject,
    text: input.text,
    to: formatAddress(input.to.email, input.to.name),
  }, { ...(input.idempotencyKey ? { idempotencyKey: input.idempotencyKey } : {}), signal: abort } satisfies CreateEmailRequestOptions);
  return classifyRenderedOutcome(result);
}

/**
 * Maps a Resend send result to the provider-neutral outcome the delivery pipeline persists.
 * Resend never throws for send/network failures — a network failure returns `statusCode: null`,
 * which we treat as `unknown` (we cannot know whether the message was accepted).
 */
function classifyRenderedOutcome(result: CreateEmailResponse): RenderedEmailOutcome {
  const error = result.error;
  const data: CreateEmailResponseSuccess | null = result.data;
  if (error) {
    const status = error.statusCode;
    if (status == null) return { type: 'unknown' };
    if (status === 429 || status >= 500) return { errorCode: error.name, retryable: true, type: 'rejected' };
    if (status >= 400) return { errorCode: error.name, ...(isRecipientRejection(error) ? { recipient: true } : {}), retryable: false, type: 'rejected' };
    return { type: 'unknown' };
  }
  return data?.id ? { providerMessageIds: [data.id], type: 'accepted' } : { type: 'unknown' };
}

/**
 * Resend refuses a bad recipient with a 422 `validation_error` whose message names the `to`
 * field. Resend has no code of its own for it, so the message is read; should its wording change,
 * the rejection reads as a setup failure and is retried, the safe side. The message is typed but
 * not guaranteed: an error body without one is not a recipient rejection.
 */
function isRecipientRejection(error: { message?: string; name: string; statusCode: null | number }): boolean {
  return error.statusCode === 422 && error.name === 'validation_error' && typeof error.message === 'string' && error.message.includes('`to`');
}

function validateRenderedInput(input: RenderedEmailInput) {
  for (const [field, value] of Object.entries({ html: input.html, subject: input.subject, text: input.text, to: input.to.email })) {
    if (!value.trim()) throw new Error(`Rendered email ${field} is required`);
  }
}

/* The bank recovery nudge: its input, its delivery outcomes and the provider seam tests inject. */
export interface BankRecoveryEmailInput {
  /** Display name of the bank the interrupted attempt was with, if known. */
  bankName?: string;
  incidentId: string;
  language: LANGUAGE;
  recipient: string;
  recoveryUrl: string;
  signal?: AbortSignal;
  templateVersion: string;
  /**
   * The unsubscribe for account recovery emails only (`notificationUnsubscribe` with
   * `EmailCategory.ACCOUNT_RECOVERY`): the footer shows its link and the headers carry its one-click POST.
   */
  unsubscribe: NotificationUnsubscribe;
}

export type BankRecoveryEmailOutcome =
  | {
    code: 'local_provider_setup_failed' | 'provider_rate_limited';
    status: 'pre_acceptance_retryable';
  }
  | {
    code:
      | 'intercepted'
      | 'invalid_identifier'
      | 'invalid_language'
      | 'invalid_recipient'
      | 'invalid_recovery_url'
      | `provider_rejected_${400 | 401 | 403 | 422}`;
    status: 'pre_acceptance_permanent';
  }
  | {
    code:
      | 'provider_5xx'
      | 'provider_malformed_response'
      | 'provider_network_error'
      | 'provider_timeout'
      | 'provider_unknown';
    status: 'ambiguous';
  }
  | { messageId: string };

export interface BankRecoveryEmailProviderSeam {
  /** Injects the Resend send call for test isolation; defaults to the real Resend client. */
  send?: (payload: CreateEmailOptions, options?: CreateEmailRequestOptions) => Promise<CreateEmailResponse>;
}

export type FeedbackType = 'bug' | 'feature_request' | 'other';

interface AccountDeletedData {
  appuserKey: number;
  deletedAt: Date;
  userEmail: string;
}

interface FeedbackEmailData {
  email: string;
  message: string;
  name?: string;
  page?: string;
  type: FeedbackType;
}

interface SignupData {
  userEmail: string;
}

interface SupportEmailData {
  email: string;
  message: string;
  name: string;
}

/**
 * Renders a team notice with the English-only `internal-alert` template and sends it to
 * `SUPPORT_EMAIL` through `sendRenderedEmail`. Without an inbox there is nobody to send it to, so
 * its facts are logged (a person's message excepted).
 */
async function sendInternalAlert(
  props: InternalAlertEmailProps,
  options: { replyTo?: { email: string; name?: string } } = {},
): Promise<RenderedEmailOutcome> {
  const rendered = await renderInternalAlertEmail({ ...props, brandName: instanceName() });
  const inbox = supportInbox();
  if (!inbox) {
    const { message: _message, ...facts } = { message: undefined, ...props };
    logger.info({ alert: { facts, subject: rendered.subject } }, 'Internal alert not emailed: SUPPORT_EMAIL is not set');
    return { type: 'intercepted' };
  }
  return sendRenderedEmail({ headers: {}, html: rendered.html, ...(options.replyTo ? { replyTo: options.replyTo } : {}), subject: rendered.subject, text: rendered.text, to: { email: inbox } });
}

const SAFE_IDENTIFIER = /^[A-Za-z0-9][\w.-]{0,127}$/u;
/** Resend message ids are standard UUIDs. */
const SAFE_MESSAGE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;

export function sendAccountDeletedEmail(data: AccountDeletedData) {
  return sendInternalAlert({ appuserKey: data.appuserKey, deletedAt: data.deletedAt, kind: 'account_deleted', userEmail: data.userEmail });
}

/** What the confirmation of an account deletion needs: the facts captured inside the deletion, before it anonymised them. */
export interface AccountDeletedConfirmationInput {
  appuserKey: number;
  /** When the deletion was saved; with the account's key, it names this deletion for the provider's idempotency key. */
  deletedAt: Date;
  emailAddress: string;
  firstName?: string;
  language: LANGUAGE;
}

/**
 * Confirms to the person that their account was deleted, at the address it had. Account mail: no
 * unsubscribe, and the support inbox as reply-to when there is one. The idempotency key is the
 * deletion's own, so Resend sends a repeated call once.
 */
export async function sendAccountDeletedConfirmationEmail(input: AccountDeletedConfirmationInput): Promise<RenderedEmailOutcome> {
  const inbox = supportInbox();
  const rendered = await renderAccountDeletedEmail({
    brandName: instanceName(),
    ...(input.firstName ? { firstName: input.firstName } : {}),
    language: copyLocale(input.language),
    replyEnabled: Boolean(inbox),
  });
  return sendRenderedEmail({
    headers: {},
    html: rendered.html,
    idempotencyKey: `account-deleted/${input.appuserKey}/${input.deletedAt.toISOString()}`,
    ...(inbox ? { replyTo: { email: inbox } } : {}),
    subject: rendered.subject,
    text: rendered.text,
    to: { email: input.emailAddress, ...(input.firstName ? { name: input.firstName } : {}) },
  });
}

const displayName = (to: { email: string; name?: null | string }) => to.name?.trim() || to.email.split('@')[0] || undefined;
const recipient = (to: { email: string; name?: null | string }) => ({ email: to.email, ...(to.name ? { name: to.name } : {}) });

/** Seven-day warning that a personal API token is about to expire. Account mail: no unsubscribe. */
export async function sendApiTokenExpiryEmail(
  to: { email: string; name?: string },
  data: { expiresAt: Date; idempotencyKey?: string; language: LANGUAGE; tokenName: string },
) {
  const firstName = displayName(to);
  const rendered = await renderApiTokenExpiryEmail({
    brandName: instanceName(),
    expiresAt: data.expiresAt,
    ...(firstName ? { firstName } : {}),
    language: copyLocale(data.language),
    settingsUrl: `${appBase()}/${accountLocale(data.language)}/settings?tab=api-tokens`,
    tokenName: data.tokenName,
  });
  return sendRenderedEmail({
    headers: {},
    html: rendered.html,
    ...(data.idempotencyKey ? { idempotencyKey: data.idempotencyKey } : {}),
    subject: rendered.subject,
    text: rendered.text,
    to,
  });
}

/**
 * Sends an email the person just asked for. It goes once, and they are not told whether it went, so
 * the log is where the operator learns that it did not. The log leaves out their address.
 */
async function sendRequestedEmail(label: string, input: RenderedEmailInput): Promise<RenderedEmailOutcome> {
  const outcome = await sendRenderedEmail(input);
  if (outcome.type === 'rejected') logger.warn({ errorCode: outcome.errorCode }, `${label} refused by the email provider`);
  else if (outcome.type === 'unknown') logger.warn(`${label}: the email provider did not say whether it was sent`);
  return outcome;
}

/**
 * Password-reset email for better-auth's `sendResetPassword` callback, in the account's language.
 * `resetUrl` is better-auth's link, carrying the single-use token.
 */
export async function sendPasswordResetEmail(to: { email: string; name?: null | string }, resetUrl: string, language: LANGUAGE) {
  const firstName = displayName(to);
  const rendered = await renderPasswordResetEmail({
    brandName: instanceName(),
    ...(firstName ? { firstName } : {}),
    language: copyLocale(language),
    resetUrl,
  });
  return sendRequestedEmail('Password reset email', { headers: {}, html: rendered.html, subject: rendered.subject, text: rendered.text, to: recipient(to) });
}

/**
 * Email-verification email for better-auth's `sendVerificationEmail` callback, in the account's
 * language. `verificationUrl` is better-auth's link, carrying the token.
 */
export async function sendEmailVerificationEmail(to: { email: string; name?: null | string }, verificationUrl: string, language: LANGUAGE) {
  const firstName = displayName(to);
  const rendered = await renderEmailVerificationEmail({
    brandName: instanceName(),
    ...(firstName ? { firstName } : {}),
    language: copyLocale(language),
    verificationUrl,
  });
  return sendRequestedEmail('Email verification email', { headers: {}, html: rendered.html, subject: rendered.subject, text: rendered.text, to: recipient(to) });
}

/**
 * Sends the bank recovery nudge. The recipient is only placed in the provider
 * payload; this path does not log or persist it.
 */
export async function sendBankRecoveryEmail(
  input: BankRecoveryEmailInput,
  seam: BankRecoveryEmailProviderSeam = {},
): Promise<BankRecoveryEmailOutcome> {
  if (input.signal?.aborted) return { code: 'provider_timeout', status: 'ambiguous' };
  if (!LANGUAGES.includes(input.language)) {
    return { code: 'invalid_language', status: 'pre_acceptance_permanent' };
  }
  if (!isValidRecoveryUrl(input.recoveryUrl)) {
    return { code: 'invalid_recovery_url', status: 'pre_acceptance_permanent' };
  }
  if (!SAFE_IDENTIFIER.test(input.incidentId) || !SAFE_IDENTIFIER.test(input.templateVersion)) {
    return { code: 'invalid_identifier', status: 'pre_acceptance_permanent' };
  }
  if (!isValidRecipient(input.recipient)) {
    return { code: 'invalid_recipient', status: 'pre_acceptance_permanent' };
  }

  // The copy offers help by reply only when replies reach the team inbox, which is then the reply-to.
  const inbox = supportInbox();
  let rendered;
  try {
    rendered = await renderBankRecoveryEmail({
      ...(input.bankName ? { bankName: input.bankName } : {}),
      brandName: instanceName(),
      language: copyLocale(input.language),
      recoveryUrl: input.recoveryUrl,
      replyEnabled: Boolean(inbox),
      settingsUrl: notificationSettingsUrl(input.language),
      unsubscribeUrl: input.unsubscribe.url,
    });
  } catch {
    return { code: 'local_provider_setup_failed', status: 'pre_acceptance_retryable' };
  }
  const sender = emailSender();
  const payload: CreateEmailOptions = {
    from: formatAddress(sender.email, sender.name),
    headers: input.unsubscribe.headers,
    html: rendered.html,
    ...(inbox ? { replyTo: inbox } : {}),
    subject: rendered.subject,
    text: rendered.text,
    to: input.recipient,
  };

  // The same non-production interception as `sendRenderedEmail`, ahead of every transport and
  // the injected one. Terminal and not sent: the delivery is recorded failed with this code.
  if (isEmailInterceptionEnabled()) return { code: 'intercepted', status: 'pre_acceptance_permanent' };

  if (!seam.send && resolveEmailDriver() !== 'resend') {
    const outcome = await sendWithTransport({ from: payload.from, headers: input.unsubscribe.headers, html: rendered.html, ...(inbox ? { replyTo: inbox } : {}), subject: rendered.subject, text: rendered.text, to: input.recipient }, input.signal ? { signal: input.signal } : {});
    return toBankRecoveryOutcome(outcome);
  }

  let send: (payload: CreateEmailOptions, options?: CreateEmailRequestOptions) => Promise<CreateEmailResponse>;
  try {
    if (seam.send) {
      send = seam.send;
    } else {
      const client = getResend();
      send = (body, options) => client.emails.send(body, options);
    }
  } catch {
    return { code: 'local_provider_setup_failed', status: 'pre_acceptance_retryable' };
  }

  let result: CreateEmailResponse;
  try {
    // The signal is FORWARDED, not merely checked at entry. A `Promise.race` deadline leaves its
    // loser running: the delivery would be recorded `provider_timeout` while the HTTP request was
    // still in flight and could still deliver — which, combined with a non-atomic status write, is
    // how a "timed out" email gets sent twice.
    result = await send(payload, { idempotencyKey: `${input.incidentId}:${input.templateVersion}`, ...(input.signal ? { signal: input.signal } : {}) } satisfies CreateEmailRequestOptions);
  } catch {
    return { code: 'provider_unknown', status: 'ambiguous' };
  }
  return classifyBankRecoveryResult(result);
}

/** Maps a non-Resend transport outcome onto the bank-recovery delivery states. */
export function sendSignupEmail(data: SignupData, language: LANGUAGE) {
  return sendInternalAlert({ accountLanguage: copyLocale(language), kind: 'user_signup', userEmail: data.userEmail });
}

/** A message from the landing site's contact form, to `SUPPORT_EMAIL`. Replies go to the person who wrote it. */
export function sendSupportEmail(data: SupportEmailData) {
  return sendInternalAlert(
    { email: data.email, kind: 'support_request', message: data.message, name: data.name },
    { replyTo: { email: data.email, ...(data.name.trim() ? { name: data.name.trim() } : {}) } },
  );
}

/** In-app feedback from a signed-in user, to `SUPPORT_EMAIL`. Replies go to the user. */
export function sendFeedbackEmail(data: FeedbackEmailData) {
  return sendInternalAlert(
    { email: data.email, feedbackType: data.type, kind: 'feedback', message: data.message, ...(data.name ? { name: data.name } : {}), ...(data.page ? { page: data.page } : {}) },
    { replyTo: { email: data.email, ...(data.name ? { name: data.name } : {}) } },
  );
}

function toBankRecoveryOutcome(outcome: RenderedEmailOutcome): BankRecoveryEmailOutcome {
  if (outcome.type === 'accepted') return { messageId: randomUUID() };
  if (outcome.type === 'rejected') {
    return outcome.retryable
      ? { code: 'provider_rate_limited', status: 'pre_acceptance_retryable' }
      : { code: 'provider_rejected_422', status: 'pre_acceptance_permanent' };
  }
  return { code: 'provider_unknown', status: 'ambiguous' };
}

/* Account emails (welcome, data export ready, someone now sees an account of yours). They are about the account itself, so callers send
 * them whatever the person's notification toggles say, and they carry no unsubscribe link and no
 * `List-Unsubscribe` header: an unsubscribe could not turn them off. */

/** Minimal user identity every account email needs. */
export interface TransactionalUserEmailInput {
  emailAddress: string;
  firstName?: string;
  language: LANGUAGE;
}

const userRecipient = (input: TransactionalUserEmailInput) => ({ email: input.emailAddress, ...(input.firstName ? { name: input.firstName } : {}) });

export interface WelcomeEmailInput extends TransactionalUserEmailInput {
  /** The household owner's name, for an account that joined their household through an invite. */
  householdOwnerName?: string;
  markAction?: boolean;
}

/**
 * Welcome to a new account; its button opens the accounts page, where the first account is added.
 * An account that joined someone's household is told whose instead, and its button opens the app,
 * where the household's accounts already are. With a support inbox the email invites a reply and
 * replies go there; without one it does not. Sent once per account (`sendWelcomeEmailOnce`).
 */
export async function sendWelcomeEmail(input: WelcomeEmailInput) {
  const link = accountLocale(input.language);
  const inbox = supportInbox();
  const rendered = await renderWelcomeEmail({
    brandName: instanceName(),
    ctaUrl: input.householdOwnerName ? `${appBase()}/${link}` : `${appBase()}/${link}/accounts`,
    ...(input.firstName ? { firstName: input.firstName } : {}),
    ...(input.householdOwnerName ? { householdOwnerName: input.householdOwnerName } : {}),
    language: copyLocale(input.language),
    markAction: input.markAction,
    replyEnabled: Boolean(inbox),
    settingsUrl: `${appBase()}/${link}/settings`,
  });
  return sendRenderedEmail({
    headers: {},
    html: rendered.html,
    ...(inbox ? { replyTo: { email: inbox } } : {}),
    subject: rendered.subject,
    text: rendered.text,
    to: userRecipient(input),
  });
}

/* Data export ready (trigger: the export job stored the archive). The button opens Settings >
 * Privacy, which makes a fresh download link; the email never carries the file or a link to it. */
export interface AccountSharedEmailInput extends TransactionalUserEmailInput {
  accountKey: number;
  accountName?: string;
  /** Lets the provider drop a repeat of a send it already accepted (a retried job). */
  idempotencyKey: string;
  /** The member's first name; without one the email says "A household member". */
  memberName?: string;
}

export async function sendDataExportReadyEmail(input: TransactionalUserEmailInput) {
  const privacyUrl = `${appBase()}/${accountLocale(input.language)}/settings?tab=privacy`;
  const rendered = await renderDataExportReadyEmail({
    brandName: instanceName(),
    downloadUrl: privacyUrl,
    ...(input.firstName ? { firstName: input.firstName } : {}),
    language: copyLocale(input.language),
    settingsUrl: privacyUrl,
  });
  return sendRenderedEmail({ headers: {}, html: rendered.html, subject: rendered.subject, text: rendered.text, to: userRecipient(input) });
}

/* Another member now sees one of the recipient's private accounts (trigger: they linked the same
 * bank account and chose to use it, `existing-account-offer.service.ts`). Account mail. The button
 * opens the account's edit sheet, where its sharing is. */
export async function sendAccountSharedEmail(input: AccountSharedEmailInput) {
  const link = accountLocale(input.language);
  const rendered = await renderAccountSharedEmail({
    ...(input.accountName ? { accountName: input.accountName } : {}),
    brandName: instanceName(),
    ...(input.firstName ? { firstName: input.firstName } : {}),
    language: copyLocale(input.language),
    ...(input.memberName ? { memberName: input.memberName } : {}),
    settingsUrl: `${appBase()}/${link}/settings`,
    sharingUrl: `${appBase()}/${link}/accounts?edit=${input.accountKey}`,
  });
  return sendRenderedEmail({ headers: {}, html: rendered.html, idempotencyKey: input.idempotencyKey, subject: rendered.subject, text: rendered.text, to: userRecipient(input) });
}

/**
 * Maps a Resend send result to the bank-recovery outcome taxonomy the worker/service branch on.
 * Resend never throws for send/network failures, so every non-success arrives here as an `error`
 * with a `statusCode` (or `null` for an unresolved request, treated as ambiguous — maybe sent).
 */
function classifyBankRecoveryResult(result: CreateEmailResponse): BankRecoveryEmailOutcome {
  const error = result.error;
  const data: CreateEmailResponseSuccess | null = result.data;
  if (error) {
    const status = error.statusCode;
    if (status === 400 || status === 401 || status === 403 || status === 422) {
      return { code: `provider_rejected_${status}`, status: 'pre_acceptance_permanent' };
    }
    if (status === 429) return { code: 'provider_rate_limited', status: 'pre_acceptance_retryable' };
    if (status != null && status >= 500) return { code: 'provider_5xx', status: 'ambiguous' };
    if (status == null) return { code: 'provider_network_error', status: 'ambiguous' };
    return { code: 'provider_unknown', status: 'ambiguous' };
  }
  const id = data?.id;
  return typeof id === 'string' && SAFE_MESSAGE_ID.test(id)
    ? { messageId: id }
    : { code: 'provider_malformed_response', status: 'ambiguous' };
}

function isValidRecipient(value: string): boolean {
  return value.length <= 254 && /^[^\s@]+@[^\s@][^\s.@]*\.[^\s@]+$/u.test(value);
}

function isValidRecoveryUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && url.hostname.length > 0 && url.username === '' && url.password === '';
  } catch {
    return false;
  }
}
