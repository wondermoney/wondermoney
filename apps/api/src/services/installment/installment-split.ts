import { Big } from 'big.js';

import { big } from '@utils/money';

/**
 * How a purchase's total becomes installments, counted in the smallest amounts of the plan's
 * currency: cents for EUR, whole yen for JPY, fils for KWD. `decimals` is how many decimals that
 * currency has (`currencyDecimals`), and "cents" below reads as that smallest amount.
 */

/** Decimals of a currency when it isn't named: two, as for EUR. */
const CENT_DECIMALS = 2;

/** Scale of the amount columns: every stored amount is a whole number of these units. */
const LEDGER_UNITS = 10_000;

const ledgerUnits = (amount: number) => Number(big(amount).times(LEDGER_UNITS).round(0, Big.roundHalfUp));

/**
 * A plan's total in cents: the amount as written, rounded once to the cent, half away from zero
 * (1.005 is 101), the way the amount field rounds what a person types. Never `total * 100`, whose
 * float rounds some halves down (1.005 * 100 is 100.49999…).
 */
export function totalInCents(totalAmount: number, decimals = CENT_DECIMALS): number {
  return Number(big(totalAmount).times(10 ** decimals).round(0, Big.roundHalfUp));
}

/** Whether `totalAmount` gives each of `installmentCount` installments at least one cent. */
export function canSplitInstallments(totalAmount: number, installmentCount: number, decimals = CENT_DECIMALS): boolean {
  return totalInCents(totalAmount, decimals) >= installmentCount;
}

/**
 * Splitting a purchase into equal installments.
 *
 * Every installment but the last is the total divided by the count, rounded down to the cent; the
 * last one takes what is left, so the installments always sum to the total exactly and the rounding
 * lands on the last one (100 in 3 is 33.33, 33.33, 33.34; in yen 33, 33, 34). A part of the total
 * below a cent stays on the last one too: a yen plan made when every currency was split in
 * hundredths can still hold one.
 */
export function splitInstallmentAmounts(totalAmount: number, installmentCount: number, decimals = CENT_DECIMALS): number[] {
  if (!Number.isInteger(installmentCount) || installmentCount < 1) {
    throw new RangeError(`An installment count must be a positive integer, got ${installmentCount}`);
  }
  const total = ledgerUnits(totalAmount);
  const cent = LEDGER_UNITS / 10 ** decimals;
  const base = Math.floor(total / (installmentCount * cent)) * cent;
  if (base < cent) throw new RangeError('Every installment must be at least the smallest amount of its currency');
  const last = total - base * (installmentCount - 1);
  return Array.from({ length: installmentCount }, (_, index) => (index === installmentCount - 1 ? last : base) / LEDGER_UNITS);
}

/**
 * The decimals to draw a stored plan's missing schedule with: its currency's, or hundredths for a
 * plan its currency cannot split (12 installments of 5 yen, made when every currency was split so).
 */
export function drawableDecimals(totalAmount: number, installmentCount: number, decimals: number): number {
  return ledgerUnits(totalAmount) >= installmentCount * (LEDGER_UNITS / 10 ** decimals) ? decimals : Math.max(decimals, CENT_DECIMALS);
}

/**
 * The decimals two installment amounts are compared in when a posted charge is matched, where a cent
 * per installment may differ: hundredths, or whole amounts in a currency with none. Fils stay in
 * hundredths, so a charge still matches a dinar plan made when every currency was split so.
 */
export function comparedDecimals(decimals: number): number {
  return Math.min(decimals, CENT_DECIMALS);
}

/** The largest part of a yen installment that a charge may differ by and still pay it. */
const MAX_TOLERANCE_SHARE = 0.05;

/**
 * How far, in units of {@link comparedDecimals}, a posted charge may be from an installment of
 * `installmentAmount` and still pay it. With decimals it is a cent per installment. In a currency
 * without them that would be whole yen, so only what rounding can explain counts: the `remainder` the
 * split leaves over, which the bank may put on another installment, and a yen of the bank's own
 * rounding, never more than a small share of the installment.
 */
export function chargeTolerance(input: { decimals: number; installmentAmount: number; installmentCount: number; remainder: number }): number {
  if (input.decimals > 0) return input.installmentCount;
  return Math.min(input.remainder + 1, Math.floor(totalInCents(input.installmentAmount, 0) * MAX_TOLERANCE_SHARE));
}
