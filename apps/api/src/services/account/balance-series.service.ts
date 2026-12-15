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
import { accountAppuserTail } from '@service/transaction/balance-chain.service';
import { postedTransactionSql } from '@service/transaction/transaction-status';
import { NotFoundError } from '@utils/errors';
import { Money } from '@utils/money';

/**
 * The balance charts' daily series: one point per day of the viewer's calendar, the household's (or
 * one account's) balance summed in the viewer's currency. It is what the web and mobile charts used
 * to build from every row of the period, paged in a request at a time, now read from the stored
 * balances and amounts in one query.
 *
 * Each account counts on every day at its balance by the end of that day: its current balance in
 * its owner's currency (`appuserCurrencyBalance`, the figure the accounts list shows and the Total
 * balance header sums) less the amounts of its balance chain's rows after that day
 * (`balance-chain.service.ts`), so the line always ends where the header does. Chain rows are the
 * posted ones, hidden ones included (hiding a row does not mean the money did not move), never a
 * pending, expired or deleted one; a row stored before amounts were converted counts at its
 * settlement amount, as the chain counts it. An account with no row counts at its current balance
 * throughout.
 *
 * Balances are stored in the account owner's currency. For a viewer in that currency they are read
 * as they are; for another member they are converted at the rate in force at the close of each day
 * (as the net worth history does), and today's balance as `accountBalanceIn` converts it. An account
 * with no current balance in the viewer's currency is left out of every point; one is left out of
 * the days before a row with no converted amount, and of the days with no rate into the viewer's
 * currency. Either way it is counted in `completeness`.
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
  const window: ChainWindow = { accountKeys: valued.map((account) => account.accountKey), firstDay: periodStart, tenantKey: request.tenantKey, timeZone, viewerAppuserKey: request.viewerAppuserKey };
  const chainDays = valued.length === 0 ? [] : await loadChainDays(em, window);

  const daysByAccount = new Map<number, ChainDay[]>();
  for (const day of chainDays) {
    const list = daysByAccount.get(day.account_key);
    if (list) list.push(day);
    else daysByAccount.set(day.account_key, [day]);
  }
  const firstDay = clampSpan(periodStart ?? earliestDay(valued, daysByAccount, timeZone, lastDay), lastDay);
  const days = daysBetween(firstDay, lastDay);

  const foreign = valued.filter((account) => ownerCurrencyOf(account) !== currencyCode);
  const historyRates = foreign.length === 0
    ? null
    : await loadRateTable(em, foreign.map((account) => ({ from: ownerCurrencyOf(account) ?? '', to: currencyCode })), { from: utcMidnight(firstDay), to: endOfUtcDay(lastDay) }, scope);

  // Each account left out of a day, by the currency that stopped it: its own for a missing amount or
  // balance, the owner's for a missing rate into the viewer's currency.
  const missingCurrency = new Map<Account, string>([...unconverted].map((account) => [account, account.currencyKey.code]));
  const lines = valued.map((account) => {
    const line = accountLine(account, {
      chainDays: daysByAccount.get(account.accountKey) ?? [],
      currencyCode,
      current: current.get(account.accountKey) ?? Money.of(0, currencyCode),
      days,
      historyRates,
      today,
    });
    if (line.missing) missingCurrency.set(account, line.missing === 'rate' ? ownerCurrencyOf(account) ?? account.currencyKey.code : account.currencyKey.code);
    return line;
  });

  const zero = Money.of(0, currencyCode);
  const counted = (value: Money | null): value is Money => value !== null;
  const points = lines.every((line) => line.balances.every((value) => value === null))
    ? []
    : days.map((date, index) => ({
        balance: Money.toNumber(Money.sum(lines.map((line) => line.balances[index] ?? null).filter(counted), currencyCode)),
        dailyAmount: Money.toNumber(Money.sum(lines.map((line) => line.moved[index] ?? zero), currencyCode)),
        date,
      }));
  const unconvertedCurrencies = [...new Set(missingCurrency.values())].sort();
  return {
    completeness: { currencyCode, isComplete: missingCurrency.size === 0, unconvertedAccounts: missingCurrency.size, unconvertedCurrencies },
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
  /** The account's chain rows summed per day of the viewer's calendar, oldest day first. */
  chainDays: readonly ChainDay[];
  currencyCode: string;
  /** The account's balance today, in the viewer's currency. */
  current: Money;
  days: readonly string[];
  historyRates: null | RateTable;
  today: string;
}

/** One account's balance (null on a day it cannot be valued) and movement on each day, in the viewer's currency. */
interface AccountLine {
  balances: (Money | null)[];
  /** Why a day was left out, when one was: a row's amount (or the balance) unknown, or no rate that day. */
  missing: 'amount' | 'rate' | null;
  moved: Money[];
}

/**
 * One account's balance and movement on each day of the series, in the viewer's currency.
 *
 * The balance at the end of a day is the account's current balance in its owner's currency (the
 * figure the accounts list shows) less the amounts of its chain rows after that day by the viewer's
 * calendar. Reading each day's last stored running balance instead would be wrong where the calendar
 * and the chain's order disagree: west of UTC, a timed row late on the 9th sorts after a date-only
 * booking of the 10th, and the balance stored after it includes that booking. Counting back from
 * the current balance, a row with no converted amount leaves only the days before it unknown, and
 * the line always ends on the list's figure.
 */
function accountLine(account: Account, input: LineInput): AccountLine {
  const { chainDays, currencyCode, current, days, historyRates, today } = input;
  const zero = Money.of(0, currencyCode);
  const ownerCurrency = ownerCurrencyOf(account);
  const tail = accountAppuserTail(account);
  let missing: AccountLine['missing'] = null;
  const convert = (amount: Money, day: string): Money | null => {
    if (ownerCurrency === currencyCode) return Money.of(amount.amount, currencyCode);
    const rate = ownerCurrency ? historyRates?.rateOn(ownerCurrency, currencyCode, endOfUtcDay(day)) : null;
    if (rate == null) {
      missing ??= 'rate';
      return null;
    }
    return Money.convert(amount, { rate, to: currencyCode });
  };

  // Walk the days newest first, taking off each day's rows once the walk passes it.
  const byDay = new Map(chainDays.map((day) => [day.day, day]));
  const lastDay = days.at(-1);
  let after = Money.of(0, ownerCurrency ?? currencyCode);
  let unknownAfter = false;
  for (const day of chainDays) {
    if (lastDay === undefined || day.day <= lastDay) continue;
    after = Money.add(after, Money.of(day.net, after.currency));
    unknownAfter ||= day.unknown;
  }
  const balances: (Money | null)[] = Array.from({ length: days.length }, () => null);
  const moved: Money[] = days.map(() => zero);
  for (let index = days.length - 1; index >= 0; index -= 1) {
    const date = days[index] ?? '';
    const day = byDay.get(date);
    if (day) moved[index] = convert(Money.of(day.moved, after.currency), date) ?? zero;
    if (date === today) balances[index] = current;
    else if (tail == null || !ownerCurrency || unknownAfter) missing ??= 'amount';
    else balances[index] = convert(Money.subtract(Money.of(tail, ownerCurrency), after), date);
    if (day) {
      after = Money.add(after, Money.of(day.net, after.currency));
      unknownAfter ||= day.unknown;
    }
  }
  return { balances, missing, moved };
}

/** The accounts and days a query reads rows for. */
export interface ChainWindow {
  accountKeys: readonly number[];
  /** The period's first day; without it, every row from the account's first. */
  firstDay?: string;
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

/**
 * Per account and day of the viewer's calendar, the chain rows from the window's start (a day
 * before its first day, see {@link windowStart}) on, those after today too: their sum, their sum
 * taken as positive, and whether one has no amount. Only accounts the viewer can see in the
 * household.
 */
export async function loadChainDays(em: EntityManager, window: ChainWindow): Promise<ChainDay[]> {
  const start = windowStart(window);
  const { rows } = await sql<ChainDay>`
    select r.account_key, r.day::text as day, sum(r.amount) as net, sum(abs(r.amount)) as moved, bool_or(r.amount is null) as unknown
    from (
      select t.account_key, ${CHAIN_AMOUNT_SQL} as amount,
        (case when t.transaction_date = date_trunc('day', t.transaction_date, 'UTC') then (t.transaction_date at time zone 'UTC')::date
          else (t.transaction_date at time zone ${window.timeZone})::date end) as day
      from "transaction" t
      where ${chainMemberSql(window)}
        ${start ? sql`and t.transaction_date >= ${start}` : sql``}
    ) r
    group by r.account_key, r.day
    order by r.day`.execute(sqlQuery(em));
  return rows;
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
