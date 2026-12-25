import { currencyDecimals } from "@wondermoney/shared/budget-recurrence";

import type {
  PortfolioPerformanceRow,
  ReportFilters,
} from "@/lib/api/reports/types";

export interface PortfolioPerformanceTotals {
  startValue: number | null;
  /** Null when any portfolio's is unknown, as for every total here: a partial sum would mislead. */
  netContributions: number | null;
  change: number | null;
  changePercent: number | null;
  dividends: number | null;
  /** Null too when a portfolio's end value leaves out a holding with no current price. */
  endValue: number | null;
  /** False when any portfolio's end value leaves out a holding with no current price. */
  isComplete: boolean;
}

/** Sums in the currency's smallest amounts, so a column of rounded amounts adds up exactly. */
function sumUnits(values: number[], decimals: number): number {
  const scale = 10 ** decimals;
  return values.reduce((sum, value) => sum + Math.round(value * scale), 0) / scale;
}

/**
 * The household total across portfolios. The percentage is recomputed from the
 * totals (change over start plus contributions), never averaged across rows.
 */
export function totalPortfolioPerformance(
  rows: PortfolioPerformanceRow[],
): PortfolioPerformanceTotals {
  // Every row is in the viewer's currency.
  const decimals = currencyDecimals(rows[0]?.currency ?? "");
  const sumKnown = (values: (number | null)[]): number | null =>
    values.some((value) => value === null)
      ? null
      : sumUnits(values as number[], decimals);
  const startValue = sumKnown(rows.map((row) => row.startValue));
  const netContributions = sumKnown(rows.map((row) => row.netContributions));
  const change = sumKnown(rows.map((row) => row.change));
  const isComplete = rows.every((row) => row.isComplete !== false);
  const invested =
    startValue === null || netContributions === null
      ? null
      : sumUnits([startValue, netContributions], decimals);
  return {
    startValue,
    netContributions,
    change,
    changePercent:
      change !== null && invested !== null && invested > 0
        ? Math.round((change / invested) * 10_000) / 100
        : null,
    dividends: sumKnown(rows.map((row) => row.dividends)),
    endValue: isComplete ? sumKnown(rows.map((row) => row.endValue)) : null,
    isComplete,
  };
}

/** Biggest movers first, up or down; unknown changes last. */
export function sortByAbsoluteChangeDesc(
  a: PortfolioPerformanceRow,
  b: PortfolioPerformanceRow,
): number {
  return (b.change === null ? -1 : Math.abs(b.change)) -
    (a.change === null ? -1 : Math.abs(a.change));
}

/**
 * The report covers every household portfolio over the period; the account,
 * category, merchant and transaction filters don't apply to it, so they are
 * not sent (and changing them does not refetch it). The member filter does: it
 * narrows the report to that member's portfolios.
 */
export function portfolioPerformanceFilters(
  filters: ReportFilters,
): ReportFilters {
  return {
    ...(filters.fromDate ? { fromDate: filters.fromDate } : {}),
    ...(filters.toDate ? { toDate: filters.toDate } : {}),
    ...(filters.timezone ? { timezone: filters.timezone } : {}),
    ...(filters.memberKeys?.length ? { memberKeys: filters.memberKeys } : {}),
  };
}
