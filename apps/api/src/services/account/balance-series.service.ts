import type { FilterQuery } from '@mikro-orm/core';
import type { EntityManager } from '@mikro-orm/postgresql';
import { formatInTimeZone } from 'date-fns-tz';
import { type RawBuilder, sql } from 'kysely';

import { sqlQuery } from '@app/database/sql';
import { Account } from '@entity/Account';
import { Appuser } from '@entity/Appuser';
import { visibleAccountWhere } from '@service/account/account-access';
import { visibleAccountSql } from '@service/account/account-visibility-sql';
import { ACCOUNT_BALANCE_POPULATE, accountBalanceIn, loadAccountRates } from '@service/currency/account-balance';
import { loadRateTable, rateScope, type RateTable } from '@service/currency/exchange-rate';
import { notExpiredTransactionSql } from '@service/transaction/transaction-status';
import { NotFoundError } from '@utils/errors';
import { Money } from '@utils/money';

/**
 * The balance charts' daily series: one point per day of the viewer's calendar, the household's (or
 * one account's) balance summed in the viewer's currency. It is what the web and mobile charts used
 * to build from every row of the period, paged in a request at a time, now read from the stored
 * running balances in two queries.
 *
 * Each account counts on every day:
 *
 *   - at the running balance (`appuserCurrencyBalance`) of its last row of the balance chain on or
 *     before that day, in the chain's order (`balance-chain.service.ts`): booked rows, hidden ones
 *     included (hiding a row does not mean the money did not move), never a pending, expired or
 *     deleted one (a pending row has no running balance);
 *   - before its first row of the period, at the balance it opened the period with: the last row
 *     before the period, or else its first row's balance less that row's amount;
 *   - with no row at all, at its current balance throughout;
 *   - on today, at its current balance: the figure the accounts list shows and the Total balance
 *     header sums, so the line ends where the header does.
 *
 * Running balances are stored in the account owner's currency. For a viewer in that currency they
 * are read as they are; for another member they are converted at the rate in force at the close of
 * each day (as the net worth history does), and today's balance as `accountBalanceIn` converts it.
 * An account that cannot be valued (no current balance, or no rate for a day it needs) is left out
 * of every point and counted in `completeness`, so a line never jumps where a rate starts.
 *
 * A row's day is its own date when it is date-only (stored at UTC midnight) and the day of its
 * instant in the viewer's time zone otherwise (`transaction-date-range.ts`). The series runs from
 * the period's first day (without one, the first day any counted account has a row, or was opened)
 * to its last, never past today.
 *
 * The accounts are read through the ORM with explicit tenant and visibility conditions; the rows by
 * hand-written SQL that carries its own tenant, visibility and `deleted_at` predicates.
 */

/** The household's accounts, or one account (404 when the viewer cannot see it). */
export type BalanceSeriesScope = 'all-accounts' | { accountKey: number };

/** Who asks, for which accounts and which days. */
export interface BalanceSeriesRequest {
  /** Narrows the household's accounts to these; an account the viewer cannot see adds nothing. */
  accountKeys?: readonly number[];
  /** The period's first instant; its day on the viewer's calendar opens the series. */
  fromDate?: Date;
  /** Defaults to the current time. */
  now?: Date;
  scope: BalanceSeriesScope;
  tenantKey: number;
  /** IANA name of the viewer's time zone; UTC without one. */
  timeZone?: string;
  /** The period's last instant; the series ends on its day, or today if that is earlier. */
  toDate?: Date;
  viewerAppuserKey: number;
}

/** The response: the daily points in the viewer's currency and what they had to leave out. */
export interface BalanceSeries {
  completeness: BalanceSeriesCompleteness;
  currencyCode: string;
  /** One per day, oldest first; empty when no account can be counted. */
  points: BalanceSeriesPoint[];
}

/** One day of the line. */
export interface BalanceSeriesPoint {
  /** The sum of the counted accounts' balances at the end of the day. */
  balance: number;
  /** How much moved that day: the sum of the booked rows' amounts, each taken as positive. */
  dailyAmount: number;
  /** `YYYY-MM-DD` on the viewer's calendar. */
  date: string;
}

/** Which accounts the series could not count, for want of an exchange rate. */
export interface BalanceSeriesCompleteness {
  currencyCode: string;
  isComplete: boolean;
  unconvertedAccounts: number;
  /** The currencies of the accounts left out, sorted. */
  unconvertedCurrencies: string[];
}

/** One account's chain rows of one day, summed by the query. Amounts in the owner's currency. */
interface DayRow {
  account_key: number;
  /** The running balance after the day's last row. */
  closing: number | string;
  day: string;
  /** The running balance after the day's first row, and that row's amount. */
  first_amount: null | number | string;
  first_balance: number | string;
  moved: number | string;
}

/** A calendar day in milliseconds, for stepping through UTC midnights. */
const DAY_MS = 24 * 60 * 60 * 1000;

/** A runaway guard on the period: one point per day, so at most this many points. */
const MAX_SERIES_DAYS = 366 * 50;

/** The daily series for the request, as the module comment describes it. */
export async function getBalanceSeries(em: EntityManager, request: BalanceSeriesRequest): Promise<BalanceSeries> {
  const now = request.now ?? new Date();
  const timeZone = request.timeZone ?? 'UTC';
  const viewer = await em.findOne(Appuser, { appuserKey: request.viewerAppuserKey }, { populate: ['currencyKey'] });
  if (!viewer) throw new NotFoundError('User not found');
  const currencyCode = viewer.currencyKey.code;
  const scope = rateScope(request.tenantKey);

  const accounts = await loadSeriesAccounts(em, request);
  const currentRates = await loadAccountRates(em, accounts, currencyCode, now, scope);
  const current = new Map(accounts.map((account) => [account.accountKey, accountBalanceIn(account, currencyCode, currentRates, now)]));
  const unconverted = new Set(accounts.filter((account) => current.get(account.accountKey) == null));
  const valued = accounts.filter((account) => !unconverted.has(account));

  const today = calendarDay(now, timeZone);
  const lastDay = earlier(request.toDate ? calendarDay(request.toDate, timeZone) : today, today);
  const periodStart = request.fromDate ? clampSpan(earlier(calendarDay(request.fromDate, timeZone), lastDay), lastDay) : undefined;
  const window = { accountKeys: valued.map((account) => account.accountKey), lastDay, tenantKey: request.tenantKey, timeZone, viewerAppuserKey: request.viewerAppuserKey };
  const [dayRows, openings] = valued.length === 0
    ? [[], new Map<number, number | string>()]
    : await Promise.all([loadDayRows(em, { ...window, firstDay: periodStart }), periodStart ? loadOpenings(em, { ...window, firstDay: periodStart }) : new Map<number, number | string>()]);

  const rowsByAccount = new Map<number, DayRow[]>();
  for (const row of dayRows) rowsByAccount.set(row.account_key, [...(rowsByAccount.get(row.account_key) ?? []), row]);
  const firstDay = clampSpan(periodStart ?? earliestDay(valued, rowsByAccount, timeZone, lastDay), lastDay);
  const days = daysBetween(firstDay, lastDay);

  const foreign = valued.filter((account) => ownerCurrencyOf(account) !== currencyCode);
  const historyRates = foreign.length === 0
    ? null
    : await loadRateTable(em, foreign.map((account) => ({ from: ownerCurrencyOf(account) ?? '', to: currencyCode })), { from: utcMidnight(firstDay), to: endOfUtcDay(lastDay) }, scope);

  const lines: { balances: Money[]; moved: Money[] }[] = [];
  for (const account of valued) {
    const line = accountLine(account, {
      currencyCode,
      current: current.get(account.accountKey) ?? Money.of(0, currencyCode),
      days,
      historyRates,
      opening: openings.get(account.accountKey),
      rows: rowsByAccount.get(account.accountKey) ?? [],
      today,
    });
    if (line) lines.push(line);
    else unconverted.add(account);
  }

  const points = lines.length === 0
    ? []
    : days.map((date, index) => ({
        balance: Money.toNumber(Money.sum(lines.map((line) => line.balances[index] ?? Money.of(0, currencyCode)), currencyCode)),
        dailyAmount: Money.toNumber(Money.sum(lines.map((line) => line.moved[index] ?? Money.of(0, currencyCode)), currencyCode)),
        date,
      }));
  const unconvertedCurrencies = [...new Set([...unconverted].map((account) => (current.get(account.accountKey) == null ? account.currencyKey.code : ownerCurrencyOf(account) ?? account.currencyKey.code)))].sort();
  return {
    completeness: { currencyCode, isComplete: unconverted.size === 0, unconvertedAccounts: unconverted.size, unconvertedCurrencies },
    currencyCode,
    points,
  };
}

/** The accounts the series sums: the household's that the viewer sees, narrowed by the request. */
async function loadSeriesAccounts(em: EntityManager, request: BalanceSeriesRequest): Promise<Account[]> {
  const conditions: FilterQuery<Account>[] = [visibleAccountWhere(request.viewerAppuserKey), { deletedAt: null, tenantKey: { tenantKey: request.tenantKey } }];
  if (request.scope !== 'all-accounts') conditions.push({ accountKey: request.scope.accountKey });
  else if (request.accountKeys) conditions.push({ accountKey: { $in: [...request.accountKeys] } });
  const accounts = await em.find(Account, { $and: conditions }, { orderBy: { accountKey: 'asc' }, populate: [...ACCOUNT_BALANCE_POPULATE] });
  if (request.scope !== 'all-accounts' && accounts.length === 0) throw new NotFoundError('Account not found');
  return accounts;
}

/** What {@link accountLine} needs to draw one account. */
interface LineInput {
  currencyCode: string;
  /** The account's balance today, in the viewer's currency. */
  current: Money;
  days: readonly string[];
  historyRates: null | RateTable;
  /** The running balance before the period, from the last row before it. */
  opening: number | string | undefined;
  rows: readonly DayRow[];
  today: string;
}

/** One account's balance and movement on each day, in the viewer's currency; null when a day cannot be converted. */
function accountLine(account: Account, input: LineInput): null | { balances: Money[]; moved: Money[] } {
  const { currencyCode, current, days, historyRates, rows, today } = input;
  const zero = Money.of(0, currencyCode);
  const first = rows[0];
  // No row at all: the balance never moved, as far as the chain says.
  if (input.opening === undefined && !first) return { balances: days.map(() => current), moved: days.map(() => zero) };

  const ownerCurrency = ownerCurrencyOf(account);
  const convert = (amount: number | string, day: string): Money | null => {
    if (!ownerCurrency) return null;
    if (ownerCurrency === currencyCode) return Money.of(amount, currencyCode);
    const rate = historyRates?.rateOn(ownerCurrency, currencyCode, endOfUtcDay(day));
    return rate == null ? null : Money.convert(Money.of(amount, ownerCurrency), { rate, to: currencyCode });
  };

  const byDay = new Map(rows.map((row) => [row.day, row]));
  const chainCurrency = ownerCurrency ?? currencyCode;
  let running: Money = input.opening !== undefined ? Money.of(input.opening, chainCurrency) : Money.subtract(Money.of(first?.first_balance, chainCurrency), Money.of(first?.first_amount, chainCurrency));
  // Rows before the first day (an "All time" cut short by the span guard) still set where it opens.
  for (const row of rows) if (days[0] !== undefined && row.day < days[0]) running = Money.of(row.closing, chainCurrency);
  const balances: Money[] = [];
  const moved: Money[] = [];
  for (const day of days) {
    const row = byDay.get(day);
    if (row) running = Money.of(row.closing, running.currency);
    const balance = day === today ? current : convert(running.amount.toString(), day);
    const amount = row ? convert(row.moved, day) : zero;
    if (!balance || !amount) return null;
    balances.push(balance);
    moved.push(amount);
  }
  return { balances, moved };
}

/** The accounts and days a query reads rows for. */
interface RowWindow {
  accountKeys: number[];
  /** Without it, every row up to `lastDay`. */
  firstDay?: string;
  lastDay: string;
  tenantKey: number;
  timeZone: string;
  viewerAppuserKey: number;
}

/**
 * The accounts' chain rows, each with its day on the viewer's calendar, as a subquery. The instant
 * bounds are a day wider than the days asked for on each side (no time zone is further than that
 * from UTC), for the date index; callers keep the exact days.
 */
function chainRowsSql(window: RowWindow, bounds: { after?: string; before: string }): RawBuilder<unknown> {
  const lower = bounds.after ? sql`and t.transaction_date >= ${new Date(utcMidnight(bounds.after).getTime() - DAY_MS)}` : sql``;
  const upper = new Date(utcMidnight(bounds.before).getTime() + 2 * DAY_MS);
  return sql`(
    select t.account_key, t.transaction_date, t.transaction_key, t.appuser_currency_balance, t.appuser_settlement_amount,
      (case when t.transaction_date = date_trunc('day', t.transaction_date, 'UTC') then (t.transaction_date at time zone 'UTC')::date
        else (t.transaction_date at time zone ${window.timeZone})::date end) as day
    from "transaction" t
    join "account" a on a.account_key = t.account_key
    where t.tenant_key = ${window.tenantKey}
      and a.tenant_key = ${window.tenantKey}
      and a.deleted_at is null
      and ${sql.raw(visibleAccountSql('a', window.viewerAppuserKey))}
      and t.account_key = any(${window.accountKeys}::int[])
      and t.deleted_at is null
      and t.appuser_currency_balance is not null
      and ${sql.raw(notExpiredTransactionSql('t'))}
      and t.transaction_date < ${upper}
      ${lower}
  ) r`;
}

/** Per account and day of the window: the closing balance, the first row's balance and amount, and how much moved. */
async function loadDayRows(em: EntityManager, window: RowWindow): Promise<DayRow[]> {
  const fromFirstDay = window.firstDay ? sql`and r.day >= ${window.firstDay}::date` : sql``;
  const { rows } = await sql<DayRow>`
    select r.account_key, r.day::text as day,
      (array_agg(r.appuser_currency_balance order by r.transaction_date desc, r.transaction_key desc))[1] as closing,
      (array_agg(r.appuser_currency_balance order by r.transaction_date, r.transaction_key))[1] as first_balance,
      (array_agg(r.appuser_settlement_amount order by r.transaction_date, r.transaction_key))[1] as first_amount,
      sum(abs(coalesce(r.appuser_settlement_amount, 0))) as moved
    from ${chainRowsSql(window, { after: window.firstDay, before: window.lastDay })}
    where r.day <= ${window.lastDay}::date ${fromFirstDay}
    group by r.account_key, r.day
    order by r.day`.execute(sqlQuery(em));
  return rows;
}

/** Each account's running balance before the window's first day: its last chain row before it. */
async function loadOpenings(em: EntityManager, window: RowWindow & { firstDay: string }): Promise<Map<number, number | string>> {
  const { rows } = await sql<{ account_key: number; balance: number | string }>`
    select distinct on (r.account_key) r.account_key, r.appuser_currency_balance as balance
    from ${chainRowsSql(window, { before: window.firstDay })}
    where r.day < ${window.firstDay}::date
    order by r.account_key, r.transaction_date desc, r.transaction_key desc`.execute(sqlQuery(em));
  return new Map(rows.map((row) => [row.account_key, row.balance]));
}

/** Without a period start: the first day a counted account has a row, or was opened when it has none. */
function earliestDay(accounts: readonly Account[], rowsByAccount: ReadonlyMap<number, readonly DayRow[]>, timeZone: string, lastDay: string): string {
  let earliest = lastDay;
  for (const account of accounts) {
    const day = rowsByAccount.get(account.accountKey)?.[0]?.day ?? calendarDay(account.createdAt, timeZone);
    earliest = earlier(day, earliest);
  }
  return earliest;
}

/** The currency running balances are stored in: the account owner's. */
function ownerCurrencyOf(account: Account): string | undefined {
  return account.accountOwnerAppuserKey?.currencyKey.code;
}

/** The `YYYY-MM-DD` an instant falls on in `timeZone`. */
function calendarDay(instant: Date, timeZone: string): string {
  return formatInTimeZone(instant, timeZone, 'yyyy-MM-dd');
}

/** The earlier of two `YYYY-MM-DD` days. */
function earlier(a: string, b: string): string {
  return a < b ? a : b;
}

/** A `YYYY-MM-DD` day as its UTC midnight. */
function utcMidnight(day: string): Date {
  return new Date(`${day}T00:00:00.000Z`);
}

/** The last instant of a calendar day read in UTC: the rate in force at its close. */
function endOfUtcDay(day: string): Date {
  return new Date(utcMidnight(day).getTime() + DAY_MS - 1);
}

/** `firstDay`, or the earliest day the span guard allows before `lastDay`. */
function clampSpan(firstDay: string, lastDay: string): string {
  const earliest = new Date(utcMidnight(lastDay).getTime() - (MAX_SERIES_DAYS - 1) * DAY_MS).toISOString().slice(0, 10);
  return firstDay < earliest ? earliest : firstDay;
}

/** Every `YYYY-MM-DD` from `firstDay` to `lastDay`, both included. */
function daysBetween(firstDay: string, lastDay: string): string[] {
  const days: string[] = [];
  for (let time = utcMidnight(firstDay).getTime(); time <= utcMidnight(lastDay).getTime(); time += DAY_MS) days.push(new Date(time).toISOString().slice(0, 10));
  return days;
}
