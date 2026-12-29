import { formatInTimeZone } from 'date-fns-tz';

import { BankWait, type Transaction } from '@entity/Transaction';

import { daysSince, DEFAULT_PENDING_GRACE_DAYS } from './pending-expiry.service';
import { transactionCalendarDay } from './transaction-date-range';

/**
 * Entries a person typed that the bank has not sent yet.
 *
 * An entry typed by hand, or read from a receipt, on a bank-connected account waits for the bank for
 * `DEFAULT_PENDING_GRACE_DAYS` days from its date, as a pending payment does. Meanwhile it is one of the
 * entries of the account's expected balance (`bank-wait.service.ts`) and none of its running balances.
 * Afterwards it counts in neither, marked as not sent by the bank, until it is matched with the bank's
 * copy or a person says that the bank's balance already has it.
 *
 * Only what somebody decided is stored (`Transaction.bankWait`). What the passing of time makes of an
 * unanswered entry is worked out here from its date, so no job has to run for it to change.
 *
 * What no day changes, whether a row is one of the running balances, comes as a function and as SQL
 * ({@link hasRunningBalance}, {@link runningBalanceSql}): change the two together.
 */

/**
 * How an entry stands with the bank's balance on a given day:
 *
 * - `upcoming`: dated after that day. It counts from its date on.
 * - `waiting`: counted in the expected balance.
 * - `not_sent`: the bank did not send it in time.
 * - `in_balance`: a person said the bank's balance has it, or imported a statement that shows it.
 */
export type BankWaitState = 'in_balance' | 'not_sent' | 'upcoming' | 'waiting';

/** The day to read an entry on: the viewer's own when their time zone is known, else the UTC one. */
export interface BankWaitDay {
  now: Date;
  timeZone?: string;
}

/** Null for a row that never waits, which is most of them. */
export function bankWaitStateOf(row: Pick<Transaction, 'bankWait' | 'transactionDate'>, { now, timeZone = 'UTC' }: BankWaitDay): BankWaitState | null {
  if (row.bankWait === BankWait.IN_BALANCE) return 'in_balance';
  if (row.bankWait !== BankWait.UNANSWERED || !row.transactionDate) return null;
  const midnightOf = (day: string) => new Date(`${day}T00:00:00.000Z`);
  const days = daysSince(midnightOf(transactionCalendarDay(row.transactionDate, timeZone)), midnightOf(formatInTimeZone(now, timeZone, 'yyyy-MM-dd')));
  if (days < 0) return 'upcoming';
  return days < DEFAULT_PENDING_GRACE_DAYS ? 'waiting' : 'not_sent';
}

/** Whether the row is one of its account's running balances as far as the bank's balance goes. */
export function hasRunningBalance(row: Pick<Transaction, 'bankWait'>): boolean {
  return row.bankWait !== BankWait.UNANSWERED;
}

/** {@link hasRunningBalance} as SQL. `alias` is the transaction's, a code literal. */
export function runningBalanceSql(alias: string): string {
  return `(${alias}.bank_wait is null or ${alias}.bank_wait <> '${BankWait.UNANSWERED}')`;
}
