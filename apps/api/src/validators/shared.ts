import { z } from 'zod';

import { isSupportedTimeZone } from '@service/reports/report-months';

const numericString = /^[-+]?(?:\d+(?:\.\d*)?|\.\d+)$/;
const positiveIntString = /^[1-9]\d*$/;
const epochMsString = /^-?\d+$/;
const isoDatePrefix = /^\d{4}-\d{2}-\d{2}(?=$|[T ])/i;
const isoCalendarDay = z.iso.date();
const canonicalUuidV4Pattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

export const canonicalUuidV4 = z.string().regex(canonicalUuidV4Pattern);

export function isCanonicalUuidV4(value: unknown): value is string {
  return typeof value === 'string' && canonicalUuidV4Pattern.test(value);
}

function isSafeFiniteNumber(value: number): boolean {
  return Number.isFinite(value) && !Number.isNaN(value) && Math.abs(value) <= Number.MAX_SAFE_INTEGER;
}

export const positiveIntId = z.union([z.number(), z.string().regex(positiveIntString)])
  .transform((value) => (typeof value === 'number' ? value : Number(value)))
  .refine((value) => Number.isInteger(value) && value > 0 && isSafeFiniteNumber(value), { message: 'Must be a positive integer' });

export const finiteAmount = z.union([z.number(), z.string().regex(numericString)])
  .transform((value) => (typeof value === 'number' ? value : Number(value)))
  .refine((value) => isSafeFiniteNumber(value), { message: 'Must be a finite number' });

export const validDate = z.union([z.date(), z.number(), z.string()])
  .transform((value, ctx) => {
    if (value instanceof Date) return value;
    if (typeof value === 'number') return new Date(value);
    const trimmed = value.trim();
    if (epochMsString.test(trimmed)) return new Date(Number(trimmed));
    const day = isoDatePrefix.exec(trimmed)?.[0];
    if (day && !isoCalendarDay.safeParse(day).success) {
      ctx.addIssue({ code: 'custom', message: 'Invalid date' });
      return z.NEVER;
    }
    return new Date(trimmed);
  })
  .refine((value) => Number.isFinite(value.getTime()) && Math.abs(value.getTime()) <= 8.64e15, { message: 'Invalid date' });

/**
 * A bounded, defaulted `limit` query parameter.
 *
 * `defaultValue` is always applied: an omitted `limit` must never reach a service as
 * `undefined`, where `...(limit ? { limit } : {})` would emit no LIMIT clause at all. A
 * non-positive default is rejected at schema construction time rather than silently
 * becoming "unbounded".
 */
export function boundedLimit(options: { defaultValue: number; max: number; min?: number }) {
  const min = options.min ?? 1;
  if (!Number.isInteger(options.defaultValue) || options.defaultValue < min || options.defaultValue > options.max) {
    throw new Error(
      `boundedLimit: defaultValue ${options.defaultValue} must be an integer within [${min}, ${options.max}]. `
      + 'A zero or out-of-range default previously resulted in an unbounded query.',
    );
  }
  return z.union([z.number(), z.string().regex(/^\d+$/)])
    .transform((value) => (typeof value === 'number' ? value : Number(value)))
    .refine((v) => Number.isInteger(v) && Number.isSafeInteger(v) && v >= min && v <= options.max, { message: `Must be between ${min} and ${options.max}` })
    .default(options.defaultValue);
}

/**
 * The name an uploaded import file had on the person's device. A longer one than the session keeps
 * is cut short there (`services/transaction-import/import-file-name.ts`), not refused; this bound
 * only keeps the request small.
 */
export const importFileNameInput = z.string().max(2048);

/**
 * The viewer's IANA time zone, sent where the API needs their calendar: a date range, so that a bank
 * booking (a date with no time) matches by the viewer's calendar day (`services/transaction/transaction-date-range.ts`),
 * and the days of a loan's repayments (`services/loan/loan-balance.ts`).
 */
export const viewerTimeZone = z.string().refine(isSupportedTimeZone, { message: 'timezone must be a valid IANA time zone name, e.g. Europe/Lisbon' }).optional();
