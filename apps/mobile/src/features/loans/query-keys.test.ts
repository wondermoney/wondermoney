import { loanHistoryKey, loanKey, loanProjectionKey, loanRepaymentCandidatesKey, loanRepaymentsKey, loansKey } from './query-keys'

it('isolates every loan resource by authenticated epoch and loan id', () => {
  expect(loansKey(4)).toEqual(['loans', 'list', 4])
  expect(loanKey(4, 7)).toEqual(['loans', 'detail', 4, 7])
  expect(loanHistoryKey(4, 7)).toEqual(['loans', 'detail', 4, 7, 'history'])
  expect(loanRepaymentsKey(4, 7)).toEqual(['loans', 'repayments', 4, 7])
  expect(loanProjectionKey(4, 7)).toEqual(['loans', 'projection', 4, 7])
  expect(loanRepaymentCandidatesKey(4, 7)).toEqual(['loans', 'repayment-candidates', 4, 7])
})
