import { Big } from 'big.js';

export {
  calculateMaxDrawdown,
  calculateVolatility,
  determineRiskLevel,
  MIN_METRICS_HISTORY_SNAPSHOTS,
  MIN_VOLATILITY_HISTORY_SNAPSHOTS,
  type PortfolioValueSnapshot,
} from './portfolio-risk.utils';

/**
 * Days held before a return is annualised. Compounding a sub-year return up to a
 * year extrapolates it (35 days at +39.7% "annualises" to ~3,000%), so — as GIPS
 * requires — periods under a year are never annualised; the cumulative
 * `totalReturn` is the honest figure until then.
 */
export const MIN_ANNUALIZED_RETURN_DAYS = 365;

/**
 * Calendar days in a year, for annualising calendar-day figures. Snapshots carry the last price
 * forward over weekends and holidays rather than skipping them, so a year of daily returns is 365
 * of them (with the non-trading ones flat), not 252.
 */
const CALENDAR_DAYS_PER_YEAR = 365;

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Money moving between the investor and their portfolios, in the user's currency and from the
 * investor's side: a buy (with its fee) is money put in, so negative; a sale (net of its fee) or a
 * dividend is money taken out, so positive.
 */
export interface InvestmentCashFlow {
  amount: number;
  /** The currency `amount` is in: that of the member who recorded it, or the settlement currency. */
  currencyCode?: null | string;
  date: Date;
  kind: 'BUY' | 'DIVIDEND' | 'SELL';
}

/**
 * The investor's annual yield: the money-weighted return (XIRR) of every buy, sale and dividend,
 * with what is held now as a final inflow. Unlike compounding the cost-basis return from the first
 * buy, it weights each contribution by how long it was invested, so money added late does not dilute
 * the rate. Null until the flows span a year (see MIN_ANNUALIZED_RETURN_DAYS), when nothing ever came
 * back to the investor, or when no rate solves the flows.
 */
export function calculateMoneyWeightedAnnualYield(
  cashFlows: InvestmentCashFlow[],
  currentValue: number,
  asOf: Date,
): null | number {
  const flows = cashFlows.map(({ amount, date }) => ({ amount, time: date.getTime() }));
  if (currentValue > 0) flows.push({ amount: currentValue, time: asOf.getTime() });
  if (flows.length === 0) return null;

  const firstTime = Math.min(...flows.map((flow) => flow.time));
  const lastTime = Math.max(...flows.map((flow) => flow.time));
  if ((lastTime - firstTime) / DAY_MS < MIN_ANNUALIZED_RETURN_DAYS) return null;

  const rate = solveXirr(flows.map((flow) => ({ amount: flow.amount, periods: (flow.time - firstTime) / DAY_MS / CALENDAR_DAYS_PER_YEAR })));
  return rate === null ? null : rate * 100;
}

export function calculateTotalReturn(currentValue: number, costBasis: number): number {
  if (costBasis === 0) {
    return 0;
  }
  return ((currentValue - costBasis) / costBasis) * 100;
}

/**
 * The rate r at which the flows' present value is zero: sum(amount / (1 + r)^periods) = 0.
 * Use years for an annual rate or fractions of the selected span for its period rate.
 * Newton's method from 10%, as spreadsheets do, falling back to bisection when it leaves (-100%, inf)
 * or stalls. Flows at the same time share a discount factor. A return needs
 * both an outflow and an inflow after those flows are netted.
 */
export function solveXirr(flows: { amount: number; periods: number }[]): null | number {
  const amounts = new Map<number, Big>();
  for (const { amount, periods } of flows) {
    if (!Number.isFinite(amount) || !Number.isFinite(periods)) return null;
    amounts.set(periods, (amounts.get(periods) ?? new Big(0)).plus(amount));
  }
  const netFlows = Array.from(amounts, ([periods, amount]) => ({ amount: Number(amount), periods }))
    .filter(({ amount }) => amount !== 0);
  if (!netFlows.some((flow) => flow.amount < 0) || !netFlows.some((flow) => flow.amount > 0)) return null;

  // Two flows give a closed-form rate. In particular, a small first purchase
  // late in the period can imply a large rate with a very flat slope.
  if (netFlows.length === 2) {
    const [opening, closing] = netFlows as [typeof netFlows[number], typeof netFlows[number]];
    const rate = Math.expm1(Math.log(-closing.amount / opening.amount) / (closing.periods - opening.periods));
    return Number.isFinite(rate) && rate > -1 ? rate : null;
  }

  // Anchor the equation to the first nonzero flow. An empty opening value
  // otherwise discounts every term and can make a large rate look like a root.
  const firstPeriod = netFlows.reduce((first, flow) => Math.min(first, flow.periods), Infinity);
  const presentValue = (rate: number) => netFlows.reduce((sum, flow) => sum + flow.amount / Math.pow(1 + rate, flow.periods - firstPeriod), 0);
  const tolerance = 1e-12;

  let rate = 0.1;
  for (let i = 0; i < 100; i++) {
    const value = presentValue(rate);
    if (value === 0) return rate;
    const slope = netFlows.reduce((sum, flow) => {
      const periods = flow.periods - firstPeriod;
      return sum - (periods * flow.amount) / Math.pow(1 + rate, periods + 1);
    }, 0);
    const next = rate - value / slope;
    if (!Number.isFinite(next) || next <= -1) break;
    if (Math.abs(next - rate) < tolerance * (1 + rate)) return next;
    rate = next;
  }

  // Bisection between just above -100% and a rate high enough that the sign flips.
  let low = -1 + 1e-9;
  let high = 1;
  let lowValue = presentValue(low);
  while (Math.sign(presentValue(high)) === Math.sign(lowValue) && high < 1e6) high *= 2;
  if (Math.sign(presentValue(high)) === Math.sign(lowValue)) return null;
  for (let i = 0; i < 300; i++) {
    const mid = (low + high) / 2;
    const midValue = presentValue(mid);
    if (midValue === 0 || high - low < tolerance * (1 + mid) || mid === low || mid === high) return mid;
    if (Math.sign(midValue) === Math.sign(lowValue)) {
      low = mid;
      lowValue = midValue;
    } else {
      high = mid;
    }
  }
  return null;
}
