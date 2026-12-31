export type LoanTermInput = {
  status: string;
  /** The contract's end, as an ISO date. */
  maturityDate?: string | null;
  /** The whole loan's length in months. */
  termMonths?: number | null;
  /** The API's payoff estimate at the stored payment and rate; null when it can't be made or never ends. */
  remainingTermMonthsEstimated?: number | null;
};

export type LoanTerm = {
  /**
   * What is left to run. `contract` counts the months to the maturity date; `estimate` is the
   * API's payoff estimate, used only when the loan has no maturity date.
   */
  remainingTerm: { months: number; basis: 'contract' | 'estimate' } | null;
  /**
   * The payoff estimate when it runs past the contract: the stored payment is below what clears
   * the balance by maturity (or within the original term). Say so, rather than show a remaining
   * term longer than the loan itself.
   */
  payoffBeyondContractMonths: number | null;
};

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

/** How long a loan has left, and whether its payment clears it in that time. Web and mobile show the same. */
export function loanTerm(loan: LoanTermInput, now: Date): LoanTerm {
  if (loan.status === 'PAID_OFF') return { remainingTerm: { months: 0, basis: 'estimate' }, payoffBeyondContractMonths: null };
  const estimate = loan.remainingTermMonthsEstimated ?? null;
  const contractMonths = loan.maturityDate ? monthsUntil(loan.maturityDate, now) : null;
  // Without a maturity date the original term is the only contract there is: no balance
  // can honestly have more left to run than the whole loan had.
  const limit = contractMonths ?? loan.termMonths ?? null;
  const beyond = estimate !== null && limit !== null && estimate > limit ? estimate : null;
  if (contractMonths !== null) return { remainingTerm: { months: contractMonths, basis: 'contract' }, payoffBeyondContractMonths: beyond };
  if (estimate !== null && beyond === null) return { remainingTerm: { months: estimate, basis: 'estimate' }, payoffBeyondContractMonths: null };
  return { remainingTerm: null, payoffBeyondContractMonths: beyond };
}
