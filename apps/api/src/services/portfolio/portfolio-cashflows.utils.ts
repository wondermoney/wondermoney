import { Big } from 'big.js';

/** Days of investment history required before showing an annualized yield. */
export const MIN_ANNUALIZED_RETURN_DAYS = 365;

const DAY_MS = 24 * 60 * 60 * 1000;
const YEAR_MS = MIN_ANNUALIZED_RETURN_DAYS * DAY_MS;

export interface DiscountedCashFlow {
  amount: number;
  periods: number;
}

interface TimedCashFlow {
  amount: number;
  time: number;
}

// Price the complete trade before converting to number so matching flows can net to zero.
export function buyCashFlowAmount(quantity: number, unitPrice: number, fee: number): number {
  return Number(new Big(quantity).abs().times(unitPrice).plus(fee).neg());
}

export function saleCashFlowAmount(proceeds: number, fee: number): number {
  return Number(new Big(proceeds).abs().minus(fee));
}

/** Flows at the same time share a discount factor. Discard times with no net flow. */
export function netCashFlows(flows: TimedCashFlow[]): TimedCashFlow[] {
  const amounts = new Map<number, Big>();
  for (const { amount, time } of flows) {
    if (!Number.isFinite(amount) || !Number.isFinite(time)) return [];
    amounts.set(time, (amounts.get(time) ?? new Big(0)).plus(amount));
  }
  return Array.from(amounts, ([time, amount]) => ({ amount: Number(amount), time })).filter(({ amount }) => amount !== 0);
}

/** Put the net flows on a yearly scale when their first and last times are at least a year apart. */
export function annualCashFlows(flows: TimedCashFlow[]): DiscountedCashFlow[] {
  const net = netCashFlows(flows);
  const first = net.reduce((earliest, flow) => Math.min(earliest, flow.time), Infinity);
  const last = net.reduce((latest, flow) => Math.max(latest, flow.time), -Infinity);
  if (last - first < YEAR_MS) return [];
  return net.map(({ amount, time }) => ({ amount, periods: (time - first) / YEAR_MS }));
}
