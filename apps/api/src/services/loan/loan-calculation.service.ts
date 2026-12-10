import Big from 'big.js';

import { big, DISPLAY_SCALE, moneyEquals, roundDisplay, subtractMoney, sumMoney } from '@utils/money';

import { addMonthsClamped, monthlyLoanInterest, powPrec } from './amortization-schedule';
import { type LoanRatePeriodInput, resolveLoanRate } from './rate-resolver';
type ProgressBasis = 'OPENING_BALANCE' | 'ORIGINAL_PRINCIPAL';

const MONTHLY_RATE_DENOMINATOR = 120_000n; // 10,000 basis points per unit, spread over 12 months.

export function calculateLoanProgress(input: {
  openingPrincipalBalance: number;
  originalPrincipal?: number;
  outstandingPrincipal: number;
}): { progressBasis: ProgressBasis; progressPercentage: number; } {
  const basis = input.originalPrincipal ?? input.openingPrincipalBalance;
  const progress = basis === 0 ? 0 : ((basis - input.outstandingPrincipal) / basis) * 100;

  return {
    progressBasis: input.originalPrincipal != null ? 'ORIGINAL_PRINCIPAL' : 'OPENING_BALANCE',
    progressPercentage: progress,
  };
}

export function calculateNextPaymentDate(referenceDate: Date, paymentDayOfMonth: number): Date {
  const today = Date.UTC(referenceDate.getUTCFullYear(), referenceDate.getUTCMonth(), referenceDate.getUTCDate());
  const due = addMonthsClamped(referenceDate, 0, paymentDayOfMonth);
  return due.getTime() < today ? addMonthsClamped(referenceDate, 1, paymentDayOfMonth) : due;
}

export function calculateOutstandingPrincipal(input: {
  openingPrincipalBalance: number;
  principalDecreases?: number[];
  principalIncreases?: number[];
  principalRepayments?: number[];
}): number {
  const repayments = input.principalRepayments?.reduce((sum, value) => sum + value, 0) ?? 0;
  const increases = input.principalIncreases?.reduce((sum, value) => sum + value, 0) ?? 0;
  const decreases = input.principalDecreases?.reduce((sum, value) => sum + value, 0) ?? 0;

  return input.openingPrincipalBalance - repayments + increases - decreases;
}

export function calculateOutstandingPrincipalWithAdjustments(input: {
  adjustments?: { amount: number; effectiveDate?: Date | null; type: 'BALANCE_CORRECTION' | 'CAPITALIZED_INTEREST' | 'FEE' | 'PRINCIPAL_DECREASE' | 'PRINCIPAL_INCREASE' | 'WRITE_OFF' }[];
  asOfDate?: Date;
  openingPrincipalBalance: number;
  principalRepayments?: { amount: number; effectiveDate?: Date | null }[];
}): number {
  const isInScope = (event: { effectiveDate?: Date | null }) =>
    input.asOfDate == null || event.effectiveDate == null || event.effectiveDate <= input.asOfDate;
  const events = [
    ...(input.adjustments ?? []).filter(isInScope).map((adjustment) => ({ kind: 'adjustment' as const, ...adjustment })),
    ...(input.principalRepayments ?? []).filter(isInScope).map((repayment) => ({ kind: 'repayment' as const, ...repayment })),
  ].sort((a, b) => (a.effectiveDate?.getTime() ?? Number.POSITIVE_INFINITY) - (b.effectiveDate?.getTime() ?? Number.POSITIVE_INFINITY));

  // Accumulated exactly: a float running sum drifts (168382.32999999996 instead of
  // 168382.33), and that noise reached the DTO and every figure derived from it.
  let balance = big(input.openingPrincipalBalance);
  let correctionAppliedAt: null | number = null;

  for (const event of events) {
    const eventTime = event.effectiveDate?.getTime() ?? Number.POSITIVE_INFINITY;
    if (event.kind === 'adjustment') {
      switch (event.type) {
        case 'BALANCE_CORRECTION':
          balance = big(event.amount);
          correctionAppliedAt = eventTime;
          break;
        case 'CAPITALIZED_INTEREST':
        case 'FEE':
        case 'PRINCIPAL_INCREASE':
          if (correctionAppliedAt == null || eventTime >= correctionAppliedAt) balance = balance.plus(big(event.amount));
          break;
        case 'PRINCIPAL_DECREASE':
        case 'WRITE_OFF':
          if (correctionAppliedAt == null || eventTime >= correctionAppliedAt) balance = balance.minus(big(event.amount));
          break;
      }
    } else if (correctionAppliedAt == null || eventTime >= correctionAppliedAt) {
      balance = balance.minus(big(event.amount));
    }
  }

  return roundDisplay(balance);
}

function loanAmountUnits(amount: number): bigint {
  return BigInt(big(amount).toFixed(4).replace('.', ''));
}

/**
 * Months the balance takes to reach zero at the regular payment, from the annuity formula
 * n = -ln(1 - P·r / M) / ln(1 + r), rounded up (the last payment is a partial one).
 *
 * This is an estimate from the stored payment and rate, not the contract: when the stored
 * payment is below the annuity payment the contract implies (a stale payment after a rate
 * change, or a mistyped figure), the estimate honestly runs past the maturity date. Callers
 * compare it with the contract rather than this function capping it, because a capped
 * figure would hide that the payment no longer clears the loan on time.
 */
export function calculateRemainingTermMonths(input: {
  annualInterestRateBps: number;
  outstandingPrincipal: number;
  regularPaymentAmount: number;
}): null | number {
  const payment = loanAmountUnits(input.regularPaymentAmount);
  if (payment <= 0n) return null;
  const principal = loanAmountUnits(input.outstandingPrincipal);
  if (principal <= 0n) return 0;
  const rate = BigInt(input.annualInterestRateBps);
  if (rate === 0n) return Number((principal + payment - 1n) / payment);

  const interest = principal * rate;
  const scaledPayment = payment * MONTHLY_RATE_DENOMINATOR;
  const firstPrincipal = scaledPayment - interest;
  if (firstPrincipal <= 0n) return null;

  const monthlyRate = Number(rate) / Number(MONTHLY_RATE_DENOMINATOR);
  const months = Math.log1p(Number(interest) / Number(firstPrincipal)) / Math.log1p(monthlyRate);
  const tolerance = 8 * Number.EPSILON * months;
  const lower = Math.ceil(months - tolerance);
  if (lower === Math.ceil(months + tolerance)) return lower;

  // Use bounded-precision powers first, so long terms rarely need large integer powers.
  const LoanRateDecimal = Big();
  LoanRateDecimal.DP = 40;
  const growthFactor = new LoanRateDecimal(rate.toString()).div(MONTHLY_RATE_DENOMINATOR.toString()).plus(1);
  const target = big(scaledPayment.toString());
  const difference = powPrec(growthFactor, lower).times(firstPrincipal.toString()).minus(target);
  // Leave guard digits for rounding that accumulates during exponentiation.
  const beyondUncertainty = difference.abs().minus(target.times('1e-28'));
  if (beyondUncertainty.s === 1) return difference.s === 1 ? lower : lower + 1;

  // At a whole-month boundary, compare the annuity's growth factors with integers.
  const exponent = BigInt(lower);
  const paymentGrowth = firstPrincipal * (MONTHLY_RATE_DENOMINATOR + rate) ** exponent;
  const outstandingGrowth = scaledPayment * MONTHLY_RATE_DENOMINATOR ** exponent;
  return paymentGrowth >= outstandingGrowth ? lower : lower + 1;
}

export function estimateRepaymentAllocation(input: {
  annualInterestRateBps: number;
  outstandingPrincipal: number;
  paymentDate?: Date;
  periodOpeningDate?: Date;
  ratePeriods?: readonly LoanRatePeriodInput[];
  totalPaymentAmount: number;
}): {
  feeAmount: number;
  interestAmount: number;
  needsReview: boolean;
  negativeAmortization: boolean;
  principalAmount: number;
  totalPaymentAmount: number;
} {
  // Interest is money charged to a user and principal is the residual, so it absorbs every
  // upstream rounding error. Computed exactly and rounded once, at display scale (the loan
  // columns are 2dp).
  const periodOpeningDate = input.periodOpeningDate ?? (input.paymentDate
    ? addMonthsClamped(input.paymentDate, -1, input.paymentDate.getUTCDate())
    : undefined);
  const rate = periodOpeningDate
    ? resolveLoanRate(input.ratePeriods ?? [], periodOpeningDate, input.annualInterestRateBps)
    : input.annualInterestRateBps;
  const interestAmount = monthlyLoanInterest(big(input.outstandingPrincipal), rate);
  const principalAmount = subtractMoney(input.totalPaymentAmount, interestAmount, DISPLAY_SCALE);
  const negativeAmortization = principalAmount < 0;
  const cappedInterestAmount = negativeAmortization ? input.totalPaymentAmount : interestAmount;

  return {
    feeAmount: 0,
    interestAmount: cappedInterestAmount,
    needsReview: negativeAmortization,
    negativeAmortization,
    principalAmount: negativeAmortization ? 0 : principalAmount,
    totalPaymentAmount: input.totalPaymentAmount,
  };
}

export function validateRepaymentAllocation(input: {
  feeAmount: number;
  interestAmount: number;
  principalAmount: number;
  totalPaymentAmount: number;
}): { reason: 'ALLOCATION_TOTAL_MISMATCH'; valid: false; } | { valid: true } {
  // With exact arithmetic in the allocation above the parts sum to the whole exactly, so this
  // is a real equality check rather than a float-noise tolerance.
  const total = sumMoney([input.principalAmount, input.interestAmount, input.feeAmount], DISPLAY_SCALE);
  return moneyEquals(total, input.totalPaymentAmount, DISPLAY_SCALE)
    ? { valid: true }
    : { reason: 'ALLOCATION_TOTAL_MISMATCH', valid: false };
}
