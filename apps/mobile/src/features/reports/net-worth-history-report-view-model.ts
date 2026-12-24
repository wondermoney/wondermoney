import { monthlyHistoryPoints } from '@/features/net-worth/net-worth-history-view-model'
import { roundedHundredths } from '@/lib/formatters/rounded-hundredths'

import { reportChangePercent } from './report-change'
import type { ReportNetWorthPoint } from './reports-contract'

export type NetWorthHistoryChartPoint = Readonly<{ x: number; value: number }>

export type NetWorthHistoryReportTrend = Readonly<{ delta: number; percent: number | null }>

export type NetWorthHistoryReportViewModel = Readonly<{
  points: readonly NetWorthHistoryChartPoint[]
  dates: readonly string[]
  trend: NetWorthHistoryReportTrend | null
  latestBreakdown: Readonly<{ assets: number; liabilities: number }> | null
}>

function monthOrdinal(value: string): number {
  return Number(value.slice(0, 4)) * 12 + Number(value.slice(5, 7))
}

/** Compare adjacent months only. When the prior value is zero, only the amount changed is defined. */
function computeTrend(points: readonly ReportNetWorthPoint[]): NetWorthHistoryReportTrend | null {
  const latest = points.at(-1)
  const previous = points.at(-2)
  if (!latest || !previous || monthOrdinal(latest.date) - monthOrdinal(previous.date) !== 1) return null
  const previousCents = roundedHundredths(previous.netWorth)
  const deltaCents = roundedHundredths(latest.netWorth) - previousCents
  return { delta: deltaCents / 100, percent: reportChangePercent(deltaCents, Math.abs(previousCents), 1) }
}

export function mapNetWorthHistoryReport(response: { data: readonly ReportNetWorthPoint[] }): NetWorthHistoryReportViewModel {
  const points = monthlyHistoryPoints(response.data)
  return {
    points: points.map((point, index) => ({ x: index, value: point.netWorth })),
    dates: points.map((point) => point.date),
    trend: computeTrend(points),
    latestBreakdown: points.length > 0 ? points[points.length - 1]!.breakdown : null,
  }
}
