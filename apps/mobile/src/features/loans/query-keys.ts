export const loansKey = (epochId: number) => ['loans', 'list', epochId] as const
export const loanKey = (epochId: number, loanId: number) => ['loans', 'detail', epochId, loanId] as const
/** The schedule, adjustments and rate history. Under the detail key, so what changes the loan refreshes them too. */
export const loanHistoryKey = (epochId: number, loanId: number) => [...loanKey(epochId, loanId), 'history'] as const
export const loanRepaymentsKey = (epochId: number, loanId: number) => ['loans', 'repayments', epochId, loanId] as const
export const loanProjectionKey = (epochId: number, loanId: number) => ['loans', 'projection', epochId, loanId] as const
export const loanRepaymentCandidatesKey = (epochId: number, loanId: number) => ['loans', 'repayment-candidates', epochId, loanId] as const
export const loanOverviewKey = (epochId: number) => ['loans', 'overview', epochId] as const
