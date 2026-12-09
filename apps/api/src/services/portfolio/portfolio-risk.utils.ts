import { Big } from 'big.js';

import { roundMoney } from '@utils/money';

import type { InvestmentCashFlow } from './portfolio-metrics.utils';

/** Daily snapshots before any history-based metric (e.g. max drawdown) is shown. */
export const MIN_METRICS_HISTORY_SNAPSHOTS = 30;

/**
 * Daily snapshots before volatility is annualised. Snapshots are one per calendar day, so 90 of
 * them hold about 63 trading days of real price moves; weekend and holiday returns are zero and
 * add no information. Below a quarter the sample standard deviation is too noisy to annualise:
 * its relative standard error is ~1/sqrt(2n) over the trading days, about 15% at one month versus
 * 9% at three.
 */
export const MIN_VOLATILITY_HISTORY_SNAPSHOTS = 90;

const CALENDAR_DAYS_PER_YEAR = 365;
const DAY_MS = 24 * 60 * 60 * 1000;

/** One day's aggregate portfolio value; `day` is its `YYYY-MM-DD` calendar date. */
export interface PortfolioValueSnapshot {
  day: string;
  totalValue: number;
}

/**
 * Annualised volatility (%) of the portfolio's flow-adjusted daily returns (see
 * flowAdjustedDailyReturns). Returns are per calendar day, so they are annualised by sqrt(365).
 */
export function calculateVolatility(snapshots: PortfolioValueSnapshot[], cashFlows: InvestmentCashFlow[] = []): null | number {
  if (snapshots.length < MIN_VOLATILITY_HISTORY_SNAPSHOTS) {
    return null;
  }

  const dailyReturns = flowAdjustedDailyReturns(snapshots, cashFlows);
  if (dailyReturns.length === 0) {
    return null;
  }

  const avgReturn = dailyReturns.reduce((sum, r) => sum + r, 0) / dailyReturns.length;
  const variance =
    dailyReturns.reduce((sum, r) => sum + Math.pow(r - avgReturn, 2), 0) / dailyReturns.length;

  return Math.sqrt(variance) * Math.sqrt(CALENDAR_DAYS_PER_YEAR) * 100;
}

/**
 * Maximum drawdown (%): the largest peak-to-trough fall of a flow-neutral index that starts at 100
 * and moves by each flow-adjusted daily return (see flowAdjustedDailyReturns). Measured on the value
 * itself, a sale looked like a loss and a buy partway down hid part of the fall.
 */
export function calculateMaxDrawdown(snapshots: PortfolioValueSnapshot[], cashFlows: InvestmentCashFlow[] = []): null | number {
  if (snapshots.length < MIN_METRICS_HISTORY_SNAPSHOTS) return null;
  const dailyReturns = flowAdjustedDailyReturns(snapshots, cashFlows);
  if (dailyReturns.length === 0) return null;

  let index = 100;
  let peak = index;
  let maxDrawdown = 0;
  for (const dailyReturn of dailyReturns) {
    index *= 1 + dailyReturn;
    peak = Math.max(peak, index);
    const drawdown = ((peak - index) / peak) * 100;
    maxDrawdown = Math.max(maxDrawdown, drawdown);
  }

  return maxDrawdown;
}

export function determineRiskLevel(volatility: null | number): 'High' | 'Low' | 'Medium' | null {
  if (volatility === null) {
    return null;
  }
  if (volatility < 15) {
    return 'Low';
  } else if (volatility < 25) {
    return 'Medium';
  } else {
    return 'High';
  }
}

/**
 * Daily market returns measured between consecutive snapshots with a positive opening value.
 * The day's buys and sales offset its changes in invested capital.
 */
function flowAdjustedDailyReturns(snapshots: PortfolioValueSnapshot[], cashFlows: InvestmentCashFlow[]): number[] {
  // Net money the investor put in on each day: buys in, sales out. Dividends are paid out of the
  // portfolio's value rather than into it, so they are not a contribution to its snapshots.
  const contributionsByDay = new Map<string, Big>();
  for (const flow of cashFlows) {
    if (flow.kind === 'DIVIDEND') continue;
    const day = flow.date.toISOString().slice(0, 10);
    contributionsByDay.set(day, (contributionsByDay.get(day) ?? new Big(0)).minus(flow.amount));
  }

  const dailyReturns: number[] = [];
  let previous: PortfolioValueSnapshot | undefined;
  for (const current of snapshots) {
    const opening = previous;
    previous = current;
    if (!opening || opening.totalValue <= 0 || Date.parse(current.day) - Date.parse(opening.day) !== DAY_MS) continue;

    const contribution = contributionsByDay.get(current.day) ?? 0;
    // Subtract at snapshot precision so an unchanged valuation gives a daily return of zero.
    const change = roundMoney(new Big(current.totalValue).minus(contribution).minus(opening.totalValue));
    dailyReturns.push(change / opening.totalValue);
  }
  return dailyReturns;
}
