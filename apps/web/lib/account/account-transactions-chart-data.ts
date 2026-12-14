import { endOfDay } from "date-fns";

import type { Transaction } from "@/lib/api/account/useTransactions";

export interface ChartDataPoint {
  x: Date;
  balance: number;
  dailyAmount: number;
}

/** An account's balance in the viewer's currency, as the accounts list gives it. */
export interface ChartAccountBalance {
  accountKey: number;
  /** Null when no exchange rate converts it; the account then adds nothing. */
  appuserCurrencyBalance: number | null;
}

interface ProcessedTransaction {
  transactionDate: Date;
  transactionKey: number;
  accountKey: {
    accountKey: number;
  };
  /** Null when no exchange rate converts it; such a row adds nothing to the chart. */
  appuserSettlementAmount: number | null;
  appuserCurrencyBalance: number;
}

interface BuildChartDataOptions {
  transactions: Transaction[];
  /**
   * Every account the chart sums, with its current balance. An account with no row among
   * `transactions` did not move over them, so it counts at this balance at every point;
   * without it, the chart summed only the accounts that happened to have rows.
   */
  accounts?: readonly ChartAccountBalance[];
  fromDate?: Date;
  toDate?: Date;
  today?: Date;
}

/**
 * The rows in the balance chain, oldest first. A pending row has no running balance (it is not in
 * the chain until it books), so it is left out: its account counts at its booked rows' balance, or
 * at the accounts list's balance when it has no booked row.
 */
function processTransactions(
  transactions: Transaction[],
): ProcessedTransaction[] {
  return transactions
    .flatMap((tx, originalIndex) =>
      tx.appuserCurrencyBalance === null
        ? []
        : [
            {
              ...tx,
              appuserCurrencyBalance: tx.appuserCurrencyBalance,
              originalIndex,
              transactionDate: new Date(tx.transactionDate),
            },
          ],
    )
    .toSorted((a, b) => {
      const dateDifference =
        a.transactionDate.getTime() - b.transactionDate.getTime();
      if (dateDifference !== 0) return dateDifference;

      const transactionKeyDifference = a.transactionKey - b.transactionKey;
      if (transactionKeyDifference !== 0) return transactionKeyDifference;

      return a.originalIndex - b.originalIndex;
    })
    .map(({ originalIndex, ...tx }) => tx);
}

/**
 * The row's amount in the viewer's currency, the balance's currency. (`editedSettlementAmount` is
 * in the account's currency, so it cannot be set against `appuserCurrencyBalance`.)
 */
function signedAmount(tx: ProcessedTransaction): number {
  return tx.appuserSettlementAmount ?? 0;
}

/**
 * An account's balance before its first row: the row's balance less its amount. A synthetic
 * "Initial balance" row (a negative key) stands for the balance the account opened with, so the
 * account counts at it from the start.
 */
function openingBalance(first: ProcessedTransaction): number {
  return first.transactionKey > 0
    ? first.appuserCurrencyBalance - signedAmount(first)
    : first.appuserCurrencyBalance;
}

function sum(values: Iterable<number>): number {
  let total = 0;
  for (const value of values) total += value;
  return total;
}

/**
 * The balance series: for each day with rows, the sum over every account of its balance at the
 * end of that day; an opening point at `fromDate` (each account's balance before its first row,
 * or its current balance when it has none) and a closing point at `toDate` (or today), so the
 * line spans the whole period. An account counts at every point, before its first row too.
 */
export function buildAccountTransactionsChartData({
  transactions,
  accounts = [],
  fromDate,
  toDate,
  today = new Date(),
}: BuildChartDataOptions): ChartDataPoint[] {
  const processedTransactions = processTransactions(transactions);

  // Each account's balance as of the point being drawn, starting from its opening balance.
  const running = new Map<number, number>();
  for (const tx of processedTransactions) {
    const accountKey = tx.accountKey.accountKey;
    if (!running.has(accountKey)) running.set(accountKey, openingBalance(tx));
  }
  // Accounts with no row hold their balance throughout.
  const quietBalances = accounts.flatMap((account) =>
    !running.has(account.accountKey) && account.appuserCurrencyBalance !== null
      ? [account.appuserCurrencyBalance]
      : [],
  );
  if (processedTransactions.length === 0 && quietBalances.length === 0)
    return [];
  const quietAccountsTotal = sum(quietBalances);

  // Summed afresh at each point (not adjusted in place), so no rounding error builds up.
  const totalBalance = () => quietAccountsTotal + sum(running.values());
  const chartData: ChartDataPoint[] = [];

  const firstDay = processedTransactions[0]
    ? endOfDay(processedTransactions[0].transactionDate).getTime()
    : undefined;
  if (fromDate && firstDay !== endOfDay(fromDate).getTime()) {
    chartData.push({ x: fromDate, balance: totalBalance(), dailyAmount: 0 });
  }

  for (let index = 0; index < processedTransactions.length;) {
    const day = endOfDay(processedTransactions[index]!.transactionDate);
    let dailyAmount = 0;
    while (
      index < processedTransactions.length &&
      endOfDay(processedTransactions[index]!.transactionDate).getTime() ===
        day.getTime()
    ) {
      const tx = processedTransactions[index]!;
      running.set(tx.accountKey.accountKey, tx.appuserCurrencyBalance);
      dailyAmount += Math.abs(signedAmount(tx));
      index += 1;
    }
    chartData.push({ x: day, balance: totalBalance(), dailyAmount });
  }

  // Only after the last point: a future-dated row under "All time" would otherwise put today
  // after it and run the axis backwards.
  const endBoundary = endOfDay(toDate ?? today);
  const last = chartData.at(-1);
  if (!last || endBoundary.getTime() > last.x.getTime()) {
    chartData.push({ x: endBoundary, balance: totalBalance(), dailyAmount: 0 });
  }

  return chartData;
}
