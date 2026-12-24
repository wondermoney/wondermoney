/**
 * Where today is in a budget month, shared by the web and mobile clients.
 *
 * Which days a budget month covers is the API's to say (`budget-period.ts` there): it sends them
 * with every budget month, and this only counts in them.
 *
 * This module has no dependencies so web and mobile can import it directly
 * (`@wondermoney/shared/budget-period`).
 */

const DAY_MS = 86_400_000;

/** The days a budget month covers, as the API sends them (`YYYY-MM-DD`, both inclusive). */
export interface BudgetPeriodDays {
  firstDay: string;
  lastDay: string;
}

/**
 * The days of the budget month after today; today itself counts as gone, so its last day has 0.
 *
 * Today is the UTC day of `now`, as the API reads it to pick the current budget month, whatever the
 * viewer's zone: counting on another calendar would leave a month more days than it has, or fewer
 * than none, around midnight. A `now` outside the month (a screen left open, a clock that is off)
 * counts as its nearest day.
 */
export function daysLeftInBudgetPeriod(period: BudgetPeriodDays, now: Date): number {
  const first = Date.parse(`${period.firstDay}T00:00:00Z`);
  const last = Date.parse(`${period.lastDay}T00:00:00Z`);
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  return (last - Math.min(last, Math.max(first, today))) / DAY_MS;
}
