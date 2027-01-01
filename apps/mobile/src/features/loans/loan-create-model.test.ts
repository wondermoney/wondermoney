import { buildLoanCreatePayload, type LoanCreateDraft } from './loan-create-model'

const draft: LoanCreateDraft = {
  name: ' Home loan ',
  type: 'MORTGAGE',
  currencyId: 1,
  openingPrincipalBalance: '250000',
  openingBalanceDate: '2026-01-01',
  includeInNetWorth: true,
}

describe('buildLoanCreatePayload', () => {
  it('rounds a half basis point up when storing a mortgage rate', () => {
    expect(buildLoanCreatePayload({ ...draft, annualInterestRateBps: '1.005' })).toMatchObject({
      success: true, payload: { annualInterestRateBps: 101 },
    })
  })

  it('trims text fields and coerces numeric strings into the write payload', () => {
    const result = buildLoanCreatePayload(draft)
    expect(result).toEqual({
      success: true,
      payload: {
        name: 'Home loan',
        type: 'MORTGAGE',
        currencyKey: 1,
        openingPrincipalBalance: 250_000,
        openingBalanceDate: '2026-01-01',
        includeInNetWorth: true,
      },
    })
  })

  it('omits optional fields entirely when left blank', () => {
    const result = buildLoanCreatePayload({ ...draft, providerName: '  ', regularPaymentAmount: '', paymentDayOfMonth: '', annualInterestRateBps: undefined, termMonths: '  ', notes: '' })
    expect(result.success).toBe(true)
    const payload = result.success ? result.payload : null
    expect(payload).not.toHaveProperty('providerName')
    expect(payload).not.toHaveProperty('regularPaymentAmount')
    expect(payload).not.toHaveProperty('annualInterestRateBps')
    expect(payload).not.toHaveProperty('termMonths')
    expect(payload).not.toHaveProperty('maturityDate')
    expect(payload).not.toHaveProperty('paymentDayOfMonth')
    expect(payload).not.toHaveProperty('notes')
  })

  it('includes trimmed optional fields and coerces their numeric values when provided', () => {
    const result = buildLoanCreatePayload({ ...draft, providerName: ' Wonder Bank ', regularPaymentAmount: '1200', annualInterestRateBps: '4.5', termMonths: '360', notes: ' Fixed rate ' })
    expect(result).toEqual({
      success: true,
      payload: {
        name: 'Home loan',
        type: 'MORTGAGE',
        currencyKey: 1,
        openingPrincipalBalance: 250_000,
        openingBalanceDate: '2026-01-01',
        includeInNetWorth: true,
        providerName: 'Wonder Bank',
        regularPaymentAmount: 1200,
        annualInterestRateBps: 450,
        termMonths: 360,
        maturityDate: '2056-01-01',
        notes: 'Fixed rate',
      },
    })
  })

  it.each([
    ['2027-01-29', '29', '2027-02-28'],
    ['2028-01-30', '30', '2028-02-29'],
    ['2028-03-31', '31', '2028-04-30'],
    ['2028-01-12', '31', '2028-02-12'],
  ])('adds the term to %s without changing payment day %s', (openingBalanceDate, paymentDayOfMonth, maturityDate) => {
    expect(buildLoanCreatePayload({ ...draft, openingBalanceDate, termMonths: '1', paymentDayOfMonth }))
      .toMatchObject({ success: true, payload: { paymentDayOfMonth: Number(paymentDayOfMonth), maturityDate } })
  })

  it.each(['0', '32', '1.5', '1e1'])('rejects invalid payment day %s', (paymentDayOfMonth) => {
    expect(buildLoanCreatePayload({ ...draft, paymentDayOfMonth }))
      .toEqual({ success: false, invalidFields: new Set(['paymentDayOfMonth']) })
  })

  it('flags the exact field when the type or currency choice is missing, before schema validation', () => {
    const noType = buildLoanCreatePayload({ ...draft, type: null })
    expect(noType).toEqual({ success: false, invalidFields: new Set(['type']) })
    const noCurrency = buildLoanCreatePayload({ ...draft, currencyId: null })
    expect(noCurrency).toEqual({ success: false, invalidFields: new Set(['currencyId']) })
  })

  it('defers numeric and date validation to the write schema, flagging the specific invalid field', () => {
    expect(buildLoanCreatePayload({ ...draft, name: '' })).toEqual({ success: false, invalidFields: new Set(['name']) })
    expect(buildLoanCreatePayload({ ...draft, openingPrincipalBalance: '0' })).toEqual({ success: false, invalidFields: new Set(['openingPrincipalBalance']) })
    expect(buildLoanCreatePayload({ ...draft, openingPrincipalBalance: 'not-a-number' })).toEqual({ success: false, invalidFields: new Set(['openingPrincipalBalance']) })
    expect(buildLoanCreatePayload({ ...draft, openingBalanceDate: 'not-a-date' })).toEqual({ success: false, invalidFields: new Set(['openingBalanceDate']) })
    expect(buildLoanCreatePayload({ ...draft, annualInterestRateBps: '101' })).toEqual({ success: false, invalidFields: new Set(['annualInterestRateBps']) })
    expect(buildLoanCreatePayload({ ...draft, termMonths: '0' })).toEqual({ success: false, invalidFields: new Set() })
  })

  it.each(['-0.001', '100.001'])('rejects entered rate %s even when it rounds inside the allowed range', (rate) => {
    expect(buildLoanCreatePayload({ ...draft, annualInterestRateBps: rate }))
      .toEqual({ success: false, invalidFields: new Set(['annualInterestRateBps']) })
  })
})
