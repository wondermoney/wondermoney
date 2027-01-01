import { DriverException, MetadataError, ValidationError } from '@mikro-orm/core';

/** A Postgres SQLSTATE: five digits or capital letters. */
const SQLSTATE_PATTERN = /^[0-9A-Z]{5}$/;

/** What is said of an error that can't be read, for one whose fields throw. */
export const UNREADABLE = 'An error that could not be described';

/** A field of any value; a getter that throws counts as missing. */
function read(holder: unknown, key: string): unknown {
  if (!holder || typeof holder !== 'object') return undefined;
  try {
    return (holder as Record<string, unknown>)[key];
  } catch { // no-excuse-ok: catch -- reporting an error must never fail on one of its fields
    return undefined;
  }
}

function readText(holder: unknown, key: string): string | undefined {
  const value = read(holder, key);
  return typeof value === 'string' ? value : undefined;
}

/** Whether the database refused something: an error that {@link quotesRow}, or the scrubbed one a service threw in its place. */
export function isDatabaseError(error: unknown): boolean {
  return error instanceof ScrubbedDatabaseError || quotesRow(error);
}

/**
 * Whether an error can quote a row (amounts, merchants), in its message, its `detail` or the entity it
 * carries: a MikroORM `DriverException` (the wrapper every query and flush throws, `ConnectionException`
 * included), node-postgres' own error when one arrives unwrapped, or a `ValidationError`, which MikroORM
 * throws for an entity it refuses to write and for one it can't find. A plain copy of the fields counts
 * too: that is what pg-boss emits. A `MetadataError` is about our own entity classes.
 */
function quotesRow(error: unknown): error is object {
  if (error instanceof DriverException || (error instanceof ValidationError && !(error instanceof MetadataError))) return true;
  return readText(error, 'severity') !== undefined && SQLSTATE_PATTERN.test(readText(error, 'code') ?? '');
}

/**
 * The words a `ValidationError` starts with, up to the first value, quotation mark or other sign: "Value
 * for Transaction.settlementAmount is required". The entity and its field are all it says about the cause.
 */
function wordsOf(error: unknown): string {
  return error instanceof ValidationError ? /^[a-z_$. ]*/iu.exec(readText(error, 'message') ?? '')?.[0].trim() ?? '' : '';
}

/**
 * What may be said of a failure without quoting a row: the error's name, its SQLSTATE, and the
 * table, constraint and column it names. Never its message or `detail`.
 */
export function safeErrorReason(error: unknown): string {
  const named = (['code', 'table', 'constraint', 'column'] as const).map((key) => {
    const value = readText(error, key);
    return value ? `${key} ${value}` : '';
  });
  return [readText(error, 'name') ?? 'error', wordsOf(error), ...named].filter(Boolean).join(', ');
}

/** A V8 stack frame: `    at fn (file:line:col)` or `    at file:line:col`, nothing else. */
const V8_FRAME = /^ {4}at (?:[^\n]+ \()?[^\s()]+:\d+:\d+\)?$/;

/** The fields of a database error that never hold a value: names of things in the schema, places in Postgres' own code, and where its server is. */
const SAFE_FIELDS = new Set(['address', 'code', 'column', 'constraint', 'dataType', 'file', 'hostname', 'internalPosition', 'length', 'line', 'name', 'position', 'routine', 'schema', 'severity', 'stack', 'syscall', 'table']);

/**
 * Every text a database error carries that could quote a row: its message, `detail`, `hint`, `where` and
 * the query, and the same of the error it holds. MikroORM adds the `detail` and `hint` to the driver's
 * message; the driver's part is a text of its own, for an error that repeats only that.
 */
function quotedTextsOf(databaseErrors: readonly object[]): string[] {
  return databaseErrors.flatMap((error) => {
    const message = readText(error, 'message') ?? '';
    return [message, driverMessageOf(message), ...Object.keys(error).filter((key) => !SAFE_FIELDS.has(key)).map((key) => readText(error, key))];
  }).filter((text): text is string => Boolean(text?.trim()));
}

/** What Postgres itself said, without the `detail` and `hint` that MikroORM adds to it. */
function driverMessageOf(message: string): string {
  return message.replace(/\n - (?:detail|hint): .*$/su, '');
}

/**
 * The SQLSTATEs whose message speaks of the connection (08, 28, 3D, 53, 57), of the SQL and its names (42),
 * or is a refusal a migration words for whoever upgrades (`raise exception` with P0001), and the codes of
 * a server that can't be reached (`ECONNREFUSED`). Any other message can quote a row.
 */
const SAYS_NO_ROW = /^(?:08|28|3D|42|53|57|E[A-Z]|P0001$)/;

/** The database's own words on a failure, for whoever has to fix it, when they quote no row. */
export function operatorWordsOf(error: unknown): string | undefined {
  const refusal = databaseErrorsIn(error).find((databaseError) => SAYS_NO_ROW.test(readText(databaseError, 'code') ?? ''));
  return driverMessageOf(readText(refusal, 'message') ?? '') || undefined;
}

const repeats = (text: string, quoted: readonly string[]) => quoted.some((part) => text.includes(part));

/**
 * The frames of a stack, for locating an error. A stack also repeats the message, which can quote a row
 * over several lines; a quoted value with a line break and "at …" would pass for a frame. So only lines
 * shaped exactly like a V8 frame are kept, and none that appears in any of the `quoted` texts.
 */
function stackFramesOf(stack: string | undefined, quoted: readonly string[]): string {
  return (stack ?? '').split('\n').filter((line) => V8_FRAME.test(line) && !quoted.some((text) => text.includes(line.trim()))).join('\n');
}

/**
 * A database error described by {@link safeErrorReason} only, for Sentry and the logs. It has the
 * stack frames of the error it stands for, so Sentry still locates it by where the write
 * failed, not by where it was scrubbed; they hold code locations, not values. Its message and
 * `detail` are never kept, nor the error itself, not even as a `cause`: Sentry would send it along.
 */
export class ScrubbedDatabaseError extends Error {
  /** The SQLSTATE and the constraint, for a caller that tells one refusal from another. Absent when the error names none. */
  declare readonly code?: string;
  declare readonly constraint?: string;
  /** Its message again, in a field that is written wherever an error is written by its fields alone. */
  readonly reason: string;
  constructor(error: unknown, label = 'Database error') {
    super(`${label}: ${safeErrorReason(error)}`);
    this.name = new.target.name;
    this.reason = safeErrorReason(error);
    for (const key of ['code', 'constraint'] as const) {
      const value = readText(error, key);
      if (value !== undefined) Object.assign(this, { [key]: value });
    }
    Error.captureStackTrace(this, new.target);
    const frames = stackFramesOf(readText(error, 'stack'), quotedTextsOf(databaseErrorsIn(error)));
    if (frames) this.stack = `${this.name}: ${this.message}\n${frames}`;
  }
}

/** How far below an argument of a log call, or below an error, another error is looked for: `{ results: [{ reason: error }] }`. */
const LEVELS = 3;

const isError = (value: unknown): value is object => value instanceof Error || quotesRow(value);

/** Only what is written field by field is searched: an object of a class (a request, a socket) is not, except as the argument itself. */
function isSearched(value: unknown, levels: number): value is object {
  if (!value || typeof value !== 'object' || isError(value) || levels === 0) return false;
  return levels === LEVELS || Array.isArray(value) || [null, Object.prototype].includes(Object.getPrototypeOf(value) as null | object);
}

/** What `value` is, or what its lists and plain objects hold, at most `levels` down. */
function partsOf(value: unknown, levels: number): unknown[] {
  return isSearched(value, levels) ? Object.keys(value).flatMap((key) => partsOf(read(value, key), levels - 1)) : [value];
}

/** `value` with each of its {@link partsOf} changed; the same value when none was. */
function withParts(value: unknown, levels: number, change: (part: unknown) => unknown): unknown {
  if (!isSearched(value, levels)) return change(value);
  const fields = Object.keys(value).map((key) => {
    const was = read(value, key);
    return { key, now: withParts(was, levels - 1, change), was };
  });
  if (fields.every(({ now, was }) => Object.is(now, was))) return value;
  return Array.isArray(value) ? fields.map(({ now }) => now) : Object.fromEntries(fields.map(({ key, now }) => [key, now]));
}

/** What an error holds: its `cause`, an `AggregateError`'s `errors`, and its own fields, with what lists and plain objects in them hold. */
function heldBy(error: object): unknown[] {
  return [read(error, 'cause'), read(error, 'errors'), ...Object.keys(error).map((key) => read(error, key))].flatMap((held) => partsOf(held, LEVELS - 1));
}

/** `error` and the errors it holds, however deep. A plain copy of a database error counts as one. */
export function errorsIn(error: unknown, seen = new Set<unknown>()): object[] {
  if (!isError(error) || seen.has(error)) return [];
  seen.add(error);
  return [error, ...heldBy(error).flatMap((held) => errorsIn(held, seen))];
}

/** The errors in `error` that can quote a row. */
export function databaseErrorsIn(error: unknown): object[] {
  return errorsIn(error).filter(quotesRow);
}

/** What may be reported of an error, and of each error it holds that had to change. */
export interface ReportableError {
  /** The error itself as it may be reported. */
  error: unknown;
  /** One of the errors it holds as it may be reported. */
  of: (held: unknown) => unknown;
}

/**
 * {@link scrubDatabaseError} with an answer for every error that `error` holds. Each is judged by what the
 * whole of it quotes: an error beside or around a database error often repeats it in its own words.
 */
export function reportable(error: unknown): ReportableError {
  const databaseErrors = databaseErrorsIn(error);
  if (databaseErrors.length === 0) return { error, of: (held) => held };
  const texts = databaseErrors.map((databaseError) => ({ quoted: quotedTextsOf([databaseError]), reason: safeErrorReason(databaseError) }));
  const quoted = texts.flatMap((text) => text.quoted);
  // Its own text is kept only when it repeats nothing; else the reason of what it repeats says enough.
  const safeText = (text: string) => texts.find((candidate) => repeats(text, candidate.quoted))?.reason ?? text;
  const isClean = (held: object) => !quotesRow(held) && ![readText(held, 'message'), readText(held, 'stack'), ...heldBy(held)].some((part) => typeof part === 'string' && repeats(part, quoted));

  // Two errors can hold each other: the second time round, the copy already made is the answer.
  const copies = new Map();
  const scrub = (held: unknown): unknown => {
    if (!isError(held)) return typeof held === 'string' ? safeText(held) : held;
    if (copies.has(held)) return copies.get(held);
    if (quotesRow(held)) {
      const scrubbed = new ScrubbedDatabaseError(held);
      copies.set(held, scrubbed);
      return scrubbed;
    }
    if (errorsIn(held).every(isClean)) return held;
    const message = safeText(readText(held, 'message') ?? '');
    const stack = readText(held, 'stack') ?? '';
    // Every field is redefined, so a frozen error is copied like any other.
    const fields = Object.fromEntries(Object.entries<PropertyDescriptor>(Object.getOwnPropertyDescriptors(held)).map(([key, { enumerable }]) => [key, { configurable: true, enumerable, value: read(held, key), writable: true }]));
    const copy = Object.create(Object.getPrototypeOf(held) as object, fields) as Record<string, unknown>;
    copies.set(held, copy);
    for (const key of Object.keys(fields)) copy[key] = withParts(copy[key], LEVELS - 1, scrub);
    const own = (value: string) => ({ configurable: true, enumerable: false, value, writable: true });
    return Object.defineProperties(copy, {
      message: own(message),
      stack: own(repeats(stack, quoted) ? `${readText(held, 'name') ?? 'Error'}: ${message}\n${stackFramesOf(stack, quoted)}` : stack),
    });
  };
  return { error: scrub(error), of: scrub };
}

/** What `scrub` answers, or an error with a fixed text: a report must never fail on what it reports, nor let it through. */
function orUnreadable<T>(scrub: () => T): Error | T {
  try {
    return scrub();
  } catch { // no-excuse-ok: catch -- see above
    return new Error(UNREADABLE);
  }
}

/**
 * `error` as it may be reported: a database error as a {@link ScrubbedDatabaseError}, an error that
 * holds one as a copy that holds the scrubbed one, anything else as it is. It never throws.
 */
export function scrubDatabaseError(error: unknown): unknown {
  return orUnreadable(() => reportable(error).error);
}

/** An error in words, for a log line or another error's message: never what a database error quotes. */
export function errorText(error: unknown): string {
  const text = orUnreadable(() => {
    const scrubbed = reportable(error).error;
    return scrubbed instanceof Error ? scrubbed.message : String(scrubbed);
  });
  return text instanceof Error ? text.message : text;
}

/**
 * One argument of a log call as it may be written: an error scrubbed, and so is each error among the
 * fields of an object (`{ error }`, `{ shutdownCause }`), one it holds or a list. It never throws.
 */
export function scrubLogArgument(argument: unknown): unknown {
  return orUnreadable(() => withParts(argument, LEVELS, (part) => isError(part) ? reportable(part).error : part));
}
