import type { Account } from '@entity/Account';
import { InternalServerError } from '@utils/errors';

/** The history an initial sync asks the bank for. */
export const FULL_HISTORY_WINDOW_DAYS = 365;

/**
 * The history a bank serves without fresh authentication, in days counting today. PSD2 guarantees
 * 90 days of history to a sync the user is not present for, and a bank may refuse anything longer
 * until the user authenticates again; aggregators publish no per-bank depth. One day less leaves a
 * margin for a bank that counts its 90 days in its own time zone, which can already be tomorrow late
 * in the UTC day. A bank that refuses a longer period is asked again for this one.
 */
export const SHORTENED_HISTORY_DAYS = 89;

/**
 * The scheduled sync's window: each account from its last transactions refresh
 * ({@link fetchWindowFor}), at least the last 5 days and at most the history a bank serves without
 * fresh authentication. Its last day is {@link SHORTENED_HISTORY_DAYS} counting today, which is that
 * many less one in the days back a window counts, so a catch-up never asks for a period the bank
 * would refuse: a refused request still spends one of the account's unattended calls.
 */
export const SCHEDULED_SYNC_WINDOW = { fetchWindowDays: 5, maxFetchWindowDays: SHORTENED_HISTORY_DAYS - 1 } as const;

/** Days before the last refresh a catch-up starts, so rows the bank booked late with an earlier date are still fetched. */
const CATCH_UP_OVERLAP_DAYS = 2;
const MS_PER_DAY = 24 * 60 * 60 * 1000;

/**
 * How far back to ask the bank for an account's transactions: `askedDays`, or the shorter window
 * the bank served the account after refusing a longer one (`Account.historyWindowDays`). An account
 * the bank never refused, or never served, keeps `askedDays`.
 */
export function historyWindowFor(account: Pick<Account, 'historyWindowDays'>, askedDays: number): number {
  const served = account.historyWindowDays;
  return served != null && Number.isInteger(served) && served > 0 && served < askedDays ? served : askedDays;
}

/**
 * How many days back a sync asks the bank for an account's transactions. Without `maxDays` it is a
 * fixed window of `minDays`, as an initial sync asks. With it, the sync catches the account up: from
 * its last successful transactions refresh, less {@link CATCH_UP_OVERLAP_DAYS}, counting a part day
 * as a whole one, at least `minDays` and at most `maxDays`; an account never refreshed asks for
 * `maxDays`. A refresh advances only when the bank answered the whole window and every row stored,
 * so the days of failed syncs stay inside the next window. Either is cut to the history the bank
 * serves the account ({@link historyWindowFor}).
 */
export function fetchWindowFor(account: Pick<Account, 'historyWindowDays' | 'transactionsRefreshedAt'>, window: { maxDays?: number; minDays: number }, now = new Date()): number {
  const maxDays = Math.max(window.minDays, window.maxDays ?? window.minDays);
  const refreshedAt = account.transactionsRefreshedAt ? new Date(account.transactionsRefreshedAt).getTime() : undefined;
  const sinceRefresh = refreshedAt === undefined || Number.isNaN(refreshedAt) ? maxDays : Math.ceil((now.getTime() - refreshedAt) / MS_PER_DAY) + CATCH_UP_OVERLAP_DAYS;
  return historyWindowFor(account, Math.min(maxDays, Math.max(window.minDays, sinceRefresh)));
}

/** How many syncs may ask a bank for a card's history before the account is left as it is. */
export const CARD_HISTORY_ATTEMPTS = 3;

/**
 * How many days back a sync should reach on a credit-card account whose rows may still carry the date
 * the bank booked them, from before the account was a card: the history a bank serves without fresh
 * authentication, or less when it served the account less. 0 once that is done, or given up on, and
 * on any other account.
 */
export function cardHistoryDays(account: Pick<Account, 'cardHistoryAttemptsLeft' | 'historyWindowDays'>, card: boolean): number {
  if (!card || (account.cardHistoryAttemptsLeft ?? CARD_HISTORY_ATTEMPTS) <= 0) return 0;
  return historyWindowFor(account, SCHEDULED_SYNC_WINDOW.maxFetchWindowDays);
}

/**
 * A provider's transaction history did not end within the pages it may read for one account: a
 * window too long to page through, or a continuation that never terminates. Our own guard, so it is
 * reported as our error; a catch-up asks again for the short window.
 */
export class TransactionPageLimitError extends InternalServerError {
  constructor(message: string) {
    super(message);
    this.name = 'TransactionPageLimitError';
  }
}

/**
 * The sync run's deadline passed while a provider was paging through an account's transactions.
 * The pages already read are dropped: the sync reconciles pendings and voids against the whole
 * window, which a part of it would misread. The account fails as one the deadline left unstarted.
 */
export class SyncDeadlineReachedError extends Error {
  constructor(message = 'The sync run reached its deadline while fetching transactions') {
    super(message);
    this.name = 'SyncDeadlineReachedError';
  }
}
