import { currencyDecimals } from '@wondermoney/shared/budget-recurrence'
import { roundedUnits } from '@wondermoney/shared/decimal'

import { monthOrdinal } from '@/features/net-worth/home-model'
import { isWholeMonth, monthlyHistoryPoints } from '@/features/net-worth/net-worth-history-view-model'

import { reportChangePercent } from './report-change'
import type { ReportNetWorthPoint } from './reports-contract'

export type NetWorthHistoryChartPoint = Readonly<{ x: number; value: number }>

export type NetWorthHistoryReportTrend = Readonly<{ delta: number; percent: number | null }>

export type NetWorthHistoryReportViewModel = Readonly<{
  /** Every month drawn, and whether it is known in full. */
  months: readonly Readonly<{ date: string; isComplete?: boolean }>[]
  points: readonly NetWorthHistoryChartPoint[]
  dates: readonly string[]
  trend: NetWorthHistoryReportTrend | null
  /** The latest month's totals, each null when nothing of it is known. */
  latestBreakdown: Readonly<{ assets: number | null; liabilities: number | null }> | null
}>

/** Compare adjacent months only, both known in full. When the prior value is zero, only the amount changed is defined. */
function computeTrend(points: readonly ReportNetWorthPoint[], currency: string): NetWorthHistoryReportTrend | null {
  const latest = points.at(-1)
  const previous = points.at(-2)
  if (!latest || !previous || monthOrdinal(latest.date) - monthOrdinal(previous.date) !== 1) return null
  if (!isWholeMonth(latest) || !isWholeMonth(previous)) return null
  const decimals = currencyDecimals(currency)
  const unitsOf = (value: number) => Math.sign(value) * roundedUnits(value, decimals)
  const previousUnits = unitsOf(previous.netWorth)
  const deltaUnits = unitsOf(latest.netWorth) - previousUnits
  return { delta: deltaUnits / 10 ** decimals, percent: reportChangePercent(deltaUnits, Math.abs(previousUnits), 1) }
}

const breakdownOf = ({ breakdown, unknownTotals = [] }: ReportNetWorthPoint) => ({
  assets: unknownTotals.includes('assets') ? null : breakdown.assets,
  liabilities: unknownTotals.includes('liabilities') ? null : breakdown.liabilities,
})

export function mapNetWorthHistoryReport(response: { currencyCode?: string; data: readonly ReportNetWorthPoint[] }): NetWorthHistoryReportViewModel {
  const points = monthlyHistoryPoints(response.data)
  return {
    points: points.map((point, index) => ({ x: index, value: point.netWorth })),
    dates: points.map((point) => point.date),
    months: points.map(({ date, isComplete }) => ({ date, isComplete })),
    trend: computeTrend(points, response.currencyCode ?? ''),
    latestBreakdown: points.length > 0 ? breakdownOf(points[points.length - 1]!) : null,
  }
}
