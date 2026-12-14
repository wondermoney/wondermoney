export type BalanceSource = Readonly<{
  id: number
  date: string
  accountId: number
  /** The settled amount in the reader's currency. */
  amount: number | null
  /** The account's balance after this transaction, in the reader's currency. */
  convertedBalance: number | null
}>

/** An account's current balance in the reader's currency, as the accounts list gives it. */
export type BalanceAccount = Readonly<{ accountId: number; convertedBalance: number | null }>

export type BalancePoint = Readonly<{ x: number; balance: number }>

export type BalanceSeriesOptions = Readonly<{
  /** The period's start; the line opens there with each account's balance at that moment. */
  fromDate?: string
  /**
   * Every account the line sums. One with no row among the rows did not move over them, so it
   * counts at its balance at every point (issue #1398). Left out, only the rows' accounts count.
   */
  accounts?: readonly BalanceAccount[]
  now?: number
}>

const endOfDay = (time: number) => {
  const date = new Date(time)
  date.setHours(23, 59, 59, 999)
  return date.getTime()
}

const sum = (values: Iterable<number>) => {
  let total = 0
  for (const value of values) total += value
  return total
}

/**
 * Web's `buildAccountTransactionsChartData` (balance series only): for each day
 * with activity, the sum over accounts of each account's balance by the end of
 * that day; an opening point at the range start and a closing point today, so
 * the line spans the whole period. An account counts at every point: before its
 * first row at its balance before that row, and with no row at all at its
 * current balance.
 */
export function buildBalanceSeries(rows: readonly BalanceSource[], { fromDate, accounts = [], now = Date.now() }: BalanceSeriesOptions = {}): BalancePoint[] {
  const txs = rows
    .filter((row) => row.convertedBalance !== null && Number.isFinite(Date.parse(row.date)))
    .map((row) => ({ ...row, time: Date.parse(row.date), balance: row.convertedBalance as number }))
    .sort((a, b) => a.time - b.time || a.id - b.id)
  // Each account's balance as of the point being drawn, from its balance before its first row.
  // A synthetic opening row (a negative id) is the balance the account opened with.
  const running = new Map<number, number>()
  for (const tx of txs) {
    if (!running.has(tx.accountId)) running.set(tx.accountId, tx.id > 0 ? tx.balance - (tx.amount ?? 0) : tx.balance)
  }
  const quiet = accounts.flatMap((account) => (!running.has(account.accountId) && account.convertedBalance !== null ? [account.convertedBalance] : []))
  if (txs.length === 0 && quiet.length === 0) return []
  const quietTotal = sum(quiet)
  // Summed afresh at each point, so no rounding error builds up.
  const total = () => quietTotal + sum(running.values())

  const points: BalancePoint[] = []
  const from = fromDate ? Date.parse(fromDate) : NaN
  const firstDay = txs[0] ? endOfDay(txs[0].time) : undefined
  if (Number.isFinite(from) && (firstDay === undefined || (from < firstDay && endOfDay(from) !== firstDay))) {
    points.push({ x: from, balance: total() })
  }
  for (let index = 0; index < txs.length;) {
    const day = endOfDay(txs[index]!.time)
    while (index < txs.length && endOfDay(txs[index]!.time) === day) {
      running.set(txs[index]!.accountId, txs[index]!.balance)
      index += 1
    }
    points.push({ x: day, balance: total() })
  }
  const today = endOfDay(now)
  const last = points[points.length - 1]
  if (!last || today > last.x) points.push({ x: today, balance: total() })
  return points
}
