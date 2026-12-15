/**
 * The keyset cursor of the portfolio transaction lists (`listPortfolioTransactions`):
 * `<epochMs>_<transactionKey>` or `undated_<transactionKey>` of a page's last row. Opaque to clients. Kept free of
 * the service's dependencies so the request validator can refuse a cursor the list cannot read.
 */
import type { FilterQuery } from '@mikro-orm/core';

import type { FinancialTransaction } from '@entity/FinancialTransaction';

export function encodePortfolioTransactionCursor(transaction: Pick<FinancialTransaction, 'transactionDate' | 'transactionKey'>): string {
  return `${transaction.transactionDate?.getTime() ?? 'undated'}_${transaction.transactionKey}`;
}

/** The furthest a JavaScript `Date` reaches from 1970, either way, in milliseconds. */
const MAX_DATE_MS = 8.64e15;

export const PORTFOLIO_TRANSACTION_CURSOR_PATTERN = /^(undated|-?\d+)_(\d+)$/;

interface PortfolioTransactionCursor {
  key: number;
  time: null | number;
}

/** A cursor's time and key, or null when the cursor is absent or malformed. */
export function parsePortfolioTransactionCursor(cursor: string | undefined): null | PortfolioTransactionCursor {
  const [, rawTime, rawKey] = PORTFOLIO_TRANSACTION_CURSOR_PATTERN.exec(cursor ?? '') ?? [];
  const key = Number(rawKey);
  if (!Number.isSafeInteger(key) || key < 1) return null;
  if (rawTime === 'undated') return { key, time: null };
  const time = Number(rawTime);
  return Number.isSafeInteger(time) && Math.abs(time) <= MAX_DATE_MS ? { key, time } : null;
}

/** The keyset predicate for dated rows newest first, then undated rows, with ties in key order. */
export function portfolioTransactionCursorWhere(cursor: PortfolioTransactionCursor): FilterQuery<FinancialTransaction> {
  if (cursor.time === null) return { transactionDate: null, transactionKey: { $lt: cursor.key } };
  const at = new Date(cursor.time);
  return { $or: [{ transactionDate: { $lt: at } }, { transactionDate: at, transactionKey: { $lt: cursor.key } }] };
}

/** A page spans `[its last row's date, the cursor's date)`; the first page has no upper end and the last no lower one. */
export function isWithinPage(date: Date, before: Date | undefined, from: Date | undefined): boolean {
  return (!before || date < before) && (!from || date >= from);
}
