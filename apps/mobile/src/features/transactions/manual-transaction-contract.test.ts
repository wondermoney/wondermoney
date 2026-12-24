import { formatTransactionDate, localCalendarDay } from '@/lib/dates/transaction-date'
import { inTimeZone } from '@/test/time-zone'

import {
  createManualTransactionEndpoint,
  createTransactionMerchantsEndpoint,
  freezeManualTransaction,
  settlementCurrenciesEndpoint,
  settlementCurrenciesResponseSchema,
  transactionMerchantsResponseSchema,
  transactionTypesEndpoint,
  transactionTypesResponseSchema,
} from './manual-transaction-contract'

describe('manual transaction contract', () => {
  const valid = {
    accountId: 7,
    transactionDate: '2026-07-19',
    transactionTypeId: 3,
    settlementAmount: '12.50',
    settlementCurrencyId: 151,
    existingMerchantId: 9,
    newMerchantName: 'ignored because the existing merchant wins',
    categoryId: 4,
    description: '  Lunch  ',
    notes: '  Split with Ana  ',
  }

  it('freezes the exact mixed API body, prefers an existing merchant, and accepts empty 201', () => {
    const frozen = freezeManualTransaction(valid, new Date('2026-07-20T10:00:00Z'))
    expect(frozen).toEqual({
      accountId: 7,
      payload: {
        transactionDate: '2026-07-19T00:00:00.000Z',
        transactionTypeId: '3',
        settlementAmount: '12.50',
        settlementCurrencyId: '151',
        transactionMerchantId: 9,
        categoryId: '4',
        description: 'Lunch',
        notes: 'Split with Ana',
      },
    })
    const endpoint = createManualTransactionEndpoint(7)
    expect(endpoint).toMatchObject({ method: 'POST', path: '/v1/account/7/transaction' })
    expect(endpoint.schema.parse(undefined)).toBeUndefined()
    expect(() => endpoint.schema.parse({ transactionKey: 1 })).toThrow()
  })

  it.each([
    ['future date', { ...valid, transactionDate: '2026-07-21' }],
    ['signed amount', { ...valid, settlementAmount: '-12.5' }],
    ['positive sign', { ...valid, settlementAmount: '+12.5' }],
    ['nonfinite amount', { ...valid, settlementAmount: 'Infinity' }],
    ['zero amount', { ...valid, settlementAmount: '0' }],
    ['missing merchant', { ...valid, existingMerchantId: null, newMerchantName: '   ' }],
  ])('rejects %s before dispatch', (_label, draft) => {
    expect(() => freezeManualTransaction(draft, new Date('2026-07-20T10:00:00Z'))).toThrow()
  })

  describe.each(['Pacific/Honolulu', 'America/St_Johns', 'UTC', 'Asia/Kolkata', 'Pacific/Tongatapu'])('with the phone in %s', (zone) => {
    inTimeZone(zone)

    it('stores an entry of the last day of July on that day, for the list and the month', () => {
      const { payload } = freezeManualTransaction({ ...valid, transactionDate: '2026-07-31' }, new Date(2026, 6, 31, 23, 30))
      expect(localCalendarDay(payload.transactionDate)).toBe('2026-07-31')
      expect(formatTransactionDate(payload.transactionDate, 'en-US')).toBe('Jul 31, 2026')
    })

    it('takes today from the first minute of the day, and never tomorrow', () => {
      const now = new Date(2026, 6, 31, 0, 1)
      expect(localCalendarDay(freezeManualTransaction({ ...valid, transactionDate: '2026-07-31' }, now).payload.transactionDate)).toBe('2026-07-31')
      expect(() => freezeManualTransaction({ ...valid, transactionDate: '2026-08-01' }, now)).toThrow('nonfuture')
    })
  })

  it('refuses a day that is not on the calendar', () => {
    expect(() => freezeManualTransaction({ ...valid, transactionDate: '2026-02-30' }, new Date('2026-07-20T10:00:00Z'))).toThrow('nonfuture')
  })

  it('uses tolerant metadata schemas and bounded encoded merchant search', () => {
    expect(transactionTypesEndpoint.path).toBe('/v1/account/transaction-types')
    expect(settlementCurrenciesEndpoint.path).toBe('/v1/account/currencies')
    expect(createTransactionMerchantsEndpoint(' Café & Co ', 20).path).toBe('/v1/account/transaction-merchants?search=Caf%C3%A9%20%26%20Co&limit=20')
    expect(transactionTypesResponseSchema.parse({ transactionTypes: [{ transactionTypeKey: 1, name: 'payment' }] })).toBeTruthy()
    expect(settlementCurrenciesResponseSchema.parse({ currencies: [{ currencyKey: 151, code: 'EUR', description: 'Euro' }] })).toBeTruthy()
    expect(transactionMerchantsResponseSchema.parse({ transactionMerchants: [{ transactionMerchantKey: 2, name: 'Cafe' }] })).toBeTruthy()
    expect(transactionTypesResponseSchema.parse({ transactionTypes: [{ transactionTypeKey: 1, name: 'payment', extra: true }] })).toEqual({ transactionTypes: [{ transactionTypeKey: 1, name: 'payment' }] })
    expect(settlementCurrenciesResponseSchema.parse({ currencies: [{ currencyKey: 151, code: 'EUR', description: 'Euro', symbol: '€' }], extra: 1 })).toEqual({ currencies: [{ currencyKey: 151, code: 'EUR', description: 'Euro' }] })
    expect(transactionMerchantsResponseSchema.parse({ transactionMerchants: [{ transactionMerchantKey: 2, name: 'Cafe', logo: null }] })).toEqual({ transactionMerchants: [{ transactionMerchantKey: 2, name: 'Cafe' }] })
    expect(() => createTransactionMerchantsEndpoint('x'.repeat(201))).toThrow()
    expect(transactionMerchantsResponseSchema.parse({ transactionMerchants: [{ transactionMerchantKey: 3, name: 'M'.repeat(255) }] }).transactionMerchants[0]!.name).toHaveLength(255)
    expect(() => createTransactionMerchantsEndpoint('', 51)).toThrow()
  })
})
