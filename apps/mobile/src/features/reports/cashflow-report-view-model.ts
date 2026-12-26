import { exactSum } from '@wondermoney/shared/decimal'

import type { CashflowPoint, ReportFilters } from './reports-contract'

export type CashflowSeriesPoint = Readonly<{ x: number; income: number | null; expenses: number | null; net: number | null }>

export type CashflowReportViewModel = Readonly<{
  points: readonly CashflowSeriesPoint[]
  months: readonly string[]
  trailingNetAverage: number
  totals: Readonly<{ income: number; expenses: number; net: number }>
  /** Months the period, or the days gone by, cover only part of. */
  partialMonths: readonly Readonly<{ month: string; current: boolean }>[]
}>

const TRAILING_MONTHS = 3

/** Mirrors web's getTrailingNetAverage (CashflowReport.tsx): the mean net cashflow over the most
 * recent (up to) 3 months, used as a supplementary "recent trend" indicator distinct from any
 * single month's figure. */
function computeTrailingNetAverage(points: readonly CashflowPoint[]): number {
  if (points.length === 0) return 0
  const last = points.slice(-TRAILING_MONTHS)
  return exactSum(last.map((point) => point.exactNet ?? point.net)) / last.length
}

export function mapCashflowReport(
  response: { data: readonly CashflowPoint[]; totals?: CashflowReportViewModel['totals'] },
  range?: Pick<ReportFilters, 'fromDate' | 'toDate'>,
  now: Date = new Date(),
): CashflowReportViewModel {
  const points: CashflowSeriesPoint[] = []
  const months: string[] = []
  let previousMonth: Date | undefined
  // The filters describe local days while the response encodes bucket labels in UTC.
  const from = range ? new Date(range.fromDate) : null
  const to = range ? new Date(range.toDate) : null
  const first = from ? from.getFullYear() * 12 + from.getMonth() : -Infinity
  const last = to ? to.getFullYear() * 12 + to.getMonth() : Infinity
  const inPeriod = response.data.filter(({ month }) => {
    const date = new Date(month)
    const bucket = date.getUTCFullYear() * 12 + date.getUTCMonth()
    return bucket >= first && bucket <= last
  })
  for (const point of inPeriod) {
    // The API encodes the calendar bucket at UTC midnight, regardless of the viewer's time zone.
    const month = new Date(point.month)
    if (previousMonth && Number.isFinite(month.getTime())) {
      const missing = new Date(previousMonth)
      missing.setUTCMonth(missing.getUTCMonth() + 1)
      while (missing < month) {
        points.push({ x: points.length, income: null, expenses: null, net: null })
        months.push(missing.toISOString())
        missing.setUTCMonth(missing.getUTCMonth() + 1)
      }
    }
    points.push({ x: points.length, income: point.income, expenses: point.expenses, net: point.net })
    months.push(point.month)
    previousMonth = month
  }
  const sum = (key: 'income' | 'expenses' | 'net') => inPeriod.reduce((total, point) => total + point[key], 0)
  const observedEnd = Math.min(to?.getTime() ?? Infinity, now.getTime())
  const partialMonths = inPeriod.flatMap(({ month }) => {
    const label = new Date(month)
    const [year, index] = [label.getUTCFullYear(), label.getUTCMonth()]
    const cutShort = (from?.getTime() ?? -Infinity) > new Date(year, index, 1).getTime() || observedEnd < new Date(year, index + 1, 1).getTime() - 1
    return cutShort ? [{ month, current: year === now.getFullYear() && index === now.getMonth() }] : []
  })
  return {
    points,
    months,
    trailingNetAverage: computeTrailingNetAverage(inPeriod),
    // The server's totals count every month it sent, so they stand only when none is left out here.
    totals: response.totals && inPeriod.length === response.data.length
      ? response.totals
      : { income: sum('income'), expenses: sum('expenses'), net: sum('net') },
    partialMonths,
  }
}
