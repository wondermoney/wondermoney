import { renderHook } from '@testing-library/react-native'

import { initMobileI18n } from '@/lib/i18n'

import type { TransactionDto } from './transactions-contract'
import { useTransferAmount } from './use-transfer-amount'

let mockHidden = false
jest.mock('@/lib/privacy/privacy-mode', () => ({ usePrivacyMode: () => ({ hidden: mockHidden }) }))

const row = (transactionKey: number, name: string, fields: object = {}) => ({
  transactionKey, transactionTypeKey: { name }, settlementAmount: -50, settlementCurrencyKey: { code: 'EUR' }, ...fields,
}) as unknown as TransactionDto

describe('useTransferAmount', () => {
  beforeAll(async () => { await initMobileI18n('en') })

  it.each([
    ['the one payment', [1], '€50.00'],
    ['its edited amount', [2], '€41.95'],
    ['the one transfer among others', [1, 3], '€50.00'],
    ['nothing for several transfers', [1, 2], undefined],
    ['nothing when a row is not on screen', [1, 99], undefined],
    ['nothing without a currency', [4], undefined],
  ])('names %s', async (_case, ids, text) => {
    const rows = [
      row(1, 'TRANSFER_OUT'), row(2, 'TRANSFER_OUT', { editedSettlementAmount: -41.95 }),
      row(3, 'PAYMENT'), row(4, 'TRANSFER_OUT', { settlementCurrencyKey: null }),
    ]
    const hook = await renderHook(() => useTransferAmount(rows))
    expect(hook.result.current(ids)).toBe(text)
  })

  it('hides the amount while amounts are hidden', async () => {
    mockHidden = true
    const hook = await renderHook(() => useTransferAmount([row(1, 'TRANSFER_OUT')]))
    expect(hook.result.current([1])).toBe('€•••••')
    mockHidden = false
  })
})
