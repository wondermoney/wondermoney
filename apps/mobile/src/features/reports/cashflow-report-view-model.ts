import type { CashflowPoint } from './reports-contract'

export type CashflowSeriesPoint = Readonly<{ x: number; income: number | null; expenses: number | null; net: number | null }>

export type CashflowReportViewModel = Readonly<{
  points: readonly CashflowSeriesPoint[]
  months: readonly string[]
  trailingNetAverage: number
}>

const TRAILING_MONTHS = 3

/** Mirrors web's getTrailingNetAverage (CashflowReport.tsx): the mean net cashflow over the most
 * recent (up to) 3 months, used as a supplementary "recent trend" indicator distinct from any
 * single month's figure. */
function computeTrailingNetAverage(points: readonly CashflowPoint[]): number {
  if (points.length === 0) return 0
  const last = points.slice(-TRAILING_MONTHS)
  return last.reduce((sum, point) => sum + point.net, 0) / last.length
}

export function mapCashflowReport(response: { data: readonly CashflowPoint[] }): CashflowReportViewModel {
  const points: CashflowSeriesPoint[] = []
  const months: string[] = []
  let previousMonth: Date | undefined
  for (const point of response.data) {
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
  return {
    points,
    months,
    trailingNetAverage: computeTrailingNetAverage(response.data),
  }
}
