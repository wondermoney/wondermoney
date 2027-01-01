import { randomUUID } from 'node:crypto';
import { Readable } from 'node:stream';

import nodemailer, { type Transporter } from 'nodemailer';

import type { ConfigurationSource } from '@config/configuration';
import { instanceName } from '@config/instance-name';
import logger from '@utils/logger';

/**
 * How the API delivers email, from the environment:
 *
 * - `resend` wherever `RESEND_API_KEY` is set: the hosted instance, unchanged.
 * - `smtp` when `SMTP_HOST` is set (`SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD`, `SMTP_SECURE`).
 * - `log` otherwise: the whole message, links included, goes to the log. A single-user install
 *   can still reset a password or accept an invite by reading the link from the API logs.
 *
 * `EMAIL_DRIVER` overrides the inference.
 */
export type EmailDriver = 'log' | 'resend' | 'smtp';

export type EmailOutcome =
  | {
    errorCode?: string;
    /**
     * The provider refused the recipient address itself (an SMTP server refusing RCPT TO for it,
     * or Resend rejecting the `to` field), so sending to it again cannot succeed. Every other
     * permanent rejection may be the server's own setup (a bad API key, an unverified domain, a
     * sender it does not accept, SMTP authentication), which the operator can fix.
     */
    recipient?: true;
    retryable: boolean;
    type: 'rejected';
  }
  | { providerMessageIds: string[]; type: 'accepted' }
  | { type: 'intercepted' }
  | { type: 'unknown' };

export interface OutgoingEmail {
  attachments?: { content: string; contentType: string; filename: string }[];
  /** `Name <address>` or a bare address. */
  from: string;
  headers?: Record<string, string>;
  html: string;
  replyTo?: string;
  subject: string;
  text: string;
  to: string;
}

/** What nodemailer puts on an error: its own code, and the command and reply when the server refused one. */
interface SmtpError { code?: string; command?: string; response?: string; responseCode?: number }

const read = (env: ConfigurationSource, key: string): null | string => env[key]?.trim() || null;

export function resolveEmailDriver(env: ConfigurationSource = process.env): EmailDriver {
  const explicit = read(env, 'EMAIL_DRIVER');
  if (explicit === 'log' || explicit === 'resend' || explicit === 'smtp') return explicit;
  if (read(env, 'RESEND_API_KEY')) return 'resend';
  if (read(env, 'SMTP_HOST')) return 'smtp';
  return 'log';
}

/**
 * Whether a real provider is configured. The `log` driver is the self-hosted fallback: it
 * writes the whole message to the API log. Background reminders that nobody asked for are
 * skipped there — the log is not an inbox.
 */
export function isEmailConfigured(env: ConfigurationSource = process.env): boolean {
  return resolveEmailDriver(env) !== 'log';
}

/** `SMTP_USER` without `SMTP_PASSWORD`. Only a server that asks for no login takes email then. */
const isSmtpPasswordMissing = (env: ConfigurationSource) => resolveEmailDriver(env) === 'smtp' && Boolean(read(env, 'SMTP_USER')) && !env['SMTP_PASSWORD'];

/** Warns at start-up, in the API and the worker, about email settings that don't add up. Names settings, never their values. */
export function logEmailSettings(env: ConfigurationSource = process.env, log: { warn: (message: string) => void } = logger): void {
  if (isSmtpPasswordMissing(env)) {
    log.warn('SMTP_USER is set but SMTP_PASSWORD is not, so no email goes out through a mail server that asks for a login. Set SMTP_PASSWORD, or clear SMTP_USER if the server needs no login.');
  }
}

/**
 * The product's sender: `EMAIL_FROM`/`EMAIL_FROM_NAME`. The name defaults to the instance's own
 * (`INSTANCE_NAME`), so a self-hosted instance's mail does not arrive from "WonderMoney".
 *
 * `RESEND_FROM_EMAIL`/`RESEND_FROM_NAME` are deprecated aliases, read only as fallbacks because
 * the hosted instance still sets them. Drop them once its environment uses the canonical names.
 */
export function emailSender(env: ConfigurationSource = process.env): { email: string; name: string } {
  const email = read(env, 'EMAIL_FROM') ?? read(env, 'RESEND_FROM_EMAIL') ?? 'wondermoney@localhost';
  const name = read(env, 'EMAIL_FROM_NAME') ?? read(env, 'RESEND_FROM_NAME') ?? instanceName(env);
  return { email, name };
}

/**
 * The team inbox internal alerts (support requests, account deletions, signups) go to. `null`
 * when unset: those alerts are then logged rather than sent, because there is nobody to send
 * them to.
 */
export function supportInbox(env: ConfigurationSource = process.env): null | string {
  return read(env, 'SUPPORT_EMAIL');
}

/**
 * Where in-app feedback is delivered: `SUPPORT_EMAIL`, but only when an email provider is
 * configured. With the `log` driver the message would only reach the API log, which nobody is
 * told to read, so the feedback form is not offered at all.
 */
export function feedbackInbox(env: ConfigurationSource = process.env): null | string {
  return resolveEmailDriver(env) === 'log' ? null : supportInbox(env);
}

/** Sends through the `log` or `smtp` driver. Resend has its own path in `services/email.ts`. */
export async function sendWithTransport(message: OutgoingEmail, options: { signal?: AbortSignal } = {}, env: ConfigurationSource = process.env): Promise<EmailOutcome> {
  if (resolveEmailDriver(env) === 'smtp') return sendViaSmtp(message, options, env);
  return sendViaLog(message);
}

function createSmtpTransport(env: ConfigurationSource): Transporter {
  const host = read(env, 'SMTP_HOST') ?? 'localhost';
  const port = Number(read(env, 'SMTP_PORT') ?? '587');
  const user = read(env, 'SMTP_USER');
  const pass = env['SMTP_PASSWORD'] ?? '';
  // Implicit TLS on 465, STARTTLS (negotiated by nodemailer) everywhere else, unless overridden.
  const secureFlag = read(env, 'SMTP_SECURE');
  const secure = secureFlag === null ? port === 465 : ['1', 'on', 'true', 'yes'].includes(secureFlag);
  return nodemailer.createTransport({
    host,
    port,
    secure,
    ...(user ? { auth: { pass, user } } : {}),
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 20_000,
  });
}

function sendViaLog(message: OutgoingEmail): EmailOutcome {
  const id = `log-${randomUUID()}`;
  logger.info(
    { email: { from: message.from, headers: message.headers, id, subject: message.subject, text: message.text, to: message.to } },
    'Email not sent: no email provider is configured (EMAIL_DRIVER=log). Its full text is logged here.',
  );
  return { providerMessageIds: [id], type: 'accepted' };
}

async function sendViaSmtp(message: OutgoingEmail, options: { signal?: AbortSignal }, env: ConfigurationSource): Promise<EmailOutcome> {
  if (options.signal?.aborted) return { type: 'unknown' };
  // Nodemailer's errors don't say how far a lost connection got, so this send watches its message:
  // nodemailer reads it only after the server has accepted DATA, and writes the final dot only
  // after reading it to the end.
  let mayBeDelivered = false;
  async function* watched(source: Readable) {
    yield* source;
    mayBeDelivered = true;
  }
  // One transport per message: nodemailer opens a connection for each one anyway.
  const transport = createSmtpTransport(env);
  transport.use('stream', (mail, done) => {
    mail.message.processFunc((source) => Readable.from(watched(source)));
    done();
  });
  try {
    const info = await transport.sendMail({
      ...(message.attachments?.length ? { attachments: message.attachments.map((a) => ({ content: a.content, contentType: a.contentType, encoding: 'base64', filename: a.filename })) } : {}),
      from: message.from,
      ...(message.headers ? { headers: message.headers } : {}),
      html: message.html,
      ...(message.replyTo ? { replyTo: message.replyTo } : {}),
      subject: message.subject,
      text: message.text,
      to: message.to,
    });
    return { providerMessageIds: [info.messageId], type: 'accepted' };
  } catch (error) {
    return classifySmtpError(error as SmtpError, mayBeDelivered, isSmtpPasswordMissing(env));
  }
}

const SMTP_CONNECTION_CODES = new Set(['ECONNECTION', 'EDNS', 'ESOCKET', 'ETIMEDOUT', 'ETLS']);

/**
 * An SMTP reply code says whether the server took responsibility: 4xx is a temporary refusal
 * worth retrying, 5xx a permanent one. A connection that failed before the whole message was handed
 * over delivered nothing, so it is retryable too. Once it was, the server may have taken it without
 * our hearing so, and a retry could send the person a second copy: the outcome is unknown. So it is
 * for any other error, except a login given up for want of a password: that is the server's setup,
 * and nodemailer reports it without a reply code.
 */
function classifySmtpError(error: SmtpError, mayBeDelivered: boolean, passwordMissing: boolean): EmailOutcome {
  const { code, command, responseCode } = error;
  if (responseCode !== undefined && responseCode >= 400) {
    const retryable = responseCode < 500;
    // Names a refused sender, since that is the server's setup (`EMAIL_FROM`) and stops every email.
    const errorCode = `smtp_${responseCode}${command === 'MAIL FROM' ? '_mail_from' : ''}`;
    return { errorCode, ...(isRefusedRecipient(error) ? { recipient: true } : {}), retryable, type: 'rejected' };
  }
  if (code === 'EAUTH' && passwordMissing) return { errorCode: 'smtp_password_missing', retryable: false, type: 'rejected' };
  if (!mayBeDelivered && code && SMTP_CONNECTION_CODES.has(code)) return { errorCode: code.toLowerCase(), retryable: true, type: 'rejected' };
  return { type: 'unknown' };
}

/** Enhanced status codes (RFC 3463) for an address that does not exist, has moved or is disabled. */
const BAD_MAILBOX_STATUS = new Set(['5.1.1', '5.1.2', '5.1.3', '5.1.4', '5.1.6', '5.1.10', '5.2.1']);

/**
 * Whether a refusal is about the recipient: a 550, 551 or 553 to RCPT TO. Servers also answer RCPT TO
 * when they refuse the sender, the login, a relay or a full mailbox, so an enhanced status code in
 * the reply decides, and its words do where there is none. A recipient refusal is final, so whatever
 * may be about something else does not count as one.
 */
function isRefusedRecipient({ command, response = '', responseCode }: SmtpError): boolean {
  if (command !== 'RCPT TO' || ![550, 551, 553].includes(responseCode ?? 0)) return false;
  const status = /(?<![\d.])5\.\d{1,3}\.\d{1,3}(?![\d.]*\d)/u.exec(response)?.[0];
  if (status) return BAD_MAILBOX_STATUS.has(status);
  return !/relay|sender|authenticat|authoriz|rcpthosts|block|spam|reputation|policy|denied/iu.test(response);
}
