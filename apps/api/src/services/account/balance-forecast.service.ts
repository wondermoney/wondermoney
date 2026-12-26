import type { EntityManager } from '@mikro-orm/postgresql';
import { currencyDecimals } from '@wondermoney/shared';

import { Account } from '@entity/Account';
import { RecurringSeries } from '@entity/RecurringSeries';
import { visibleAccountWhere } from '@service/account/account-access';
import { loadRateTable, rateScope } from '@service/currency/exchange-rate';
import { loadUpcomingInstallments } from '@service/installment/installment-plan.service';
import { recurringLookbackStart } from '@service/recurring/recurring-next-date';
import { buildRecurringSchedule, expectedDateSettledBy, type RecurringScheduleSeries } from '@service/recurring/recurring-schedule';
import { loadPaidRecurringOccurrences, type PaidRecurringOccurrence, RECURRING_MATCH_MARGIN_MS } from '@service/recurring/recurring-schedule.service';
import { RecurringAmountType, RecurringSeriesStatus } from '@service/recurring/recurring-types';
import { loadUnsettledPendingBills } from '@service/recurring/unsettled-pending-bills.service';
import { big, convertMoney, displayScale, sumMoney, toNumber } from '@utils/money';

const DAY_MS = 86_400_000;

/** The forecast window the endpoint accepts, in whole days. */
export const MIN_BALANCE_FORECAST_DAYS = 30;
export const MAX_BALANCE_FORECAST_DAYS = 90;

/** One day of a projected balance, in the series' own currency. */
export interface BalanceForecastPoint {
  /** `YYYY-MM-DD`, UTC. */
  balance: number;
  date: string;
}

/** A recurring occurrence the forecast applied. A projection, never a transaction. */
export interface BalanceForecastOccurrence {
  /** Null for a series with no account: it counts toward the household total only. */
  accountKey: null | number;
  /** A positive magnitude, as the recurring series stores it. */
  amount: number;
  currency: string;
  /** `YYYY-MM-DD`, UTC. */
  date: string;
  name: string;
  seriesKey: number;
}

/**
 * An upcoming installment of a card purchase the forecast applied: a projection from the plan's
 * schedule (`services/installment/`), never a transaction. A positive magnitude, charged to its card.
 */
export interface BalanceForecastInstallment {
  accountKey: number;
  amount: number;
  currency: string;
  /** `YYYY-MM-DD`, UTC. */
  date: string;
  installmentCount: number;
  installmentNumber: number;
  installmentPlanKey: number;
  name: string;
}

/** A daily balance series and its lowest point. */
export interface BalanceForecast {
  accounts: BalanceForecastAccountSeries[];
  days: number;
  /** `YYYY-MM-DD`, UTC. */
  from: string;
  /**
   * One series per currency, so a mixed-currency household is never summed into a number that
   * means nothing. A series with no account counts here only.
   */
  totals: BalanceForecastSeries[];
  /** The single total when every included account and series is in one currency; null otherwise. */
  total: BalanceForecastSeries | null;
}

export interface BalanceForecastAccountSeries extends BalanceForecastSeries {
  accountKey: number;
}

export interface BalanceForecastRequest {
  /** Only these accounts (privacy-scoped); absent means every account the caller can see. */
  accountKeys?: number[];
  /** Whole days, `MIN_BALANCE_FORECAST_DAYS`..`MAX_BALANCE_FORECAST_DAYS`. */
  days: number;
  /** The first day of the series. Defaults to today (UTC). */
  from?: Date;
  tenantKey: number;
  viewerAppuserKey: number;
}

export interface BalanceForecastSeries {
  /** False when an occurrence could not be placed honestly (no amount, or a currency mismatch). */
  complete: boolean;
  currency: string;
  lowPoint: BalanceForecastPoint | null;
  /** The balance the series starts from, or null when it cannot be computed. */
  openingBalance: null | number;
  points: BalanceForecastPoint[];
  projected: BalanceForecastOccurrence[];
  /** Upcoming card installments the series applied, next to the recurring `projected` ones. */
  projectedInstallments: BalanceForecastInstallment[];
}

export interface ForecastAccountInput {
  accountKey: number;
  balance: null | number;
  currency: string;
}

export interface ForecastInstallmentInput {
  accountKey: number;
  amount: number;
  currency: string;
  date: Date;
  installmentCount: number;
  installmentNumber: number;
  installmentPlanKey: number;
  name: string;
}

export interface ForecastOccurrenceInput {
  accountKey: null | number;
  amount: null | number;
  currency: null | string;
  date: Date;
  name: string;
  seriesKey: number;
}

export interface ProjectBalanceForecastInput {
  accounts: ForecastAccountInput[];
  days: number;
  from: Date;
  /** Upcoming installments of card purchases, each on its card. */
  installments?: ForecastInstallmentInput[];
  occurrences: ForecastOccurrenceInput[];
}

/**
 * The projected balance of the household's accounts for the next `days` days.
 *
 * Starts from each account's current balance and applies the expected recurring occurrences from
 * today on, and the upcoming installments of card purchases (a paid installment is a posted
 * transaction, already in the balance). An occurrence already matched to a real transaction is dropped by
 * `buildRecurringSchedule`, so a bill paid early never counts twice. A variable bill uses its
 * average amount and a fixed one its expected amount, in its account's currency (`loadBillValues`).
 * A bill whose payment is pending is still to be paid while the account's balance is known to leave
 * that payment out (`loadUnsettledPendingBills`), at the pending amount. Each account's series stays in its own
 * currency; the household total is reported per currency and only collapsed to one figure when every
 * account and series shares it.
 *
 * Accounts are read with an explicit tenant and privacy predicate, so another household's account,
 * or the other member's private one, is never part of the caller's forecast.
 */
export async function forecastBalances(em: EntityManager, request: BalanceForecastRequest): Promise<BalanceForecast> {
  assertForecastDays(request.days);
  const from = startOfUtcDay(request.from ?? new Date());
  const to = new Date(from.getTime() + (request.days - 1) * DAY_MS);

  const accounts = await em.find(
    Account,
    {
      $and: [
        { tenantKey: { tenantKey: request.tenantKey } },
        visibleAccountWhere(request.viewerAppuserKey),
        ...(request.accountKeys && request.accountKeys.length > 0 ? [{ accountKey: { $in: request.accountKeys } }] : []),
      ],
      closed: false,
      deletedAt: null,
    },
    { orderBy: { accountKey: 'asc' }, populate: ['currencyKey'] },
  );

  // Series on a visible account, plus the household-level ones with no account. Restricting the
  // account relation to the accounts just read is the privacy predicate: a series on the other
  // member's private account is absent because that account is.
  const series = await em.find(
    RecurringSeries,
    {
      $or: [{ accountKey: null }, { accountKey: { $in: accounts } }],
      deletedAt: null,
      status: RecurringSeriesStatus.confirmed,
      tenantKey: { tenantKey: request.tenantKey },
    },
    { populate: ['accountKey.currencyKey', 'currencyKey'] },
  );

  // Far enough back to value a bill from its charges, and past the window's ends to match them.
  const occurrences = await loadPaidRecurringOccurrences(em, series, {
    from: recurringLookbackStart(from),
    to: new Date(to.getTime() + RECURRING_MATCH_MARGIN_MS),
  });
  const valueOf = await loadBillValues(em, { from, occurrences, series, tenantKey: request.tenantKey });

  const seriesByKey = new Map(series.map((item) => [item.recurringSeriesKey, item]));
  const entries = buildRecurringSchedule(
    series.map((item) => scheduleSeries(item)),
    occurrences,
    { amountFor: forecastOccurrenceAmount, from, to, today: from },
  );

  // Only what is still to come: a paid occurrence is already in the current balance.
  const projected = entries
    .filter((entry) => entry.status === 'due' || entry.status === 'projected')
    .map((entry): ForecastOccurrenceInput => ({
      accountKey: seriesByKey.get(entry.seriesKey)?.accountKey?.accountKey ?? null,
      ...(valueOf.get(entry.seriesKey) ?? { amount: null, currency: entry.currency }),
      date: entry.date,
      name: entry.name,
      seriesKey: entry.seriesKey,
    }));

  // Except a pending payment the balance doesn't count yet: it settles its cycle above, and still
  // has to come off, on the day the bill was expected or today when that has passed.
  const accountByKey = new Map(accounts.map((account) => [account.accountKey, account]));
  for (const payment of await loadUnsettledPendingBills(em, { accounts, occurrences, series, tenantKey: request.tenantKey, today: from })) {
    const item = seriesByKey.get(payment.seriesKey);
    const account = payment.accountKey === null ? undefined : accountByKey.get(payment.accountKey);
    if (!item || !account) continue;
    const expected = expectedDateSettledBy(scheduleSeries(item), payment.date) ?? startOfUtcDay(payment.date);
    projected.push({
      accountKey: account.accountKey,
      ...(payment.accountAmount === null
        ? (valueOf.get(payment.seriesKey) ?? { amount: null, currency: null })
        : { amount: payment.accountAmount, currency: account.currencyKey.code }),
      date: expected < from ? from : expected,
      name: item.displayName,
      seriesKey: item.recurringSeriesKey,
    });
  }

  // A card's upcoming installments, on the accounts just read (the same privacy predicate).
  const installments = accounts.length === 0
    ? []
    : (await loadUpcomingInstallments(em, { accountKeys: accounts.map((account) => account.accountKey), from, tenantKey: request.tenantKey, to }))
        .filter((installment) => !installment.paid);

  return projectBalanceForecast({
    accounts: accounts.map((account) => ({
      accountKey: account.accountKey,
      balance: account.balance ?? null,
      currency: account.currencyKey.code,
    })),
    days: request.days,
    from,
    installments,
    occurrences: projected,
  });
}

/**
 * What each bill takes from its account, in the account's currency.
 *
 * Detection stores a bill in its owner's currency, so on an account in another one the amount is read
 * from the bill's own charges, by the rule detection summarises them with: the latest of a fixed
 * bill, the average of a variable one. With no charge in the account's currency the stored amount is
 * converted at the latest rate, and with no rate it keeps its own currency, which the projection
 * leaves out and reports as incomplete.
 */
async function loadBillValues(
  em: EntityManager,
  { from, occurrences, series, tenantKey }: { from: Date; occurrences: PaidRecurringOccurrence[]; series: RecurringSeries[]; tenantKey: number },
): Promise<Map<number, Pick<ForecastOccurrenceInput, 'amount' | 'currency'>>> {
  const charges = new Map<number, number[]>();
  for (const { accountAmount, seriesKey } of occurrences) {
    if (accountAmount !== null) charges.set(seriesKey, [...(charges.get(seriesKey) ?? []), accountAmount]);
  }
  const bills = series.map((item) => {
    const amount = forecastOccurrenceAmount(item);
    const currency = item.currencyKey?.code ?? null;
    const accountCurrency = item.accountKey?.currencyKey.code ?? currency;
    return { accountCurrency, amount, currency, foreign: currency !== null && accountCurrency !== currency, item };
  });
  const pairs = bills.flatMap(({ accountCurrency, currency, foreign, item }) =>
    foreign && currency && accountCurrency && !charges.has(item.recurringSeriesKey) ? [{ from: currency, to: accountCurrency }] : []);
  const rates = pairs.length > 0 ? await loadRateTable(em, pairs, { from, to: from }, rateScope(tenantKey)) : null;

  return new Map(bills.map(({ accountCurrency, amount, currency, foreign, item }) => {
    const key = item.recurringSeriesKey;
    if (!foreign || !currency || !accountCurrency) return [key, { amount, currency }];
    const charged = charges.get(key);
    if (charged) {
      const value = item.amountType === RecurringAmountType.variable ? toNumber(big(sumMoney(charged)).div(charged.length)) : charged.at(-1);
      return [key, { amount: value ?? null, currency: accountCurrency }];
    }
    const rate = rates?.rateOn(currency, accountCurrency, from) ?? null;
    return [key, amount === null || rate === null ? { amount, currency } : { amount: convertMoney(amount, rate), currency: accountCurrency }];
  }));
}

/** The forecast rule: a variable bill's average, a fixed bill's expected amount. */
export function forecastOccurrenceAmount(series: Pick<RecurringScheduleSeries, 'amountType' | 'averageAmount' | 'expectedAmount'>): null | number {
  const amount = series.amountType === RecurringAmountType.variable
    ? (series.averageAmount ?? series.expectedAmount)
    : (series.expectedAmount ?? series.averageAmount);
  return amount ?? null;
}

/**
 * The pure projection: daily balances per account and per currency, and each series' lowest point.
 *
 * An occurrence dated before the window is applied on its first day (still outstanding); one after
 * the window is outside the forecast. An occurrence that carries no amount, or a currency that
 * cannot be attributed honestly, is left out and marks its series incomplete rather than being
 * counted at face value.
 */
export function projectBalanceForecast(input: ProjectBalanceForecastInput): BalanceForecast {
  assertForecastDays(input.days);
  const from = startOfUtcDay(input.from);
  const dayKeys = Array.from({ length: input.days }, (_, offset) => isoDay(new Date(from.getTime() + offset * DAY_MS)));
  const dayIndex = new Map(dayKeys.map((key, index) => [key, index]));
  const windowStart = from.getTime();
  const accountByKey = new Map(input.accounts.map((account) => [account.accountKey, account]));
  const accountCurrencies = new Set(input.accounts.map((account) => account.currency));
  const onlyAccountCurrency = accountCurrencies.size === 1 ? ([...accountCurrencies][0] ?? null) : null;
  const skippedAccounts = new Set<number>();
  const skippedUnassignedCurrencies = new Set<null | string>();

  interface ResolvedOccurrence {
    accountKey: null | number;
    amount: number;
    currency: string;
    date: Date;
    name: string;
    seriesKey: number;
  }

  // An installment is on its card, in the card's currency; one on an account outside the forecast, or
  // in another currency, cannot be placed honestly and is left out.
  const installments = (input.installments ?? []).filter((installment) => accountByKey.get(installment.accountKey)?.currency === installment.currency && Number.isFinite(installment.amount));

  const resolved: ResolvedOccurrence[] = [];
  for (const occurrence of input.occurrences) {
    const account = occurrence.accountKey == null ? undefined : accountByKey.get(occurrence.accountKey);
    // An account-attached series belongs to its account's currency. A different one is a data
    // anomaly: leave it out rather than add a foreign amount to the account's balance.
    const currency = account
      ? (occurrence.currency == null || occurrence.currency === account.currency ? account.currency : null)
      : (occurrence.currency ?? onlyAccountCurrency);
    if (currency == null || occurrence.amount == null || !Number.isFinite(occurrence.amount)) {
      if (occurrence.accountKey != null) skippedAccounts.add(occurrence.accountKey);
      else skippedUnassignedCurrencies.add(currency);
      continue;
    }
    resolved.push({
      accountKey: occurrence.accountKey ?? null,
      amount: occurrence.amount,
      currency,
      date: occurrence.date,
      name: occurrence.name,
      seriesKey: occurrence.seriesKey,
    });
  }

  const accounts = input.accounts.map((account): BalanceForecastAccountSeries => {
    const own = resolved.filter((occurrence) => occurrence.accountKey === account.accountKey);
    const series = buildSeries({
      complete: account.balance != null && !skippedAccounts.has(account.accountKey),
      currency: account.currency,
      dayIndex,
      dayKeys,
      installments: installments.filter((installment) => installment.accountKey === account.accountKey),
      occurrences: own,
      openingBalance: account.balance,
      windowStart,
    });
    return { accountKey: account.accountKey, ...series };
  });

  const currencies = new Set<string>();
  for (const account of input.accounts) currencies.add(account.currency);
  for (const occurrence of resolved) currencies.add(occurrence.currency);
  for (const currency of skippedUnassignedCurrencies) {
    if (currency != null) currencies.add(currency);
  }

  const totals = [...currencies].sort().map((currency): BalanceForecastSeries => {
    const accountsInCurrency = input.accounts.filter((account) => account.currency === currency);
    const openingBalance = accountsInCurrency.length === 0
      ? 0
      : accountsInCurrency.every((account) => account.balance != null)
        ? accountsInCurrency.reduce((sum, account) => sum.plus(big(account.balance)), big(0)).toNumber()
        : null;
    const complete =
      openingBalance != null
      && !skippedUnassignedCurrencies.has(null)
      && !skippedUnassignedCurrencies.has(currency)
      && !accountsInCurrency.some((account) => skippedAccounts.has(account.accountKey));
    const relevant = resolved.filter((occurrence) => occurrence.currency === currency);
    const relevantInstallments = installments.filter((installment) => installment.currency === currency);
    return buildSeries({ complete, currency, dayIndex, dayKeys, installments: relevantInstallments, occurrences: relevant, openingBalance, windowStart });
  });

  return {
    accounts,
    days: input.days,
    from: isoDay(from),
    total: totals.length === 1 ? (totals[0] ?? null) : null,
    totals,
  };
}

function assertForecastDays(days: number): void {
  if (!Number.isInteger(days) || days < MIN_BALANCE_FORECAST_DAYS || days > MAX_BALANCE_FORECAST_DAYS) {
    throw new RangeError(`A balance forecast covers ${MIN_BALANCE_FORECAST_DAYS} to ${MAX_BALANCE_FORECAST_DAYS} days`);
  }
}

function buildSeries(input: {
  complete: boolean;
  currency: string;
  dayIndex: Map<string, number>;
  dayKeys: string[];
  installments: ForecastInstallmentInput[];
  occurrences: { accountKey: null | number; amount: number; currency: string; date: Date; name: string; seriesKey: number }[];
  openingBalance: null | number;
  windowStart: number;
}): BalanceForecastSeries {
  if (input.openingBalance == null) {
    return {
      complete: false,
      currency: input.currency,
      lowPoint: null,
      openingBalance: null,
      points: [],
      projected: [],
      projectedInstallments: [],
    };
  }

  const decimals = currencyDecimals(input.currency);
  const amountsByDay = new Map<number, ReturnType<typeof big>>();
  const addAmount = (index: number, amount: number) => {
    amountsByDay.set(index, (amountsByDay.get(index) ?? big(0)).plus(big(amount)));
  };
  const projected: BalanceForecastOccurrence[] = [];
  for (const occurrence of input.occurrences) {
    const key = isoDay(occurrence.date);
    const index = input.dayIndex.get(key) ?? (occurrence.date.getTime() < input.windowStart ? 0 : -1);
    if (index < 0 || index >= input.dayKeys.length) continue;
    addAmount(index, occurrence.amount);
    projected.push({
      accountKey: occurrence.accountKey,
      amount: toNumber(occurrence.amount, decimals),
      currency: occurrence.currency,
      date: key,
      name: occurrence.name,
      seriesKey: occurrence.seriesKey,
    });
  }

  const projectedInstallments: BalanceForecastInstallment[] = [];
  for (const installment of input.installments) {
    const key = isoDay(installment.date);
    const index = input.dayIndex.get(key);
    if (index === undefined) continue;
    addAmount(index, installment.amount);
    projectedInstallments.push({
      accountKey: installment.accountKey,
      amount: toNumber(installment.amount, displayScale(installment.currency)),
      currency: installment.currency,
      date: key,
      installmentCount: installment.installmentCount,
      installmentNumber: installment.installmentNumber,
      installmentPlanKey: installment.installmentPlanKey,
      name: installment.name,
    });
  }

  let balance = big(input.openingBalance);
  const points = input.dayKeys.map((date, index) => {
    balance = balance.minus(amountsByDay.get(index) ?? 0);
    return { balance: toNumber(balance, decimals), date };
  });
  const lowPoint = points.reduce<BalanceForecastPoint | null>(
    (lowest, point) => (lowest == null || point.balance < lowest.balance ? point : lowest),
    null,
  );

  projected.sort((left, right) => left.date.localeCompare(right.date) || left.name.localeCompare(right.name) || left.seriesKey - right.seriesKey);
  projectedInstallments.sort((left, right) => left.date.localeCompare(right.date) || left.installmentPlanKey - right.installmentPlanKey || left.installmentNumber - right.installmentNumber);
  return {
    complete: input.complete,
    currency: input.currency,
    lowPoint,
    openingBalance: toNumber(input.openingBalance, decimals),
    points,
    projected,
    projectedInstallments,
  };
}

function isoDay(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function scheduleSeries(series: RecurringSeries): RecurringScheduleSeries {
  return {
    amountType: series.amountType,
    averageAmount: series.averageAmount,
    cadence: series.cadence,
    currency: series.currencyKey?.code ?? null,
    displayName: series.displayName,
    expectedAmount: series.expectedAmount,
    expectedAmountMax: series.expectedAmountMax,
    firstSeenAt: series.firstSeenAt,
    lastSeenAt: series.lastSeenAt,
    nextExpectedAt: series.nextExpectedAt,
    recurringSeriesKey: series.recurringSeriesKey,
  };
}

function startOfUtcDay(date: Date): Date {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
}
