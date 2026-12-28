import type { FilterQuery } from '@mikro-orm/core';

import type { Transaction } from '@entity/Transaction';

/**
 * The two dates of a transaction a bank sent.
 *
 * `transactionDate` is the transaction's date everywhere a person sees it: the list, budgets, reports,
 * running balances, loans and rates. It is the bank's until a person chooses one, or matches a
 * transaction they typed with the bank's; the bank's is then kept in `bankTransactionDate`, which is
 * null the rest of the time. The two may be the same day: a purchase typed on its day stays on it when
 * the bank posts it later.
 *
 * What the bank says is recognised, compared and measured by the bank's date only: finding a stored
 * payment and its pending copy, expiring a pending one, correcting a card's dates, finding what a
 * file import already holds, the history kept from GoCardless, the statement a card purchase is billed on
 * and the balance check. All of them read it from here, so a date a person chose never makes the
 * next sync store a payment twice.
 */

/** How far a person may move a transaction from the bank's date, in days either way. */
export const OWN_DATE_LIMIT_DAYS = 31;

const MS_PER_DAY = 24 * 60 * 60 * 1000;

type Dated = Pick<Transaction, 'bankTransactionDate' | 'transactionDate'>;

/** The bank's date of a transaction; its only date when no person chose another. */
export function bankDateOf(row: Dated): Date | undefined {
  return row.bankTransactionDate ?? row.transactionDate;
}

/** Whether a person chose this transaction's date in place of the bank's. */
export function hasOwnDate(row: Dated): boolean {
  return row.bankTransactionDate != null;
}

/** {@link bankDateOf} as SQL. `alias` is the transaction's, a code literal. */
export function bankDateSql(alias: string): string {
  return `coalesce(${alias}.bank_transaction_date, ${alias}.transaction_date)`;
}

/**
 * The rows whose bank's date is in `range`. Two conditions rather than a `coalesce`, so the rows with
 * one date still come through the index on it. Under `$and`, so a query keeps its own `$or`.
 */
export function bankDatedIn(range: { $gte?: Date; $lt?: Date; $lte?: Date }): { $and: FilterQuery<Transaction>[] } {
  return { $and: [{ $or: [{ bankTransactionDate: null, transactionDate: range }, { bankTransactionDate: range }] }] };
}

/** Why a person may not date a transaction the bank dated `bankDate` on `date`, or null when they may. */
export function ownDateRefusal(date: Date, bankDate: Date, now: Date = new Date()): 'future' | 'too_far' | null {
  if (Math.abs(utcDay(date) - utcDay(bankDate)) > OWN_DATE_LIMIT_DAYS) return 'too_far';
  return utcDay(date) > latestDay(now) ? 'future' : null;
}

/** Whether two dates are the same calendar day, the bank's time of day aside. */
export function isSameDay(a: Date, b: Date): boolean {
  return utcDay(a) === utcDay(b);
}

function utcDay(date: Date): number {
  return Math.floor(date.getTime() / MS_PER_DAY);
}

/** Today where it is furthest ahead (UTC+14): a person's own day may have started before the server's. */
function latestDay(now: Date): number {
  return Math.floor((now.getTime() + 14 * 60 * 60 * 1000) / MS_PER_DAY);
}
