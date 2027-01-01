import path from 'path';
import { fileURLToPath } from 'url';
import { inspect } from 'util';

import * as Sentry from '@sentry/node';

import { APP_ENV, SHOULD_ENABLE_SENTRY } from '@config/env';
import { databaseErrorsIn, errorsIn, isDatabaseError, reportable, safeErrorReason, ScrubbedDatabaseError, scrubDatabaseError, scrubLogArgument, UNREADABLE } from '@utils/database-error';
import { normalizeRequestPath, redactSensitiveData, sanitizeErrorRequestBody } from '@utils/error-sanitizer';

import { GITHUB_SHA } from '../utils/constants';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// CI (prd.yml / staging.yml) rewrites the GITHUB_SHA placeholder to a real commit
// SHA at image build time; a local `node`/`tsx` run leaves it untouched. Requiring a
// rewritten SHA guarantees only genuinely-deployed images report to Sentry, so a
// developer running with APP_ENV/NODE_ENV=production locally can never pollute the
// production environment (see API-W4).
// Cast widens GITHUB_SHA from its string-literal type so the comparison isn't flagged as
// "always false" — at build time CI has replaced the placeholder with a real SHA.
const IS_DEPLOYED_BUILD = (GITHUB_SHA as string) !== '##REPLACE_GITHUB_COMMIT_SHA_HERE##';

const { SENTRY_DSN } = process.env;

const SCANNER_NOT_FOUND_PATHS = [
  /^\/\.env(?:$|[./?#])/,
  /^\/wp-content\//,
  /^\/robots[^/]*\.txt(?:$|[./?#])/,
  /^\/src\/\.env(?:$|[./?#])/,
  /^\/web\/\.env(?:$|[./?#])/,
  // Root-level archive/backup/dump probes (e.g. /htdocs.tar.gz, /backup.zip, /db.sql) — always a scanner.
  /^\/[^/]+\.(?:tar\.gz|tgz|zip|rar|7z|sql|bak|old|backup|save)(?:$|[?#])/,
];

function isAdminUnauthorizedNoise(errorType: string | undefined, requestUrl: string | undefined) {
  return errorType === 'UnauthorizedError' && requestUrl?.includes('/v1/admin/');
}

// Scanners hammer the API-key-protected Swagger docs (`/docs`) with no key, producing a steady
// stream of UnauthorizedError (and ValidationError from the rate limiter). None of it is actionable.
function isDocsProbeNoise(errorType: string | undefined, requestUrl: string | undefined) {
  if (!requestUrl) return false;
  const normalizedPath = normalizeRequestPath(requestUrl);
  const isDocsPath = normalizedPath === '/docs' || normalizedPath.startsWith('/docs/') || normalizedPath.startsWith('/docs.');
  return isDocsPath && (errorType === 'UnauthorizedError' || errorType === 'ValidationError');
}

// express-rate-limit throws a ValidationError when it can't parse a client IP (spoofed/malformed
// forwarding headers from scanners). Path-agnostic — it is never a real bug.
type DataCollection = NonNullable<Sentry.NodeOptions['dataCollection']>;

function isRateLimitInvalidIpNoise(errorType: string | undefined, event: Sentry.Event) {
  if (errorType !== 'ValidationError') return false;
  const exception = event.exception?.values?.[0];
  const hasInvalidIpMessage = exception?.value?.toLowerCase().includes('invalid ip') ?? false;
  const hasRateLimitMechanism = exception?.mechanism?.type === 'express-rate-limit';
  return hasInvalidIpMessage || hasRateLimitMechanism;
}

function isScannerNoise(errorType: string | undefined, requestUrl: string | undefined) {
  if (errorType !== 'NotFoundError' || !requestUrl) return false;
  const normalizedPath = normalizeRequestPath(requestUrl);
  return SCANNER_NOT_FOUND_PATHS.some((pattern) => pattern.test(normalizedPath));
}

/**
 * What a Sentry event from the API or worker may carry. Sentry 11 collects everything
 * by default when `dataCollection` is unset — request/response bodies, cookies, every header, query
 * strings, user info, database query parameters/results, queue arguments and gen-AI inputs/outputs —
 * so every category is stated here. Both the API (`app.ts`) and the worker (`worker.ts`) initialise
 * Sentry through `buildSentryOptions()`.
 *
 * Allow-lists are matched by Sentry as case-insensitive substrings, so every term must be specific
 * enough not to admit a sensitive key; Sentry also filters keys containing `auth`, `token`,
 * `session`, `key`, `cookie` and similar even when allow-listed. The query allow-list mirrors
 * `SAFE_QUERY_KEYS` in `utils/error-sanitizer.ts`.
 *
 * https://docs.sentry.io/platforms/javascript/data-management/data-collected/
 * https://docs.sentry.io/platforms/javascript/migration/v10-to-v11/
 */
export const SENTRY_DATA_COLLECTION: DataCollection = {
  // No email, username or IP. The user id is attached explicitly by `middleware/user.ts`.
  cookies: false,
  databaseQueryData: false,
  genAI: { inputs: false, outputs: false },
  graphQL: { document: false, variables: false },
  httpBodies: [],
  httpHeaders: {
    request: { allow: ['user-agent', 'content-type', 'content-length'] },
    response: { allow: ['content-type', 'content-length'] },
  },
  queues: false,
  urlQueryParams: { allow: ['page', 'limit', 'offset', 'sort', 'order', 'direction'] },
  userInfo: false,
  // Local variable values can hold balances and request input.
  stackFrameVariables: false,
};

export function buildSentryOptions(): Sentry.NodeOptions {
  return {
    dsn: SENTRY_DSN,
    environment: APP_ENV,
    maxValueLength: 8196,
    // What an event may carry. Applied by the SDK before `beforeSend`, which still
    // runs its own scrub over whatever is left.
    beforeSend(event, hint) {
      const request = event.request;
      const requestUrl = request?.url;
      const errorType = event.exception?.values?.[0]?.type;
      if (
        isScannerNoise(errorType, requestUrl)
        || isAdminUnauthorizedNoise(errorType, requestUrl)
        || isDocsProbeNoise(errorType, requestUrl)
        || isRateLimitInvalidIpNoise(errorType, event)
      ) {
        return null;
      }
      try {
        scrubDatabaseEvent(event, hint.originalException);
      } catch { // no-excuse-ok: catch -- an error that can't be read is still reported, without what nobody could check
        for (const exception of event.exception?.values ?? []) {
          exception.value = UNREADABLE;
          delete exception.stacktrace;
        }
      }
      if (request) {
        const sanitizedPath = normalizeRequestPath(requestUrl ?? '');
        event.request = {
          ...request,
          cookies: undefined,
          data: sanitizeErrorRequestBody(sanitizedPath, request.data),
          headers: redactSensitiveData(request.headers),
          query_string: sanitizeErrorRequestBody(sanitizedPath, request.query_string) as typeof request.query_string,
          url: sanitizedPath,
        };
      }
      return event;
    },
    // A failed query's span is given the database's own message as its status.
    beforeSendSpan(span) {
      const message = span.attributes[SPAN_STATUS_MESSAGE];
      if (typeof message === 'string' && !SPAN_STATUS_WORD.test(message)) span.attributes[SPAN_STATUS_MESSAGE] = 'internal_error';
      return span;
    },
    dataCollection: SENTRY_DATA_COLLECTION,
    enabled: SHOULD_ENABLE_SENTRY && IS_DEPLOYED_BUILD,
    ignoreErrors: ['Non-Error exception captured'],
    integrations: [
      // `errorHandler` (middleware/error-handler.ts) decides what is reported. Sentry's own capture
      // would also send ZodErrors (no status, so "500") and 501 feature_disabled.
      Sentry.expressIntegration({ shouldHandleError: false }),
      // Console output becomes an issue only at error level and above. console.log() is not an
      // error: capturing it turned MikroORM debug output and job progress lines into ~50 phantom
      // issues. Nor is console.warn(): libraries warn about expected outcomes, such as Better
      // Auth's "User not found" for every sign-in with an unknown email. Warnings still reach
      // Sentry Logs through `consoleLoggingIntegration` below.
      Sentry.captureConsoleIntegration({ levels: ['error', 'emerg', 'alert', 'crit'] }),
      Sentry.rewriteFramesIntegration({
        root: path.resolve(__dirname, '..'),
      }),
      Sentry.postgresIntegration(),
      // Without `setupGracefulShutdown` (while the process starts) Sentry ends the process itself, and
      // would print the error as it is, past `scrubConsole`.
      Sentry.onUncaughtExceptionIntegration({ onFatalError: exitWithScrubbedError }),
      // `setupGracefulShutdown` logs an unhandled rejection; the default mode would also print it as
      // it is, past `scrubConsole`.
      Sentry.onUnhandledRejectionIntegration({ mode: 'none' }),
      Sentry.pinoIntegration(),
      Sentry.consoleLoggingIntegration({ levels: ['log', 'warn', 'error'] }),
    ],
    release: GITHUB_SHA,
    tracesSampler: (ctx) => {
      return ctx.normalizedRequest?.method === 'OPTIONS' ? false : (ctx.parentSampled ?? true);
    },
    tracesSampleRate: 0.3,
  };
}

/** What Sentry writes a span's status message under, and the words of its own that it uses there (`not_found`). */
const SPAN_STATUS_MESSAGE = 'sentry.status.message';
const SPAN_STATUS_WORD = /^[a-z_]+$/u;

/** How long Sentry waits for its last events when the process ends, as in its own handler. */
const LAST_EVENTS_MS = 2_000;

/** What Sentry does with an exception nothing else handles, except that what it prints quotes no row: print, send, exit with 1. */
function exitWithScrubbedError(error: unknown): void {
  // Not through `console`, which would report it a second time: the exception was captured already.
  const print = (failure: unknown) => { process.stderr.write(`${inspect(scrubDatabaseError(failure))}\n`); };
  print(error);
  // One more exception before the exit would make Sentry print that one itself, unless it is handled.
  process.on('uncaughtException', print);
  const exit = () => process.exit(1);
  void Sentry.close(LAST_EVENTS_MS).then(exit, exit);
}

/** A frame's place in the code; its file path is rewritten by the time an event is sent. */
function placeOf({ colno, function: name, lineno }: Sentry.StackFrame): string {
  return `${name} ${lineno}:${colno}`;
}

/**
 * Takes what a database error quotes (see `utils/database-error.ts`) out of an event about one, or
 * about an error that holds one. `errorHandler`, the jobs, the logger and the console report a
 * scrubbed error already; this is for one that was captured as it is, or that nothing caught.
 */
function scrubDatabaseEvent(event: Sentry.ErrorEvent, error: unknown) {
  // Also what was attached to the event, and the fields Sentry copies of an object that is no Error.
  event.extra = scrubLogArgument(event.extra) as typeof event.extra;
  const errors = errorsIn(error);
  const [refusal] = errors.filter(isDatabaseError);
  if (!refusal) return;
  // V8 keeps ten frames, which for a refused write are mostly the ORM's: without this, Sentry would
  // put unrelated failures in one issue.
  event.fingerprint ??= ['{{ default }}', refusal instanceof ScrubbedDatabaseError ? refusal.reason : safeErrorReason(refusal)];
  const [databaseError] = databaseErrorsIn(error);
  if (!databaseError) return;
  const { of } = reportable(error);
  for (const exception of event.exception?.values ?? []) {
    const named = (errors as Partial<Error>[]).filter(({ name }) => name === exception.type);
    const reported = of(named.find(({ message }) => message === exception.value) ?? named[0] ?? databaseError) as Error;
    exception.value = reported.message;
    // A quoted value with a line break can pass for a frame, also in the stack of an error that repeats it.
    const places = new Set(Sentry.defaultStackParser(reported.stack ?? '').map(placeOf));
    if (exception.stacktrace?.frames) exception.stacktrace.frames = exception.stacktrace.frames.filter((frame) => places.has(placeOf(frame)));
  }
}
