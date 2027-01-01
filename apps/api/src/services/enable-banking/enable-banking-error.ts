import { redactFreeText } from '@utils/error-sanitizer';

/**
 * What Enable Banking said about a failed call, from its `ErrorResponse` body
 * (https://enablebanking.com/docs/api/reference/#errorresponse): `error` is the text `ErrorCode`
 * (`WRONG_TRANSACTIONS_PERIOD`, `EXPIRED_SESSION`, ...) and `message` its prose. The message is
 * passed through `redactFreeText` and capped, so it can be logged. `detail` is never kept, as it can
 * echo the request, and neither is the message of an `ASPSP_ERROR`, which can carry the bank's own
 * text rather than Enable Banking's (see {@link loggableEnableBankingBody}).
 */
export interface EnableBankingErrorInfo {
  code?: string;
  message?: string;
  status?: number;
}

/** `ErrorCode` values are SCREAMING_SNAKE_CASE; anything else is not a code to branch on. */
const ERROR_CODE_PATTERN = /^[A-Z][A-Z0-9_]{0,63}$/;
const ERROR_MESSAGE_MAX_CHARS = 300;
/** The bank's own failure, relayed: its message is the bank's text, not Enable Banking's. */
const BANK_RELAYED_CODES = new Set(['ASPSP_ERROR']);

/**
 * A restricted application with no linked account ("No allowed accounts added to the application"),
 * whatever the HTTP status, as `enable-banking-application-check.ts` reads it too.
 */
const APPLICATION_NOT_ACTIVATED_CODES = new Set(['NO_ACCOUNTS_ADDED']);

/**
 * Enable Banking's `ErrorCode` list (https://enablebanking.com/docs/api/reference/#errorcode) has no
 * code for an application that is no longer active, and the answer it sends carries none: a 403
 * whose message is "Application is not active". So that 403 is matched on its message.
 */
const APPLICATION_INACTIVE_MESSAGE = /\bapplication is not active\b/i;

/**
 * What Enable Banking answers when the call was signed with a key other than the one registered on
 * the application: a 401 with this message and no code. An ID it does not know is a 403,
 * "Application does not exist".
 */
const KEY_MISMATCH_MESSAGE = /\bwrong signature\b/i;
const UNKNOWN_APPLICATION_MESSAGE = /\bapplication does not exist\b/i;

/** Codes that mean Enable Banking does not accept this key for this application ID. */
const KEY_NOT_ACCEPTED_CODES = new Set(['UNAUTHORIZED_ACCESS', 'WRONG_CREDENTIALS_PROVIDED']);
const KEY_NOT_ACCEPTED_STATUSES = new Set([401, 403, 404]);

/**
 * The codes that say a session no longer exists or has ended, so there is nothing left to end.
 * `WRONG_SESSION_STATUS` is left out: it doesn't say which status the session has.
 */
const SESSION_OVER_CODES = new Set(['CLOSED_SESSION', 'EXPIRED_SESSION', 'REVOKED_SESSION', 'SESSION_DOES_NOT_EXIST']);

const CALL_FAILURE = Symbol('enableBankingCallFailure');

/**
 * Marks an error the client threw because a call to Enable Banking failed: Enable Banking answered
 * with an error, or the network failed on the way. Only these are the provider's failures; anything
 * else thrown on the way (a bug in the client, the adapter or the provider) is our own.
 */
export function markEnableBankingCallFailure<E extends Error>(error: E): E {
  Object.defineProperty(error, CALL_FAILURE, { value: true });
  return error;
}

/** Whether the client threw this error because a call to Enable Banking failed ({@link markEnableBankingCallFailure}). */
export function isEnableBankingCallFailure(error: unknown): boolean {
  return Boolean(error && typeof error === 'object' && (error as { [CALL_FAILURE]?: unknown })[CALL_FAILURE] === true);
}

/** The Enable Banking error a failed call carried, when the client attached one. */
export function enableBankingErrorOf(error: unknown): EnableBankingErrorInfo | undefined {
  if (!error || typeof error !== 'object') return undefined;
  const info = (error as { enableBankingError?: unknown }).enableBankingError;
  return info && typeof info === 'object' ? info : undefined;
}

/** The household's own Enable Banking application is not (or no longer) active. */
export function isEnableBankingApplicationInactive(status: unknown, info: EnableBankingErrorInfo | undefined): boolean {
  if (info?.code && APPLICATION_NOT_ACTIVATED_CODES.has(info.code)) return true;
  return status === 403 && APPLICATION_INACTIVE_MESSAGE.test(info?.message ?? '');
}

/** The application exists, but the key registered on it is not the one that signed the call. */
export function isEnableBankingKeyMismatch(info: EnableBankingErrorInfo | undefined): boolean {
  return info?.status === 401 && KEY_MISMATCH_MESSAGE.test(info.message ?? '');
}

/** Enable Banking refused the key itself: {@link isEnableBankingKeyMismatch}, or an application it does not know. */
export function isEnableBankingKeyRefused(info: EnableBankingErrorInfo | undefined): boolean {
  return isEnableBankingKeyMismatch(info) || (info?.status === 403 && UNKNOWN_APPLICATION_MESSAGE.test(info.message ?? ''));
}

/**
 * Enable Banking does not accept this key for this application ID: {@link isEnableBankingKeyMismatch},
 * or a 401, 403 or 404 with a code that says so. Only for a call the key alone signs (the key setup,
 * the bank list, starting an authorization): on a linked bank these codes can be about the session.
 */
export function isEnableBankingKeyNotAccepted(info: EnableBankingErrorInfo | undefined): boolean {
  return isEnableBankingKeyMismatch(info) || Boolean(info?.code && KEY_NOT_ACCEPTED_CODES.has(info.code) && KEY_NOT_ACCEPTED_STATUSES.has(info.status ?? 0));
}

/** Enable Banking says the session has already ended ({@link SESSION_OVER_CODES}). */
export function isEnableBankingSessionOver(info: EnableBankingErrorInfo | undefined): boolean {
  return Boolean(info?.code && SESSION_OVER_CODES.has(info.code));
}

export function readEnableBankingError(status: number | undefined, data: unknown): EnableBankingErrorInfo {
  const body = data && typeof data === 'object' ? data as { error?: unknown; message?: unknown } : {};
  const code = typeof body.error === 'string' && ERROR_CODE_PATTERN.test(body.error) ? body.error : undefined;
  const message = typeof body.message === 'string' && !(code && BANK_RELAYED_CODES.has(code)) ? redactFreeText(body.message).slice(0, ERROR_MESSAGE_MAX_CHARS) : undefined;
  return { ...(code ? { code } : {}), ...(message ? { message } : {}), ...(status === undefined ? {} : { status }) };
}

/**
 * A failed call's response body as it may be logged: without `detail`, and without the message of
 * a code that relays the bank's own text. What is left still goes through
 * `sanitizeProviderResponse`. A body that is not an object (an HTML gateway page) is kept as it is.
 */
export function loggableEnableBankingBody(data: unknown): unknown {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return data;
  const { detail: _detail, ...rest } = data as Record<string, unknown>;
  const code = rest['error'];
  if (typeof code === 'string' && BANK_RELAYED_CODES.has(code)) delete rest['message'];
  return rest;
}
