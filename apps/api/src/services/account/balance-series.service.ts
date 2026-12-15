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
import { postedTransactionSql } from '@service/transaction/transaction-status';
import { NotFoundError } from '@utils/errors';
import { Money } from '@utils/money';

/**
 * The balance charts' daily series: one point per day of the viewer's calendar, the household's (or
 * one account's) balance summed in the viewer's currency. It is what the web and mobile charts used
 * to build from every row of the period, paged in a request at a time, now read from the stored
 * running balances in two queries.
 *
 * Each account counts on every day at its balance by the end of that day: one stored running
 * balance (`appuserCurrencyBalance`) as an anchor, the last of its balance chain before the period
 * (`balance-chain.service.ts`), plus the amounts of its chain rows up to that day. Chain rows are
 * the posted ones, hidden ones included (hiding a row does not mean the money did not move), never
 * a pending, expired or deleted one. Without a row before the period the anchor is the account's
 * first row's balance less that row's amount. An account with no row at all counts at its current
 * balance throughout. Today it counts at its current balance: the figure the accounts list shows
 * and the Total balance header sums, so the line ends where the header does.
 *
 * Running balances are stored in the account owner's currency. For a viewer in that currency they
 * are read as they are; for another member they are converted at the rate in force at the close of
 * each day (as the net worth history does), and today's balance as `accountBalanceIn` converts it.
 * An account that cannot be valued (no current balance, a chain row with no converted amount, or no
 * rate for a day it needs) is left out of every point and counted in `completeness`, so a line never
 * jumps where a rate starts.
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

/** Where an account's chain starts for the series, in the owner's currency (see {@link loadChainAnchors}). */
export interface ChainAnchor {
  account_key: number;
  /** The running balance of the last chain row before the window; null when it has none or none known. */
  anchor_balance: null | number | string;
  /** Whether the account has a chain row before the window. */
  anchored: boolean;
  /** The first chain row at or after the window's start: its running balance and its amount. */
  first_amount: null | number | string;
  first_balance: null | number | string;
}

/** One account's chain rows of one day, summed by the query. Amounts in the owner's currency. */
export interface ChainDay {
  account_key: number;
  day: string;
  /** The day's rows taken as positive, summed: the chart's bar. */
  moved: number | string;
  /** The day's rows summed: how far the balance moved. */
  net: number | string;
  /** A row with no amount in the owner's currency: from there the balance is unknown. */
  unknown: boolean;
}

/** A calendar day in milliseconds, for stepping through UTC midnights. */
const DAY_MS = 24 * 60 * 60 * 1000;

/** A runaway guard on the period: one point per day, so at most 30 years of points. */
const MAX_SERIES_DAYS = 366 * 30;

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
  const window: ChainWindow = { accountKeys: valued.map((account) => account.accountKey), firstDay: periodStart, lastDay, tenantKey: request.tenantKey, timeZone, viewerAppuserKey: request.viewerAppuserKey };
  const [chainDays, anchors] = valued.length === 0 ? [[], []] : await Promise.all([loadChainDays(em, window), loadChainAnchors(em, window)]);

  const daysByAccount = new Map<number, ChainDay[]>();
  for (const day of chainDays) {
    const list = daysByAccount.get(day.account_key);
    if (list) list.push(day);
    else daysByAccount.set(day.account_key, [day]);
  }
  const anchorByAccount = new Map(anchors.map((anchor) => [anchor.account_key, anchor]));
  const firstDay = clampSpan(periodStart ?? earliestDay(valued, daysByAccount, timeZone, lastDay), lastDay);
  const days = daysBetween(firstDay, lastDay);

  const foreign = valued.filter((account) => ownerCurrencyOf(account) !== currencyCode);
  const historyRates = foreign.length === 0
    ? null
    : await loadRateTable(em, foreign.map((account) => ({ from: ownerCurrencyOf(account) ?? '', to: currencyCode })), { from: utcMidnight(firstDay), to: endOfUtcDay(lastDay) }, scope);

  const lines: { balances: Money[]; moved: Money[] }[] = [];
  for (const account of valued) {
    const line = accountLine(account, {
      anchor: anchorByAccount.get(account.accountKey),
      chainDays: daysByAccount.get(account.accountKey) ?? [],
      currencyCode,
      current: current.get(account.accountKey) ?? Money.of(0, currencyCode),
      days,
      historyRates,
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
  anchor: ChainAnchor | undefined;
  /** The account's chain rows summed per day, oldest day first. */
  chainDays: readonly ChainDay[];
  currencyCode: string;
  /** The account's balance today, in the viewer's currency. */
  current: Money;
  days: readonly string[];
  historyRates: null | RateTable;
  today: string;
}

/**
 * One account's balance and movement on each day, in the viewer's currency; null when its balance
 * is unknown on a day (a row with no converted amount, an anchor with no balance) or a day cannot
 * be converted.
 *
 * The balance at the end of a day is one stored running balance (the anchor) plus the amounts of
 * every row on or before that day by the viewer's calendar. Reading each day's last stored balance
 * instead would be wrong where the calendar and the chain's order disagree: west of UTC, a timed
 * row late on the 9th sorts after a date-only booking of the 10th in the chain, and the stored
 * balance after it includes that booking.
 */
function accountLine(account: Account, input: LineInput): null | { balances: Money[]; moved: Money[] } {
  const { anchor, chainDays, currencyCode, current, days, historyRates, today } = input;
  const zero = Money.of(0, currencyCode);
  // No chain row at all: the balance never moved, as far as the chain says.
  if (!anchor) return { balances: days.map(() => current), moved: days.map(() => zero) };
  if (chainDays.some((day) => day.unknown)) return null;

  const ownerCurrency = ownerCurrencyOf(account);
  if (!ownerCurrency) return null;
  const convert = (amount: Money, day: string): Money | null => {
    if (ownerCurrency === currencyCode) return Money.of(amount.amount, currencyCode);
    const rate = historyRates?.rateOn(ownerCurrency, currencyCode, endOfUtcDay(day));
    return rate == null ? null : Money.convert(amount, { rate, to: currencyCode });
  };

  let running: Money;
  if (anchor.anchored) {
    if (anchor.anchor_balance == null) return null;
    running = Money.of(anchor.anchor_balance, ownerCurrency);
  } else {
    // The balance before the account's first row ever.
    if (anchor.first_balance == null || anchor.first_amount == null) return null;
    running = Money.subtract(Money.of(anchor.first_balance, ownerCurrency), Money.of(anchor.first_amount, ownerCurrency));
  }

  const byDay = new Map(chainDays.map((day) => [day.day, day]));
  // Rows before the first day (the day before the period, or an "All time" cut short by the span
  // guard) set where it opens.
  for (const day of chainDays) if (days[0] !== undefined && day.day < days[0]) running = Money.add(running, Money.of(day.net, ownerCurrency));
  const balances: Money[] = [];
  const moved: Money[] = [];
  for (const date of days) {
    const day = byDay.get(date);
    if (day) running = Money.add(running, Money.of(day.net, ownerCurrency));
    const balance = date === today ? current : convert(running, date);
    const amount = day ? convert(Money.of(day.moved, ownerCurrency), date) : zero;
    if (!balance || !amount) return null;
    balances.push(balance);
    moved.push(amount);
  }
  return { balances, moved };
}

/** The accounts and days a query reads rows for. */
export interface ChainWindow {
  accountKeys: readonly number[];
  /** The period's first day; without it, every row from the account's first. */
  firstDay?: string;
  lastDay: string;
  tenantKey: number;
  timeZone: string;
  viewerAppuserKey: number;
}

/**
 * The first instant a window reads rows from: a day before its first day's UTC midnight, since no
 * time zone is further than that from UTC. Every row before it falls before the first day for any
 * viewer. Null for a window with no first day.
 */
function windowStart(window: ChainWindow): Date | null {
  return window.firstDay ? new Date(utcMidnight(window.firstDay).getTime() - DAY_MS) : null;
}

/**
 * SQL: the transaction aliased `t` is a member of the balance chain (`balance-chain.service.ts`) of
 * an account in the window the viewer can see in this household: live, dated, posted (neither
 * pending nor expired; hidden rows count), on a live account of the household that is visible to
 * the viewer. Hand-written queries skip the tenant filter, so the predicates are all here.
 */
function chainMemberSql(window: ChainWindow): RawBuilder<unknown> {
  return sql`t.tenant_key = ${window.tenantKey}
    and t.account_key = any(${[...window.accountKeys]}::int[])
    and t.deleted_at is null
    and t.transaction_date is not null
    and ${sql.raw(postedTransactionSql('t'))}
    and exists (select 1 from "account" member_account where member_account.account_key = t.account_key
      and member_account.tenant_key = ${window.tenantKey} and member_account.deleted_at is null
      and ${sql.raw(visibleAccountSql('member_account', window.viewerAppuserKey))})`;
}

/** SQL: the amount the row aliased `t` adds to the owner-currency balance (`chainAppuserAmount`). */
const CHAIN_AMOUNT_SQL = sql.raw('coalesce(t.appuser_settlement_amount, case when t.fx_status is null then t.settlement_amount end)');

/** SQL: the owner-currency running balance stored on the row aliased `t` (`storedAppuserBalance`). */
const CHAIN_BALANCE_SQL = sql.raw('coalesce(t.appuser_currency_balance, case when t.fx_status is null then t.balance end)');

/**
 * Per account and day of the viewer's calendar, the chain rows from the window's start (a day
 * before its first day, see {@link windowStart}) to its last day: their sum, their sum taken as
 * positive, and whether one has no amount. Only accounts the viewer can see in the household.
 */
export async function loadChainDays(em: EntityManager, window: ChainWindow): Promise<ChainDay[]> {
  const start = windowStart(window);
  const upper = new Date(utcMidnight(window.lastDay).getTime() + 2 * DAY_MS);
  const { rows } = await sql<ChainDay>`
    select r.account_key, r.day::text as day, sum(r.amount) as net, sum(abs(r.amount)) as moved, bool_or(r.amount is null) as unknown
    from (
      select t.account_key, ${CHAIN_AMOUNT_SQL} as amount,
        (case when t.transaction_date = date_trunc('day', t.transaction_date, 'UTC') then (t.transaction_date at time zone 'UTC')::date
          else (t.transaction_date at time zone ${window.timeZone})::date end) as day
      from "transaction" t
      where ${chainMemberSql(window)}
        and t.transaction_date < ${upper}
        ${start ? sql`and t.transaction_date >= ${start}` : sql``}
    ) r
    where r.day <= ${window.lastDay}::date
    group by r.account_key, r.day
    order by r.day`.execute(sqlQuery(em));
  return rows;
}

/**
 * Where each account's chain starts for the window: the running balance of its last chain row
 * before the window's start, read through the date index one row per account; else its first chain
 * row from the start on, whose balance less its amount is what the account held before it. Only
 * accounts the viewer can see in the household, and only those with a chain row at all.
 */
export async function loadChainAnchors(em: EntityManager, window: ChainWindow): Promise<ChainAnchor[]> {
  const start = windowStart(window);
  const { rows } = await sql<ChainAnchor & { anchor_key: null | number; first_key: null | number }>`
    select a.account_key, before.transaction_key as anchor_key, before.balance as anchor_balance,
      first_row.transaction_key as first_key, first_row.balance as first_balance, first_row.amount as first_amount
    from "account" a
    left join lateral (
      select t.transaction_key, ${CHAIN_BALANCE_SQL} as balance
      from "transaction" t
      where t.account_key = a.account_key and ${chainMemberSql(window)}
        and ${start ? sql`t.transaction_date < ${start}` : sql`false`}
      order by t.transaction_date desc, t.transaction_key desc
      limit 1
    ) before on true
    left join lateral (
      select t.transaction_key, ${CHAIN_BALANCE_SQL} as balance, ${CHAIN_AMOUNT_SQL} as amount
      from "transaction" t
      where t.account_key = a.account_key and ${chainMemberSql(window)}
        ${start ? sql`and t.transaction_date >= ${start}` : sql``}
      order by t.transaction_date, t.transaction_key
      limit 1
    ) first_row on true
    where a.account_key = any(${[...window.accountKeys]}::int[])
      and a.tenant_key = ${window.tenantKey}
      and a.deleted_at is null
      and ${sql.raw(visibleAccountSql('a', window.viewerAppuserKey))}
      and (before.transaction_key is not null or first_row.transaction_key is not null)`.execute(sqlQuery(em));
  return rows.map(({ anchor_key: anchorKey, first_key: _firstKey, ...anchor }) => ({ ...anchor, anchored: anchorKey != null }));
}

/** Without a period start: the first day a counted account has a row, or was opened when it has none. */
function earliestDay(accounts: readonly Account[], daysByAccount: ReadonlyMap<number, readonly ChainDay[]>, timeZone: string, lastDay: string): string {
  let earliest = lastDay;
  for (const account of accounts) {
    const day = daysByAccount.get(account.accountKey)?.[0]?.day ?? calendarDay(account.createdAt, timeZone);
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
