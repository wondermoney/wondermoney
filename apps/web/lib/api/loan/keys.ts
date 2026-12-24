/** A prefix of everything about one loan, whichever loan it is. */
export const loanDetailsRootKey = ["loan"] as const;

/**
 * The loan query keys. A loan is keyed by its numeric `loanKey`: a page that
 * reads its id from the route converts it once, since `["loan", "5"]` and the
 * `["loan", 5]` every mutation refreshes are different queries.
 */
export const loanKeys = {
  /** The loans list; a prefix of the overview too. */
  all: ["loans"] as const,
  overview: () => [...loanKeys.all, "overview"] as const,
  /** The loan, and a prefix of everything under it. */
  detail: (loanId: number) => [...loanDetailsRootKey, loanId] as const,
  repayments: (loanId: number) =>
    [...loanKeys.detail(loanId), "repayments"] as const,
  repaymentCandidates: (loanId: number, filters: object = {}) =>
    [...loanKeys.detail(loanId), "repayment-candidates", filters] as const,
  schedule: (loanId: number) =>
    [...loanKeys.detail(loanId), "schedule"] as const,
  projection: (loanId: number, filters: object = {}) =>
    [...loanKeys.detail(loanId), "projection", filters] as const,
  adjustments: (loanId: number) =>
    [...loanKeys.detail(loanId), "adjustments"] as const,
  ratePeriods: (loanId: number) =>
    [...loanKeys.detail(loanId), "rate-periods"] as const,
};
