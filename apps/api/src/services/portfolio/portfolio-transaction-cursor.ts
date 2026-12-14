/**
 * The keyset cursor of the portfolio transaction lists (`listPortfolioTransactions`):
 * `<epochMs>_<transactionKey>` of a page's last row, newest first. Opaque to clients. Kept free of
 * the service's dependencies so the request validator can refuse a cursor the list cannot read.
 */
import type { FilterQuery } from '@mikro-orm/core';

import type { FinancialTransaction } from '@entity/FinancialTransaction';

/** `<epochMs>_<transactionKey>` of the last row on a page (before 1970 the time is negative). Opaque to clients. */
export function encodePortfolioTransactionCursor(transaction: Pick<FinancialTransaction, 'transactionDate' | 'transactionKey'>): null | string {
  const date = transaction.transactionDate;
  return date ? `${date.getTime()}_${transaction.transactionKey}` : null;
}

/** The furthest a JavaScript `Date` reaches from 1970, either way, in milliseconds. */
const MAX_DATE_MS = 8.64e15;

/** A cursor's time and key, or null when it is absent or malformed (a time no `Date` can hold included). */
export function parsePortfolioTransactionCursor(cursor: string | undefined): null | { key: number; time: number } {
  const [rawTime, rawKey] = cursor?.split('_') ?? [];
  const time = Number(rawTime);
  const key = Number(rawKey);
  return cursor && Number.isSafeInteger(time) && Math.abs(time) <= MAX_DATE_MS && Number.isSafeInteger(key) ? { key, time } : null;
}

/** The time a cursor names: the upper end of the page it asks for. */
export function cursorTime(cursor: string | undefined): Date | undefined {
  const parsed = parsePortfolioTransactionCursor(cursor);
  return parsed ? new Date(parsed.time) : undefined;
}

/**
 * The keyset predicate for `(transactionDate DESC, transactionKey DESC)`: strictly older, or the
 * same instant with a smaller key. An absent or malformed cursor yields none: the first page.
 */
export function decodePortfolioTransactionCursor(cursor: string | undefined): FilterQuery<FinancialTransaction> | null {
  const parsed = parsePortfolioTransactionCursor(cursor);
  if (!parsed) return null;
  const at = new Date(parsed.time);
  return { $or: [{ transactionDate: { $lt: at } }, { transactionDate: at, transactionKey: { $lt: parsed.key } }] };
}

/** A page spans `[its last row's date, the cursor's date)`; the first page has no upper end and the last no lower one. */
export function isWithinPage(date: Date, before: Date | undefined, from: Date | undefined): boolean {
  return (!before || date < before) && (!from || date >= from);
}
