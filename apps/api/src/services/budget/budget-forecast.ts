import type Big from 'big.js';

import { expandRecurringSchedule, type RecurringScheduleSeries } from '@service/recurring/recurring-schedule';
import { big, toNumber } from '@utils/money';

/** One budget category in one month of the forecast window. */
export interface ForecastRowInput {
  /** The month's own adjustment (`BudgetTemplateCategory.adjustment`), 0 for none. Counted with rollover on. */
  adjustment: number;
  /** The row's monthly plan (its amount spread by its recurrency, as the budget month shows it). */
  budgeted: number;
  /** Current month only: what rollover carries in, as the budget month shows it. */
  carriedIn?: number;
  /** Current month only: false when that carry rests on spending that could not be converted. */
  carriedInComplete?: boolean;
  categoryKey: number;
  /** What recurring items are expected to take from the category, from today to the month's end. */
  projected: number;
  /** False when a recurring item had no rate into the budget's currency and is left out of `projected`. */
  projectedComplete: boolean;
  rolloverEnabled: boolean;
  /** Current month only: what the category has spent so far, as the budget month shows it. */
  spent?: number;
  /** Current month only: false when some of that spending could not be converted. */
  spentComplete?: boolean;
}

/**
 * One month of the window. The first is the current month (its rows carry `spent` and
 * `carriedIn`); every later one is in the future, consecutive with the one before.
 */
export interface ForecastMonth {
  /** The adjustments set for the month, net. Never part of `carriedIn` or `budgeted`. */
  adjustment: number;
  /** `budgeted + carriedIn + adjustment`: what the month may spend. */
  available: number;
  budgeted: number;
  /**
   * What rollover carries in. In the current month the carry the budget month shows; later, a
   * projection: what the month before is expected to leave (money set aside, until it is used), or
   * to overspend (negative, when the budget carries overspend).
   */
  carriedIn: number;
  /** False when some spending, carry or recurring item behind the month could not be converted. */
  complete: boolean;
  /**
   * What the month is expected to spend: per category, its plan or what it has available, whichever
   * is lower, or more where spending so far plus the upcoming recurring items exceed that. Never
   * below zero.
   */
  expectedSpend: number;
  /** What the budget plans to put into goals (`budget-goals.service.ts`): 0 when it doesn't count them. Never spending. */
  goals: number;
  income: number;
  /** `current` has actual spending so far; `future` is projected only. */
  kind: 'current' | 'future';
  month: number;
  /** `income - expectedSpend - goals`. */
  net: number;
  /** What recurring items are expected to take in the rest of the month. A projection, never actual. */
  projectedSpend: number;
  /** Actual spending so far in the current month; null for a future month, which has none. */
  spent: null | number;
  year: number;
}

export interface ForecastMonthInput {
  /** The month's planned goal contributions. */
  goals: number;
  /** False when a goal had no rate into the budget's currency and is left out of `goals`. */
  goalsComplete: boolean;
  /** The budget's planned income for the month. */
  income: number;
  month: number;
  rows: ForecastRowInput[];
  year: number;
}

interface CategoryState {
  available: Big;
  expected: Big;
  incomplete: boolean;
  rolloverEnabled: boolean;
}

/**
 * The forecast of a budget over a window of months starting at the current one.
 *
 * Per category, a month may spend `available = budgeted + carry + adjustment` and is expected to spend
 * `max(min(budgeted, available), spent + projected, 0)`: its plan, or less where a carried overspend
 * or an adjustment took money out of it, unless what it has spent plus what recurring items will take
 * is already more. Money set aside (a surplus carried in, a starting balance) is not expected to be
 * spent: it stays in its category until something uses it. A carry into a future month follows the rollover rule
 * (`budget-rollover.ts`: both months have rollover on) applied to that expectation:
 *
 *   carry(n) = available(n-1) - expected(n-1)
 *
 * which is the money still set aside, or a projected overspend (carried only when the budget carries
 * overspend). Net is the month's planned income less its expected spending and what is planned for
 * goals.
 */
export function computeForecast(months: readonly ForecastMonthInput[], options: { carryOverspend: boolean }): ForecastMonth[] {
  let previous = new Map<number, CategoryState>();
  return months.map((input, index) => {
    const isCurrent = index === 0;
    const states = new Map<number, CategoryState>();
    let budgeted = big(0);
    let carriedIn = big(0);
    let adjusted = big(0);
    let available = big(0);
    let expected = big(0);
    let projected = big(0);
    let spent = big(0);
    let complete = input.goalsComplete;

    for (const row of input.rows) {
      let carry = big(0);
      let incomplete = !row.projectedComplete;
      if (isCurrent) {
        if (row.rolloverEnabled) carry = big(row.carriedIn);
        incomplete ||= row.spentComplete === false || (row.rolloverEnabled && row.carriedInComplete === false);
      } else {
        const before = previous.get(row.categoryKey);
        if (row.rolloverEnabled && before?.rolloverEnabled) {
          carry = before.available.minus(before.expected);
          if (!options.carryOverspend && carry.lt(0)) carry = big(0);
          incomplete ||= before.incomplete;
        }
      }
      const adjustment = big(row.rolloverEnabled ? row.adjustment : 0);
      const rowAvailable = big(row.budgeted).plus(carry).plus(adjustment);
      const committed = big(isCurrent ? row.spent : 0).plus(row.projected);
      const plannedSpend = rowAvailable.lt(row.budgeted) ? rowAvailable : big(row.budgeted);
      const rowExpected = maxOf(plannedSpend, committed, big(0));
      states.set(row.categoryKey, { available: rowAvailable, expected: rowExpected, incomplete, rolloverEnabled: row.rolloverEnabled });

      budgeted = budgeted.plus(row.budgeted);
      carriedIn = carriedIn.plus(carry);
      adjusted = adjusted.plus(adjustment);
      available = available.plus(rowAvailable);
      expected = expected.plus(rowExpected);
      projected = projected.plus(row.projected);
      if (isCurrent) spent = spent.plus(big(row.spent));
      if (incomplete) complete = false;
    }

    previous = states;
    return {
      adjustment: toNumber(adjusted),
      available: toNumber(available),
      budgeted: toNumber(budgeted),
      carriedIn: toNumber(carriedIn),
      complete,
      expectedSpend: toNumber(expected),
      goals: toNumber(input.goals),
      income: toNumber(input.income),
      kind: isCurrent ? 'current' : 'future',
      month: input.month,
      net: toNumber(big(input.income).minus(expected).minus(input.goals)),
      projectedSpend: toNumber(projected),
      spent: isCurrent ? toNumber(spent) : null,
      year: input.year,
    };
  });
}

function maxOf(...values: Big[]): Big {
  return values.reduce((largest, value) => (value.gt(largest) ? value : largest));
}

/** What projecting a recurring item needs to know about it. */
export type ProjectableSeries = Pick<RecurringScheduleSeries, 'cadence' | 'firstSeenAt' | 'lastSeenAt' | 'nextExpectedAt'>;

/**
 * The dates a recurring item is expected on inside `window` (UTC days, both ends included),
 * stepping from its next expected date by its cadence. A monthly, quarterly or yearly step keeps
 * the day of the month, or the month's last day when it is shorter. Dates before `window.from`
 * (an overdue item) and on or before the day it was last seen are skipped: those either happened,
 * and are in the actual spending, or were missed.
 */
export function projectOccurrences(series: ProjectableSeries, window: { from: Date; to: Date }): Date[] {
  if (!series.nextExpectedAt) return [];
  const afterLastSeen = series.lastSeenAt ? utcDay(series.lastSeenAt).getTime() + DAY_MS : -Infinity;
  const from = Math.max(utcDay(window.from).getTime(), utcDay(series.nextExpectedAt).getTime(), afterLastSeen);
  return expandRecurringSchedule(series, new Date(from), window.to);
}

const DAY_MS = 86_400_000;

function utcDay(date: Date): Date {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
}
