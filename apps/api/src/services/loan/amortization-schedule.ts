import type { Big } from 'big.js';

import { big, DISPLAY_SCALE, roundDisplay, sumMoney } from '@utils/money';

import { LoanAmortizationMethod } from './loan-types';
import { type LoanRatePeriodInput, resolveLoanRate } from './rate-resolver';

/**
 * Contract amortization schedules for a loan.
 *
 * Two methods, both monthly and both in the loan's currency:
 *
 * - **French** (Price): one level payment for the whole term. The payment comes
 *   from the annuity formula, `P·i / (1 − (1+i)^−n)`, and each month's interest
 *   is charged first; whatever is left of the payment reduces the principal.
 * - **Constant principal** (SAC): the same principal every month, so the
 *   payment starts high and falls as the balance (and its interest) falls.
 *
 * Money arithmetic is exact decimal (`@utils/money`), each row is rounded to
 * 2dp, and the last row absorbs the rounding residue so the balance ends at
 * exactly 0.00 and the principal rows sum to the original principal.
 */

/** 10,000 basis points × 12 months: the denominator for a monthly rate. */
const MONTHLY_RATE_DIVISOR = 120_000;

/** 100 years of monthly payments; matches `payoff-projection.ts`. */
export const MAX_LOAN_TERM_MONTHS = 1_200;

/** Sane calendar year bounds for loan schedule dates (keeps every row inside 4-digit ISO years). */
export const MIN_LOAN_YEAR = 1900;
export const MAX_LOAN_HORIZON_YEAR = 2200;

/** Significant digits kept during exponentiation (well beyond `Big.DP`'s 20dp monthly rate). */
const POW_SIGNIFICANT_DIGITS = 40;

export interface AmortizationSchedule {
  rows: AmortizationScheduleRow[];
  totalInterest: number;
  totalPaid: number;
}

export interface AmortizationScheduleInput {
  /** The annual rate in basis points, as stored on `Loan.annualInterestRateBps`. */
  annualInterestRateBps: number;
  /** The first instalment's due date; later rows advance by calendar month. */
  firstPaymentDate: Date;
  method: LoanAmortizationMethod;
  /** The regular payment day, even when the first instalment falls in a short month. */
  paymentDayOfMonth?: number;
  /** The amount the contract amortizes, normally `originalPrincipal`. */
  principal: number;
  /**
   * Dated rate changes. A month's interest uses the rate in force when its period opened (one
   * month before its due date); a French payment is resized, from the opening balance over the
   * months left, only when the rate in force on a due date differs from the previous due date's.
   * Before the first period, `annualInterestRateBps` applies.
   */
  ratePeriods?: readonly LoanRatePeriodInput[];
  termMonths: number;
}

export interface AmortizationScheduleRow {
  date: Date;
  endingBalance: number;
  interest: number;
  number: number;
  payment: number;
  principal: number;
}

interface WalkResult {
  rows: AmortizationScheduleRow[];
  totalInterest: number;
  totalPaid: number;
}

export function isLoanDateInRange(date: Date): boolean {
  if (!(date instanceof Date) || !Number.isFinite(date.getTime())) return false;
  const year = date.getUTCFullYear();
  return year >= MIN_LOAN_YEAR && year <= MAX_LOAN_HORIZON_YEAR;
}

export function isLoanTermWithinHorizon(firstPaymentDate: Date, termMonths: number): boolean {
  if (!isLoanDateInRange(firstPaymentDate) || !isValidLoanTerm(termMonths)) return false;
  const lastPaymentDate = addMonthsClamped(firstPaymentDate, termMonths - 1, firstPaymentDate.getUTCDate());
  return isLoanDateInRange(lastPaymentDate);
}

export function isValidLoanTerm(termMonths: number): boolean {
  return Number.isInteger(termMonths) && termMonths >= 1 && termMonths <= MAX_LOAN_TERM_MONTHS;
}

/**
 * Fixed-precision binary exponentiation for `(1 + r)^n`.
 *
 * `Big.prototype.pow(n)` preserves exact digits at every squaring, so a 20dp monthly rate grows
 * to `20 × n` digits and takes quadratic time (hundreds of milliseconds even at `n = 1200`, and
 * seconds past `n = 5000`). Rounding intermediate products to 40 significant digits keeps 20 guard
 * digits beyond the rate's precision while running in microseconds.
 */
export function powPrec(base: Big, exponent: number): Big {
  let result = big(1);
  let factor = base;
  let remaining = exponent;
  while (remaining > 0) {
    if (remaining & 1) result = result.times(factor).prec(POW_SIGNIFICANT_DIGITS);
    remaining >>= 1;
    if (remaining > 0) factor = factor.times(factor).prec(POW_SIGNIFICANT_DIGITS);
  }
  return result;
}

/**
 * Interest for one month: `balance × bps / 120,000`, rounded once to 2dp.
 *
 * The division happens at the end, on the exact numerator, rather than
 * pre-dividing the rate: a 40-digit monthly rate still drifts by a couple of
 * cents over 360 rows.
 */
export function monthlyLoanInterest(balance: Big, annualInterestRateBps: number): number {
  return roundDisplay(balance.times(big(annualInterestRateBps)).div(MONTHLY_RATE_DIVISOR));
}

/** The French level payment, rounded to 2dp. */
function frenchLevelPayment(principal: number, annualInterestRateBps: number, termMonths: number): number {
  if (annualInterestRateBps === 0) return roundDisplay(big(principal).div(termMonths));

  const monthlyRate = big(annualInterestRateBps).div(MONTHLY_RATE_DIVISOR);
  const growth = powPrec(monthlyRate.plus(1), termMonths);
  return roundDisplay(big(principal).times(monthlyRate).times(growth).div(growth.minus(1)));
}

/**
 * The level payment that clears `balance` over `monthsLeft` instalments when the first of them
 * is charged at `openingRateBps` (the rate in force when its period opened) and every later one
 * at `paymentRateBps` (the rate in force on its due date, which then opens the next period).
 * With one rate this is the French level payment. Rounded to 2dp.
 *
 * Sizing the change month at the new rate too would overpay it: its interest is charged at the
 * opening rate, so the balance runs ahead and the schedule clears early, leaving negative rows.
 */
export function resizedLevelPayment(balance: number, openingRateBps: number, paymentRateBps: number, monthsLeft: number): number {
  if (!isValidLoanTerm(monthsLeft)) {
    throw new RangeError(`monthsLeft must be an integer between 1 and ${MAX_LOAN_TERM_MONTHS}`);
  }
  if (openingRateBps === paymentRateBps) return frenchLevelPayment(balance, paymentRateBps, monthsLeft);
  const firstMonthGrowth = big(openingRateBps).div(MONTHLY_RATE_DIVISOR).plus(1);
  const later = monthsLeft - 1;
  if (later === 0) return roundDisplay(big(balance).times(firstMonthGrowth));
  // balance·(1+i₀) = P + P·a(later, i), with a(k, i) the annuity factor (1 − (1+i)^−k) / i.
  const annuityFactor = paymentRateBps === 0
    ? big(later)
    : (() => {
        const rate = big(paymentRateBps).div(MONTHLY_RATE_DIVISOR);
        const growth = powPrec(rate.plus(1), later);
        return growth.minus(1).div(rate.times(growth));
      })();
  return roundDisplay(big(balance).times(firstMonthGrowth).div(annuityFactor.plus(1)));
}

/**
 * A calendar month later, keeping the original day of month where the target
 * month is long enough and clamping to its last day otherwise (31 Jan → 28/29
 * Feb, then 31 Mar again).
 */
export function addMonthsClamped(date: Date, months: number, dayOfMonth: number): Date {
  const year = date.getUTCFullYear();
  const month = date.getUTCMonth() + months;
  const lastDay = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  return new Date(Date.UTC(year, month, Math.min(dayOfMonth, lastDay)));
}

export function scheduledLoanPaymentDate(first: Date, monthOffset: number, dayOfMonth?: number): Date {
  return monthOffset === 0 ? first : addMonthsClamped(first, monthOffset, dayOfMonth ?? first.getUTCDate());
}

/*
 * Kept separate from `projectPayoff` in `payoff-projection.ts` on purpose: that walk
 * pays a fixed amount until the balance reaches zero (a projection), while this
 * one has a fixed contractual term and two methods, and its last row is an
 * adjustment. Sharing the loop would couple goal projections to loan contract
 * rules for little gain.
 */
export function buildAmortizationSchedule(input: AmortizationScheduleInput): AmortizationSchedule {
  if (!(input.principal > 0)) throw new RangeError('principal must be greater than zero');
  if (!isValidLoanTerm(input.termMonths)) {
    throw new RangeError(`termMonths must be an integer between 1 and ${MAX_LOAN_TERM_MONTHS}`);
  }
  if (!isLoanDateInRange(input.firstPaymentDate)) {
    throw new RangeError(`firstPaymentDate must fall between ${MIN_LOAN_YEAR} and ${MAX_LOAN_HORIZON_YEAR}`);
  }
  if (!isLoanTermWithinHorizon(input.firstPaymentDate, input.termMonths)) {
    throw new RangeError(`schedule horizon must not exceed ${MAX_LOAN_HORIZON_YEAR}`);
  }
  if (!Number.isFinite(input.annualInterestRateBps) || input.annualInterestRateBps < 0) {
    throw new RangeError('annualInterestRateBps must be zero or greater');
  }

  if (input.method === LoanAmortizationMethod.CONSTANT_PRINCIPAL) return walkConstantPrincipal(input);

  // A level payment rounded up by half a cent can clear the loan one month
  // early on a tiny balance. Step it down a cent until every non-final row
  // still leaves a positive balance, so the last row is the only adjustment.
  const periods = input.ratePeriods ?? [];
  const firstOpening = scheduledLoanPaymentDate(input.firstPaymentDate, -1, input.paymentDayOfMonth);
  let levelPayment = resizedLevelPayment(
    input.principal,
    resolveLoanRate(periods, firstOpening, input.annualInterestRateBps),
    resolveLoanRate(periods, input.firstPaymentDate, input.annualInterestRateBps),
    input.termMonths,
  );
  let result = walkFrench(input, levelPayment);
  let attempts = 0;
  while (result.rows.some((row, index) => index < result.rows.length - 1 && row.endingBalance < 0) && attempts < 100) {
    levelPayment = roundDisplay(big(levelPayment).minus(0.01));
    result = walkFrench(input, levelPayment);
    attempts += 1;
  }

  return result;
}

function walkConstantPrincipal(input: AmortizationScheduleInput): WalkResult {
  const rows: AmortizationScheduleRow[] = [];
  const principalPerMonth = roundDisplay(big(input.principal).div(input.termMonths));
  let balance = big(input.principal);
  let totalInterest = big(0);
  let totalPaid = big(0);

  for (let number = 1; number <= input.termMonths; number += 1) {
    const periodOpen = scheduledLoanPaymentDate(input.firstPaymentDate, number - 2, input.paymentDayOfMonth);
    const interest = monthlyLoanInterest(balance, resolveLoanRate(input.ratePeriods ?? [], periodOpen, input.annualInterestRateBps));
    const isLast = number === input.termMonths;
    // The last row takes the remaining balance, which is the residue of
    // rounding the constant principal to 2dp.
    const principal = isLast ? roundDisplay(balance) : principalPerMonth;
    const payment = roundDisplay(big(principal).plus(interest));
    const endingBalance = roundDisplay(balance.minus(principal));

    rows.push({
      date: scheduledLoanPaymentDate(input.firstPaymentDate, number - 1, input.paymentDayOfMonth),
      endingBalance,
      interest,
      number,
      payment,
      principal,
    });

    balance = big(endingBalance);
    totalInterest = totalInterest.plus(interest);
    totalPaid = totalPaid.plus(payment);
  }

  return { rows, totalInterest: roundDisplay(totalInterest), totalPaid: roundDisplay(totalPaid) };
}

/** Contract instalments due on or after the given date. */
export function remainingAmortization(rows: readonly AmortizationScheduleRow[], asOf: Date) {
  const cutoff = asOf.getTime();
  const remaining = rows.filter((row) => row.date.getTime() >= cutoff);
  return {
    contractInterest: sumMoney(remaining.map((row) => row.interest), DISPLAY_SCALE),
    contractMonths: remaining.length,
    nextRow: remaining.at(0),
  };
}

function walkFrench(input: AmortizationScheduleInput, firstLevelPayment: number): WalkResult {
  const rows: AmortizationScheduleRow[] = [];
  const periods = input.ratePeriods ?? [];
  let balance = big(input.principal);
  let levelPayment = firstLevelPayment;
  let previousPaymentRate: null | number = null;
  let totalInterest = big(0);
  let totalPaid = big(0);

  for (let number = 1; number <= input.termMonths; number += 1) {
    const date = scheduledLoanPaymentDate(input.firstPaymentDate, number - 1, input.paymentDayOfMonth);
    const periodOpen = scheduledLoanPaymentDate(input.firstPaymentDate, number - 2, input.paymentDayOfMonth);
    const openingRate = resolveLoanRate(periods, periodOpen, input.annualInterestRateBps);
    const interest = monthlyLoanInterest(balance, openingRate);
    // The payment changes only when the rate in force on a due date actually changes: a
    // repeated rate, or one dated after maturity, leaves every row as the fixed-rate schedule.
    const paymentRate = resolveLoanRate(periods, date, input.annualInterestRateBps);
    if (previousPaymentRate !== null && paymentRate !== previousPaymentRate) {
      levelPayment = resizedLevelPayment(roundDisplay(balance), openingRate, paymentRate, input.termMonths - number + 1);
    }
    previousPaymentRate = paymentRate;
    const isLast = number === input.termMonths;
    // The last row takes the remaining balance, which is where every earlier
    // row's rounding lands.
    const principal = isLast ? roundDisplay(balance) : roundDisplay(big(levelPayment).minus(interest));
    const payment = isLast ? roundDisplay(big(principal).plus(interest)) : levelPayment;
    const endingBalance = roundDisplay(balance.minus(principal));

    rows.push({ date, endingBalance, interest, number, payment, principal });

    balance = big(endingBalance);
    totalInterest = totalInterest.plus(interest);
    totalPaid = totalPaid.plus(payment);
  }

  return { rows, totalInterest: roundDisplay(totalInterest), totalPaid: roundDisplay(totalPaid) };
}
