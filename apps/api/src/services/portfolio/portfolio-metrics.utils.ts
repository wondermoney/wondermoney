import { annualCashFlows, type DiscountedCashFlow, netCashFlows } from './portfolio-cashflows.utils';

export { MIN_ANNUALIZED_RETURN_DAYS } from './portfolio-cashflows.utils';
export {
  calculateMaxDrawdown,
  calculateVolatility,
  determineRiskLevel,
  MIN_METRICS_HISTORY_SNAPSHOTS,
  MIN_VOLATILITY_HISTORY_SNAPSHOTS,
  type PortfolioValueSnapshot,
} from './portfolio-risk.utils';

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
  /** For a trade: whether its portfolio still held anything at the end of its UTC day. Unset unless asked for. */
  holdsAfter?: boolean;
  kind: 'BUY' | 'DIVIDEND' | 'SELL';
}

/**
 * The investor's annual yield: the money-weighted return (XIRR) of every buy, sale and dividend,
 * with what is held now as a final inflow. Unlike compounding the cost-basis return from the first
 * buy, it weights each contribution by how long it was invested, so money added late does not dilute
 * the rate. Null until the net flows span a year, when nothing ever came
 * back to the investor, or when no rate solves the flows.
 */
export function calculateMoneyWeightedAnnualYield(
  cashFlows: InvestmentCashFlow[],
  currentValue: number,
  asOf: Date,
): null | number {
  // The value holds a trade dated later than `asOf` too, for people ahead of UTC: it counts at `asOf`.
  const flows = cashFlows.map(({ amount, date }) => ({ amount, time: Math.min(date.getTime(), asOf.getTime()) }));
  if (currentValue > 0) flows.push({ amount: currentValue, time: asOf.getTime() });
  const rate = solveNetXirr(annualCashFlows(flows));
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
export function solveXirr(flows: DiscountedCashFlow[]): null | number {
  const netFlows = netCashFlows(flows.map(({ amount, periods }) => ({ amount, time: periods })));
  return solveNetXirr(netFlows.map(({ amount, time }) => ({ amount, periods: time })));
}

function solveNetXirr(netFlows: DiscountedCashFlow[]): null | number {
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
