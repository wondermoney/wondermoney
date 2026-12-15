import type { BalanceSeriesDto } from './insights-contract'

export type BalancePoint = Readonly<{ x: number; balance: number }>

/**
 * The API's daily balance series as chart points: each `YYYY-MM-DD` at local noon of that day, so
 * the axis labels it as that day in any time zone.
 */
export function toBalancePoints(points: BalanceSeriesDto['points']): BalancePoint[] {
  return points.map((point) => {
    const [year, month, day] = point.date.split('-').map(Number)
    return { x: new Date(year!, month! - 1, day!, 12).getTime(), balance: point.balance }
  })
}
