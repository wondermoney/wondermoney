export type LoanTermInput = {
  status: string;
  /** The day the opening balance was owed, as an ISO date: the term counts from it. */
  openingBalanceDate?: string | null;
  /** The contract's end, as an ISO date. Older loans may have no date. */
  maturityDate?: string | null;
  /** The whole loan's length in months. */
  termMonths?: number | null;
  outstandingPrincipal?: number | null;
  regularPaymentAmount?: number | null;
  annualInterestRateBps?: number | null;
  /**
   * The API's payoff estimate at the stored payment and today's rate. With a balance, a rate and a
   * payment, null means that the payment does not cover the interest.
   */
  remainingTermMonthsEstimated?: number | null;
};

/**
 * The API's payoff projection, which also knows the rate changes entered ahead of time.
 * `unavailable`: the API has none for this loan, or it could not be read.
 */
export type LoanProjectionState = 'loading' | 'unavailable' | { aheadOrBehindMonths: number | null };

export type LoanTerm = {
  /**
   * What is left to run. `contract` counts the months to the end of the contract; `estimate` is
   * the API's payoff estimate, used only when the loan has neither a maturity date nor a term.
   */
  remainingTerm: { months: number; basis: 'contract' | 'estimate' } | null;
  /** The payoff estimate when it runs well past the contract: the payment is too low to clear the balance in time. */
  payoffBeyondContractMonths: number | null;
  /** The payment does not even cover the interest, so the loan never ends. */
  paymentBelowInterest: boolean;
};

/**
 * How far past the contract a healthy loan's figures can put its end: a month from the rounding of
 * the instalment, and another while a payment that is due is not linked yet.
 */
const TOLERATED_MONTHS = 2;

/** Whole monthly payments left between `now` and the maturity date; never negative, null for a date that can't be read. */
export function monthsUntil(maturityDate: string, now: Date): number | null {
  const maturity = new Date(maturityDate);
  if (Number.isNaN(maturity.getTime())) return null;
  const months =
    (maturity.getUTCFullYear() - now.getUTCFullYear()) * 12 +
    (maturity.getUTCMonth() - now.getUTCMonth()) +
    (maturity.getUTCDate() > now.getUTCDate() ? 1 : 0);
  return Math.max(0, months);
}

/** Both loan forms and the remaining-term calculation count from the opening day, clamped to the last day of the target month. */
export function loanMaturityDate(openingBalanceDate: string | null | undefined, termMonths: number | null | undefined): string | undefined {
  if (!openingBalanceDate || !termMonths || !Number.isInteger(termMonths) || termMonths < 1 || termMonths > 1200) return undefined;
  const opening = new Date(openingBalanceDate);
  if (Number.isNaN(opening.getTime()) || opening.toISOString().slice(0, 10) !== openingBalanceDate.slice(0, 10)) return undefined;
  const year = opening.getUTCFullYear();
  const month = opening.getUTCMonth() + termMonths;
  const lastDay = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  return new Date(Date.UTC(year, month, Math.min(opening.getUTCDate(), lastDay))).toISOString().slice(0, 10);
}

/**
 * How long a loan has left, and whether its payment clears it in that time. Web and mobile show the
 * same. Nothing is said about the payment until the projection has been read, because it can
 * withdraw the warning: a rate about to fall may bring the loan back within its term.
 */
export function loanTerm(loan: LoanTermInput, projection: LoanProjectionState, now: Date): LoanTerm {
  const quiet = { payoffBeyondContractMonths: null, paymentBelowInterest: false };
  if (loan.status === 'PAID_OFF') return { remainingTerm: { months: 0, basis: 'estimate' }, ...quiet };

  const estimate = loan.remainingTermMonthsEstimated ?? null;
  const end = loan.maturityDate || loanMaturityDate(loan.openingBalanceDate, loan.termMonths);
  const contractMonths = end ? monthsUntil(end, now) : null;
  const remainingTerm: LoanTerm['remainingTerm'] =
    contractMonths !== null ? { months: contractMonths, basis: 'contract' } : estimate !== null ? { months: estimate, basis: 'estimate' } : null;

  const projectedInTime = typeof projection === 'object' && projection.aheadOrBehindMonths !== null && projection.aheadOrBehindMonths >= -TOLERATED_MONTHS;
  if (loan.status !== 'ACTIVE' || projection === 'loading' || projectedInTime) return { remainingTerm, ...quiet };

  return {
    remainingTerm,
    payoffBeyondContractMonths: estimate !== null && contractMonths !== null && estimate > contractMonths + TOLERATED_MONTHS ? estimate : null,
    paymentBelowInterest:
      estimate === null && (loan.outstandingPrincipal ?? 0) > 0 && (loan.regularPaymentAmount ?? 0) > 0 && loan.annualInterestRateBps != null,
  };
}
