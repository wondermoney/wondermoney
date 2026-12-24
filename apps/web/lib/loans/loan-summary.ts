import type { LoanDetail } from "@/lib/api/loan/types";

export interface LoanSummary {
  principal: number;
  outstanding: number;
  payment: number | null;
  /** Basis points, as the API sends it. */
  rate: number | null;
  remaining: number | null;
  /** 0..100. */
  progress: number;
}

const clamp = (value: number) => Math.max(0, Math.min(100, value));

/**
 * The loan detail page's figures.
 *
 * Progress is the API's `progressPercentage` whenever it sends one: the API
 * picks the basis (`progressBasis`, e.g. the original principal) and the
 * page used to recompute it against the opening balance instead, which for a
 * loan tracked part-way through read as 0% repaid on a mortgage 23% paid off.
 * The opening-balance figure is kept only as the fallback for a response
 * without it.
 */
export function loanSummary(loan: LoanDetail, now = new Date()): LoanSummary {
  const principal = loan.openingPrincipalBalance ?? 0;
  const outstanding = loan.outstandingPrincipal ?? 0;
  const fromOpening =
    principal > 0 ? ((principal - outstanding) / principal) * 100 : 0;
  const progress =
    typeof loan.progressPercentage === "number" &&
    Number.isFinite(loan.progressPercentage)
      ? loan.progressPercentage
      : fromOpening;

  return {
    principal,
    outstanding,
    payment: loan.regularPaymentAmount ?? null,
    rate: loan.annualInterestRateBps ?? null,
    remaining: remainingMonths(loan, now),
    progress: clamp(progress),
  };
}

function remainingMonths(loan: LoanDetail, now: Date): number | null {
  if (loan.status === "PAID_OFF") return 0;
  if (loan.maturityDate) {
    const maturity = new Date(loan.maturityDate);
    if (Number.isFinite(maturity.getTime())) {
      const months =
        (maturity.getUTCFullYear() - now.getUTCFullYear()) * 12 +
        maturity.getUTCMonth() -
        now.getUTCMonth();
      return Math.max(
        0,
        months + Number(maturity.getUTCDate() > now.getUTCDate()),
      );
    }
  }
  const estimate = loan.remainingTermMonthsEstimated ?? null;
  return estimate !== null &&
    loan.termMonths != null &&
    estimate > loan.termMonths
    ? null
    : estimate;
}
