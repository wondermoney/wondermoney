import { localCalendarDay } from "@/lib/utils/transaction-date";

import type { MatchTransaction } from "../api/account/useTransactionMatch";
import type { Transaction } from "../api/account/useTransactions";

/**
 * A person's own date on a transaction the bank sent. Mirrors the API's limit: at most this many days
 * from the bank's date, either way, and never in the future.
 */
export const OWN_DATE_LIMIT_DAYS = 31;

const today = () => localCalendarDay(new Date());

/** The calendar day `days` after `day`, both `YYYY-MM-DD`. */
function addDays(day: string, days: number): string {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

/** The bank's day of a row that has one beside its own date, or could have. */
export function bankDayOf(
  transaction: Pick<
    Transaction,
    "bankTransactionDate" | "ownDateEditable" | "transactionDate"
  >,
): string | undefined {
  return transaction.ownDateEditable
    ? localCalendarDay(
        transaction.bankTransactionDate ?? transaction.transactionDate,
      )
    : undefined;
}

/** The first and last day a row the bank dated `bankDay` may be given. */
export function ownDateRange(bankDay: string): { max: string; min: string } {
  const last = addDays(bankDay, OWN_DATE_LIMIT_DAYS);
  return {
    max: last < today() ? last : today(),
    min: addDays(bankDay, -OWN_DATE_LIMIT_DAYS),
  };
}

/** Why `day` can't be the date of a row the bank dated `bankDay`; its own day always can. */
export function ownDateRefusal(
  day: string,
  bankDay: string,
): "future" | "too-far" | null {
  if (day === bankDay) return null;
  if (
    day < addDays(bankDay, -OWN_DATE_LIMIT_DAYS) ||
    day > addDays(bankDay, OWN_DATE_LIMIT_DAYS)
  )
    return "too-far";
  return day > today() ? "future" : null;
}

/**
 * The date an entry has once matched with the bank's transaction: the one typed, when a person could
 * choose it beside the bank's own date; otherwise, and for an imported entry, the one the bank's
 * transaction shows, which may be a date a person chose for it.
 */
export function dateAfterMatch(
  entered: Pick<
    Transaction,
    | "bankTransactionDate"
    | "dateEditable"
    | "ownDateEditable"
    | "transactionDate"
  >,
  bank: Pick<MatchTransaction, "bankTransactionDate" | "transactionDate">,
): string | null {
  const bankDate = bank.bankTransactionDate ?? bank.transactionDate;
  const typed = entered.dateEditable || entered.bankTransactionDate != null;
  // An API that knows of no own date (it sends no `ownDateEditable`) always takes the bank's.
  if (!typed || entered.ownDateEditable === undefined || !bankDate)
    return bank.transactionDate;
  return ownDateRefusal(
    localCalendarDay(entered.transactionDate),
    localCalendarDay(bankDate),
  )
    ? bank.transactionDate
    : entered.transactionDate;
}
