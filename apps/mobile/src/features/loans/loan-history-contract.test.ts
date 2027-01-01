import { loanAdjustmentWriteSchema, loanHistoryEndpoints, loanRateWriteSchema } from './loan-history-contract'

describe('loan history', () => {
  it('accepts a zero lender balance but rejects negative balances, zero fees and invalid dates', () => {
    const input = { type: 'BALANCE_CORRECTION', amount: 0, effectiveDate: '2026-02-28' }
    expect(loanAdjustmentWriteSchema.parse(input)).toEqual(input)
    for (const change of [{ amount: -1 }, { type: 'FEE' }, { effectiveDate: '2026-02-30' }]) {
      expect(loanAdjustmentWriteSchema.safeParse({ ...input, ...change }).success).toBe(false)
    }
    expect(loanRateWriteSchema.safeParse({ effectiveDate: input.effectiveDate, annualInterestRateBps: 10001 }).success).toBe(false)
  })

  it('targets the selected loan only', () => {
    expect(() => loanHistoryEndpoints(0)).toThrow()
    const endpoints = loanHistoryEndpoints(7)
    expect(endpoints.schedule).toMatchObject({ method: 'GET', path: '/v1/loan/7/schedule' })
    expect(endpoints.rates).toMatchObject({ method: 'GET', path: '/v1/loan/7/rate-periods' })
    expect(endpoints.adjustments).toMatchObject({ method: 'GET', path: '/v1/loan/7/adjustments' })
    expect(endpoints.addAdjustment).toMatchObject({ method: 'POST', path: '/v1/loan/7/adjustments' })
    expect(endpoints.addRate).toMatchObject({ method: 'POST', path: '/v1/loan/7/rate-periods' })
  })
})
