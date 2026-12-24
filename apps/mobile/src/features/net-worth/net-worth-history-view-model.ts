import { formatMonthName, monthOrdinal } from './home-model'
import type {
  NetWorthHistoryPointDto,
  NetWorthHistoryReadiness,
  NetWorthHistorySummaryDto,
} from './net-worth-contract'

export type NetWorthTrendPoint = Readonly<{
  date: string
  /** What is known of the month's net worth, all of it when `isComplete`; null when nothing is. */
  value: number | null
  isComplete: boolean
  /** Signed change from the month before it, or null when either is not known in full. */
  change: number | null
}>

/**
 * `latest` is the last month's value, known in part or not. The others compare months, so they read
 * complete ones only: a total that leaves something out is not lower, it counts less.
 */
export type NetWorthTrendStats = Readonly<{
  earliest: number | null
  /** The month `earliest` closes, which `netChange` is measured from. */
  earliestDate: string | null
  latest: number | null
  high: number | null
  low: number | null
  /** latest − earliest, or null when the latest month, or one between them, is not known in full. */
  netChange: number | null
}>

export type NetWorthTrendViewModel = Readonly<{
  currencyCode: string
  readiness: NetWorthHistoryReadiness
  points: readonly NetWorthTrendPoint[]
  stats: NetWorthTrendStats
}>

type MonthPoint = Readonly<{
  date: string
  /** Absent from an older API's report, which sends complete months only. */
  isComplete?: boolean
  /** Null when nothing is known that day. */
  totalNetWorth?: number | null
}>

/** Whether a month counts everything. Only two such months can be compared, as on web (`isWholeMonth`). */
export const isWholeMonth = (point: Pick<MonthPoint, 'isComplete'>) => point.isComplete !== false

const howKnown = (point: MonthPoint) => (isWholeMonth(point) ? 2 : point.totalNetWorth === null ? 0 : 1)

/**
 * The server's "monthly" series also carries a point for every day with a transaction in the
 * window, so several points share a month. Keep each month's last complete point (the month-end
 * close, or today for the current month), else its last known in part, as the API's net worth
 * report closes its months for web. The month is complete only when its last point is: something
 * added after the complete one, and not valued yet, is missing from its value.
 */
export function monthlyHistoryPoints<T extends MonthPoint>(points: readonly T[]): T[] {
  const byMonth = new Map<string, T>()
  for (const point of points) {
    const month = point.date.slice(0, 7)
    const kept = byMonth.get(month)
    if (!kept || howKnown(point) >= howKnown(kept)) byMonth.set(month, point)
  }
  const last = new Map(points.map((point) => [point.date.slice(0, 7), point]))
  return [...byMonth].map(([month, point]) => (isWholeMonth(last.get(month)!) ? point : { ...point, isComplete: false }))
}

/** The months known only in part, neighbours joined: "Aug 2026, Nov 2026 – Jan 2027"; null when there are none. */
export function incompleteMonths(points: readonly Pick<MonthPoint, 'date' | 'isComplete'>[], locale: string): string | null {
  const runs: string[][] = []
  for (const point of points) {
    if (isWholeMonth(point)) continue
    const run = runs.at(-1)
    // A month between two of these is whole, or missing because nothing in it is known.
    if (run && monthOrdinal(point.date) - monthOrdinal(run.at(-1)!) === 1) run.push(point.date)
    else runs.push([point.date])
  }
  if (runs.length === 0) return null
  const month = (date: string) => formatMonthName(new Date(`${date.slice(0, 10)}T00:00:00.000Z`), locale, { short: true, utc: true, withYear: true })
  return runs.map((run) => (run.length === 1 ? month(run[0]!) : `${month(run[0]!)} – ${month(run.at(-1)!)}`)).join(', ')
}

/**
 * Maps the server history summary into a presentation model, one point per month. All
 * arithmetic is confined to complete points. Change compares each to the last complete one,
 * unless a month known only in part, or not at all, is listed between them.
 */
export function mapNetWorthHistory(summary: NetWorthHistorySummaryDto): NetWorthTrendViewModel {
  let previous: number | null = null
  const points: NetWorthTrendPoint[] = monthlyHistoryPoints(summary.points).map((point: NetWorthHistoryPointDto) => {
    const value = point.totalNetWorth
    const change = value !== null && point.isComplete && previous !== null ? value - previous : null
    previous = point.isComplete ? value : null
    return { date: point.date, value, isComplete: point.isComplete, change }
  })

  const known = points.flatMap(({ date, isComplete, value }) => (value === null ? [] : [{ date, isComplete, value }]))
  const whole = known.filter(isWholeMonth)
  const latest = known.at(-1)
  // Something with no value in one of the months may have one later, and its first price is no gain.
  const isComparable = points
    .filter((point) => whole[0] && latest && point.date >= whole[0].date && point.date <= latest.date)
    .every((point) => point.isComplete && point.value !== null)
  const stats: NetWorthTrendStats = {
    earliest: whole[0]?.value ?? null,
    earliestDate: whole[0]?.date ?? null,
    latest: latest?.value ?? null,
    high: whole.length ? Math.max(...whole.map((point) => point.value)) : null,
    low: whole.length ? Math.min(...whole.map((point) => point.value)) : null,
    netChange: latest && whole.length >= 2 && isComparable ? latest.value - whole[0]!.value : null,
  }

  return { currencyCode: summary.currencyCode, readiness: summary.readiness, points, stats }
}
