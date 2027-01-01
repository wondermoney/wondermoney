import * as Sentry from '@sentry/node';
import type { NextFunction, Request, Response } from 'express';
import { getReasonPhrase } from 'http-status-codes';
import { ZodError } from 'zod';

import { APP_ENV } from '@config/env';
import { ERROR } from '@utils/constants';
import { isDatabaseError, scrubDatabaseError } from '@utils/database-error';
import { sanitizeRequestForLogging } from '@utils/error-sanitizer';
import { ERROR_CODE, statusToErrorCode } from '@utils/errors';
import logger from '@utils/logger';

export interface HttpError {
  /** Stable machine-readable reason — see `ERROR_CODE` in `utils/errors.ts`. */
  code?: string;
  /** Values for a client to word the error with (see `ApplicationError.details`); sent for 4xx only. */
  details?: Record<string, string>;
  message?: string;
  retryAfter?: number;
  status?: number;
}

/** The status the error is answered with. Anything without one is an unexpected failure. */
function errorStatus(err: unknown): number {
  if (err instanceof ZodError) return 422;
  const status = (err as HttpError | undefined)?.status;
  return typeof status === 'number' && status >= 400 ? status : 500;
}

/** The kinds of error `body-parser` gives: `entity.parse.failed`, `charset.unsupported`... */
const BODY_PARSER_ERROR = /^(?:charset|encoding|entity|parameters|querystring|request|stream)\./u;
const INVALID_JSON = 'The request body is not valid JSON';

/** What a body the server could not read is called: the parser's own message quotes the body or a header. */
function unreadableBodyText(err: unknown, status: number): string | undefined {
  const type = (err as undefined | { type?: unknown })?.type;
  if (typeof type !== 'string' || !BODY_PARSER_ERROR.test(type)) return undefined;
  return type === 'entity.parse.failed' ? INVALID_JSON : `${getReasonPhrase(status)} (${type})`;
}

/**
 * Only genuine server failures (5xx and anything thrown without a status) are faults worth an
 * error log and a Sentry event. Client errors (validation, auth, not-found) are normal outcomes,
 * and a feature this server has not configured (501 `feature_disabled`) is a deployment choice.
 */
function isServerFault(err: unknown): boolean {
  if ((err as HttpError | undefined)?.code === ERROR_CODE.FEATURE_DISABLED) return false;
  return errorStatus(err) >= 500;
}

/** The API's last error middleware: logs, reports server faults to Sentry, answers the client. */
export function errorHandler(err: HttpError, req: Request, res: Response, next: NextFunction) {
  if (res.headersSent) {
    next(err);
    return;
  }
  const status = errorStatus(err);
  // A database error's code and text (constraint, column and value names) are for the log only.
  const fromDatabase = isDatabaseError(err);
  const code: string = typeof err.code === 'string' && !fromDatabase ? err.code : err instanceof ZodError ? ERROR_CODE.VALIDATION_FAILED : statusToErrorCode(status);

  if (isServerFault(err)) {
    const sanitized = sanitizeRequestForLogging(req.path, {
      body: req.body,
      cookies: req.cookies,
      data: req.body,
      headers: req.headers,
      query: req.query,
    });
    // The driver's message and `detail` can quote the whole row: only the reason and the place are reported.
    const reported = scrubDatabaseError(err);
    Sentry.captureException(reported, { extra: { request: sanitized } });
    logger.error(
      {
        error: reported,
        request: {
          ...sanitized,
          method: req.method,
          params: req.params,
          url: req.path,
          user: req.user?.appuserKey,
        },
        timestamp: new Date().toISOString(),
      },
      '🚨  Something went wrong',
    );
  } else {
    // One line with the reason; the request itself is already logged by pino-http.
    logger.warn(
      {
        code,
        method: req.method,
        status,
        url: req.path,
        user: req.user?.appuserKey,
        ...(err instanceof ZodError ? { validationErrors: err.issues } : {}),
      },
      `${req.method} ${req.path} ${status}: ${unreadableBodyText(err, status) ?? err.message ?? code}`,
    );
  }

  if (err instanceof ZodError) {
    return res.status(422).json({ code, message: err.message });
  }
  // Surface a rate-limit backoff hint to the client when the error carries one.
  if (typeof err.retryAfter === 'number' && Number.isFinite(err.retryAfter)) {
    res.setHeader('Retry-After', String(Math.ceil(err.retryAfter)));
  }
  // `code` is the stable, machine-readable reason. It is emitted in every environment and for
  // every status — including 5xx, where the message is deliberately withheld — because a client
  // branching on the reason must not have to parse English prose. See `ERROR_CODE`.

  // The sender knows what it sent: the answer need not quote a part of a body that is not JSON.
  const answer = unreadableBodyText(err, status) === INVALID_JSON ? INVALID_JSON : err.message || ERROR.SERVER;
  const details = status < 500 && err.details ? { details: err.details } : {};
  // In production/staging: hide details for 5xx, show message for 4xx
  if (APP_ENV === 'production' || APP_ENV === 'staging') {
    const message = status >= 500 ? ERROR.SERVER : answer;
    return res.status(status).json({ code, message, ...details });
  }
  return res.status(status).json({ code, message: fromDatabase ? ERROR.SERVER : answer, ...details });
}
