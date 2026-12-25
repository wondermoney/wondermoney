import { currencyDecimals } from '@wondermoney/shared/budget-recurrence'
import { roundedUnits } from '@wondermoney/shared/decimal'

import { reportChangePercent } from './report-change'
import type { PortfolioPerformanceReportRow, PortfolioPerformanceTotals } from './reports-contract'

export type { PortfolioPerformanceTotals }

export type PortfolioPerformanceReportRowViewModel = PortfolioPerformanceReportRow

export type PortfolioPerformanceReportViewModel = Readonly<{
  rows: readonly PortfolioPerformanceReportRowViewModel[]
  generatedAt: string
  /** The household's combined change; null when any portfolio's change is unknown (a partial sum would mislead). */
  aggregateChange: number | null
  /** Web's `totalPortfolioPerformance`: the household row under the table. */
  totals: PortfolioPerformanceTotals
  /** The API sent time- and money-weighted returns (older APIs do not), so the table shows them. */
  hasPeriodReturns: boolean
}>

/** Every row is in the viewer's currency, whose smallest amounts the totals are counted in. */
const decimalsOf = (rows: readonly PortfolioPerformanceReportRow[]) => currencyDecimals(rows[0]?.currency ?? '')
const unitsOf = (value: number, decimals: number) => Math.sign(value) * roundedUnits(value, decimals)
/** Sums in smallest amounts so a column of rounded amounts adds up exactly. */
const sumUnits = (values: readonly number[], decimals: number) => values.reduce((sum, value) => sum + unitsOf(value, decimals), 0) / 10 ** decimals

/** For an older API, which sends no totals. The percentage is recomputed from the totals (change over start plus contributions), never averaged. */
function totalsOf(rows: readonly PortfolioPerformanceReportRow[]): PortfolioPerformanceTotals {
  const decimals = decimalsOf(rows)
  const sumKnown = (values: readonly (number | null)[]) => values.some((value) => value === null) ? null : sumUnits(values as number[], decimals)
  const startValue = sumKnown(rows.map((row) => row.startValue))
  const netContributions = sumKnown(rows.map((row) => row.netContributions))
  const change = sumKnown(rows.map((row) => row.change))
  const isComplete = rows.every((row) => row.isComplete !== false)
  const invested = startValue === null || netContributions === null ? null : sumUnits([startValue, netContributions], decimals)
  return {
    startValue,
    netContributions,
    change,
    changePercent: change !== null && invested !== null
      ? reportChangePercent(unitsOf(change, decimals), unitsOf(invested, decimals), 2)
      : null,
    dividends: sumKnown(rows.map((row) => row.dividends)),
    endValue: isComplete ? sumKnown(rows.map((row) => row.endValue)) : null,
    isComplete,
  }
}

/**
 * Mirrors web's sortByAbsoluteChangeDesc (components/reports/reports/portfolio-performance.ts):
 * biggest movers, up or down, first; unknown changes last. Every amount is already in the appuser's
 * currency server-side, so it is formatted with the shared reports currency.
 */
export function mapPortfolioPerformanceReport(response: { data: readonly PortfolioPerformanceReportRow[]; generatedAt: string; totals?: PortfolioPerformanceTotals }): PortfolioPerformanceReportViewModel {
  const rows = [...response.data].sort((a, b) =>
    (b.change === null ? -1 : Math.abs(b.change)) - (a.change === null ? -1 : Math.abs(a.change)),
  )
  const totals = response.totals ?? totalsOf(response.data)
  // Weighted returns don't add up across portfolios, so the totals carry none.
  const hasPeriodReturns = response.data.some((row) => row.timeWeightedReturn !== undefined || row.moneyWeightedReturn !== undefined)
  return { rows, generatedAt: response.generatedAt, aggregateChange: totals.change, totals, hasPeriodReturns }
}
