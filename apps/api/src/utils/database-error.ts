import { DriverException } from '@mikro-orm/core';

/** A Postgres SQLSTATE: five digits or capital letters. */
const SQLSTATE_PATTERN = /^[0-9A-Z]{5}$/;

/** Whether the database refused something: an error that {@link quotesRow}, or the scrubbed one a service threw in its place. */
export function isDatabaseError(error: unknown): boolean {
  return error instanceof ScrubbedDatabaseError || quotesRow(error);
}

/**
 * Whether an error is the database's own: a MikroORM `DriverException` (the wrapper every query
 * and flush throws, `ConnectionException` included), or node-postgres' own error when one arrives
 * unwrapped. Their message, `detail` and the query they carry can quote a row's values (amounts,
 * merchants).
 */
function quotesRow(error: unknown): boolean {
  if (error instanceof DriverException) return true;
  if (!error || typeof error !== 'object') return false;
  const { code, severity } = error as { code?: unknown; severity?: unknown };
  return typeof severity === 'string' && typeof code === 'string' && SQLSTATE_PATTERN.test(code);
}

/**
 * What may be said of a failure without quoting a row: the error's name, its SQLSTATE, and the
 * constraint and column it names. Never its message or `detail`.
 */
export function safeErrorReason(error: unknown): string {
  const safe = error && typeof error === 'object' ? error as { code?: unknown; column?: unknown; constraint?: unknown; name?: unknown } : {};
  return [
    typeof safe.name === 'string' ? safe.name : 'error',
    typeof safe.code === 'string' ? `code ${safe.code}` : '',
    typeof safe.constraint === 'string' ? `constraint ${safe.constraint}` : '',
    typeof safe.column === 'string' ? `column ${safe.column}` : '',
  ].filter(Boolean).join(', ');
}

/** A V8 stack frame: `    at fn (file:line:col)` or `    at file:line:col`, nothing else. */
const V8_FRAME = /^ {4}at (?:[^\n]+ \()?[^\s()]+:\d+:\d+\)?$/;

/**
 * Every text the error carries that could quote a row: its message, `detail`, `hint`, `where`,
 * the query, and the same fields on its driver error (`previous`, `cause`).
 */
function quotedTextsOf(error: unknown): string[] {
  const texts: string[] = [];
  const seen = new Set<unknown>();
  let current: unknown = error;
  while (current && typeof current === 'object' && !seen.has(current)) {
    seen.add(current);
    for (const [key, value] of Object.entries(current as Record<string, unknown>)) if (key !== 'stack' && typeof value === 'string') texts.push(value);
    const { message } = current as { message?: unknown };
    if (typeof message === 'string') texts.push(message);
    const next = current as { cause?: unknown; previous?: unknown };
    current = next.previous ?? next.cause;
  }
  return texts;
}

/**
 * An error's stack frames, for locating it. A stack also repeats the message, and MikroORM's adds the
 * driver's `detail`, both of which can quote a row over several lines; a quoted value with a line
 * break and "at …" would pass for a frame. So only lines shaped exactly like a V8 frame are kept,
 * and none that appears in any text the error carries.
 */
function stackFramesOf(error: unknown): string {
  const stack = error && typeof error === 'object' ? (error as { stack?: unknown }).stack : undefined;
  if (typeof stack !== 'string') return '';
  const quoted = quotedTextsOf(error);
  return stack.split('\n').filter((line) => V8_FRAME.test(line) && !quoted.some((text) => text.includes(line.trim()))).join('\n');
}

/**
 * A database error described by {@link safeErrorReason} only, for Sentry and the logs. It has the
 * stack frames of the error it stands for, so Sentry still groups and locates it by where the write
 * failed, not by where it was scrubbed; they hold code locations, not values. Its message and
 * `detail` are never kept, nor the error itself, not even as a `cause`: Sentry would send it along.
 */
export class ScrubbedDatabaseError extends Error {
  /** Its message again, in a field that is written wherever an error is written by its fields alone. */
  readonly reason: string;
  constructor(error: unknown, label = 'Database error') {
    super(`${label}: ${safeErrorReason(error)}`);
    this.name = new.target.name;
    this.reason = safeErrorReason(error);
    Error.captureStackTrace(this, new.target);
    const frames = stackFramesOf(error);
    if (frames) this.stack = `${this.name}: ${this.message}\n${frames}`;
  }
}

/** `error` and the errors it holds, however deep: its `cause` and, for an `AggregateError`, its `errors`. */
export function errorsIn(error: unknown, seen = new Set<unknown>()): Error[] {
  if (!(error instanceof Error) || seen.has(error)) return [];
  seen.add(error);
  const { cause, errors } = error as { cause?: unknown; errors?: unknown };
  return [error, ...[cause, ...(Array.isArray(errors) ? errors : [])].flatMap((held) => errorsIn(held, seen))];
}

/** The errors in `error` that can quote a row. */
export function databaseErrorsIn(error: unknown): Error[] {
  return errorsIn(error).filter(quotesRow);
}

/** `text` with the text of each of `databaseErrors` replaced by its reason, for an error that repeats one in its own message. */
function withoutDatabaseText(text: string, databaseErrors: readonly Error[]): string {
  return databaseErrors
    .flatMap((error) => [error.message, (error as { detail?: unknown }).detail].map((quoted) => ({ quoted, reason: safeErrorReason(error) })))
    .reduce((safe, { quoted, reason }) => (typeof quoted === 'string' && quoted ? safe.replaceAll(quoted, reason) : safe), text);
}

/**
 * `error` as it may be reported: a database error as a {@link ScrubbedDatabaseError}, an error that
 * holds one as a copy that holds the scrubbed one, anything else as it is.
 */
export function scrubDatabaseError(error: unknown, copies = new Map()): unknown {
  if (quotesRow(error)) return new ScrubbedDatabaseError(error);
  // Two errors can hold each other: the second time round, the copy already made is the answer.
  if (copies.has(error)) return copies.get(error);
  const databaseErrors = databaseErrorsIn(error);
  if (databaseErrors.length === 0) return error;
  const holder = error as Error & { errors?: unknown };
  const own = (value: unknown) => ({ configurable: true, enumerable: false, value, writable: true });
  const copy = Object.create(Object.getPrototypeOf(holder) as object, {
    ...Object.getOwnPropertyDescriptors(holder),
    message: own(withoutDatabaseText(holder.message, databaseErrors)),
    stack: own(withoutDatabaseText(holder.stack ?? '', databaseErrors)),
  }) as object;
  copies.set(error, copy);
  const scrubHeld = (held: unknown) => scrubDatabaseError(held, copies);
  Object.defineProperty(copy, 'cause', own(scrubHeld(holder.cause)));
  if (Array.isArray(holder.errors)) Object.defineProperty(copy, 'errors', own(holder.errors.map(scrubHeld)));
  return copy;
}

/** An error in words, for a log line or another error's message: never what a database error quotes. */
export function errorText(error: unknown): string {
  const reportable = scrubDatabaseError(error);
  return reportable instanceof Error ? reportable.message : String(reportable);
}

/**
 * One argument of a log call as it may be written: an error scrubbed, and so is each error among the
 * fields of an object (`{ error }`, `{ shutdownCause }`).
 */
export function scrubLogArgument(argument: unknown): unknown {
  if (argument instanceof Error) return scrubDatabaseError(argument);
  if (!argument || typeof argument !== 'object' || !Object.values(argument).some((value) => databaseErrorsIn(value).length > 0)) return argument;
  return Object.fromEntries(Object.entries(argument).map(([key, value]) => [key, scrubDatabaseError(value)]));
}
