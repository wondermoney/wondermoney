import type { BalanceSeriesDto } from './insights-contract'

export type BalancePoint = Readonly<{ x: number; balance: number }>

/** A day of the account's balance forecast, as the API sends it. */
export type ProjectedBalance = Readonly<{ date: string; balance: number }>

/**
 * The API's daily balance series as chart points: each `YYYY-MM-DD` at local noon of that day, so
 * the axis labels it as that day in any time zone.
 */
export function toBalancePoints(points: BalanceSeriesDto['points']): BalancePoint[] {
  return points.map((point) => ({ x: localNoon(point.date), balance: point.balance }))
}

/**
 * The forecast's days that continue the line, as web merges them (`mergeForecastIntoChartData`): from
 * the line's last day (today) on, so the dashed line starts there when the forecast has that day.
 * Empty when the forecast is in another currency than the chart, whose axis would misread it, and
 * when nothing comes after the line.
 */
export function projectionAfter(
  points: readonly BalancePoint[],
  forecast: Readonly<{ currency: string; points: readonly ProjectedBalance[] }> | null | undefined,
  currency: string | null,
): BalancePoint[] {
  const last = points.at(-1)
  if (!last || !forecast || forecast.currency !== currency) return []
  const projected = forecast.points
    .map((point) => ({ x: localNoon(point.date), balance: point.balance }))
    .filter((point) => point.x >= last.x)
  return projected.some((point) => point.x > last.x) ? projected : []
}

/** Local noon of a `YYYY-MM-DD` day. */
function localNoon(date: string): number {
  const [year, month, day] = date.split('-').map(Number)
  return new Date(year!, month! - 1, day!, 12).getTime()
}
