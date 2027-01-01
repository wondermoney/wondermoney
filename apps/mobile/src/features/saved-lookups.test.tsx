import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { renderHook } from '@testing-library/react-native'
import type { ReactNode } from 'react'

import { useSavedInGroups } from './expense-groups/use-expense-groups'
import { useCreateInstallmentPlan } from './installments/use-installment-plan-mutations'
import { useCreateLoan } from './loans/use-create-loan'
import { useCreateCryptoWallet } from './manual-assets/use-crypto-wallet-writes'
import { useCreateManualAsset } from './manual-assets/use-manual-asset-writes'
import { useCreatePortfolioTransaction } from './portfolios/use-create-portfolio-transaction'
import { useCreateRule } from './rules/use-rules'

/**
 * Each of these adds something the API would add again. After a save without an answer they read
 * the server's list, not the cached one, to say whether it arrived.
 */

const mockRead = jest.fn()
jest.mock('@/components/providers/product-runtime-provider', () => ({
  useProductRuntime: () => ({ runtime: { epochId: 8, apiClient: { read: mockRead, write: jest.fn() } }, blockAccess: jest.fn() }),
}))

const trade = (symbol: string, type: number) => ({ itemType: 'TRANSACTION', financialAssetKey: { symbol }, financialTransactionTypeKey: { financialTransactionTypeKey: type }, quantity: -10 })
const tradeDraft = { assetSymbol: 'AAPL.US', financialTransactionTypeId: 3, notes: '', quantity: '10', settlementCurrencyId: 2, transactionDate: '2026-08-01', unitPrice: '150.25' }
const settlement = { fromMemberId: 2, toMemberId: 1, amount: '10.50', currencyCode: 'EUR', settledOn: '2026-11-03', transactionId: null, notes: '' }
const settled = { fromMemberKey: 2, toMemberKey: 1, amount: 10.5, currencyCode: 'EUR', settledOn: '2026-11-03' }
const loan = { name: ' Car loan ', type: 'CAR_LOAN' } as never
const plan = { accountKey: 7, description: 'Phone shop', purchaseDate: '2026-09-15', totalAmount: 300, installmentCount: 6 }

type Case = readonly [name: string, use: () => () => Promise<boolean>, path: string, there: unknown, other: unknown]

const CASES: readonly Case[] = [
  ['a loan', () => { const { isSaved } = useCreateLoan(); return () => isSaved(loan) }, '/v1/loan',
    { loans: [{ name: 'Car loan', type: 'CAR_LOAN' }] }, { loans: [{ name: 'Car loan', type: 'MORTGAGE' }, { name: 'Home', type: 'CAR_LOAN' }] }],
  ['an asset', () => { const { isSaved } = useCreateManualAsset(); return () => isSaved({ name: 'Boat', kind: 'vehicle' } as never) }, '/v1/manual-assets',
    { assets: [{ name: 'Boat', kind: 'vehicle' }] }, { assets: [{ name: 'Boat', kind: 'other' }] }],
  ['a wallet', () => { const { isSaved } = useCreateCryptoWallet(); return () => isSaved({ name: 'Cold storage', addresses: [] }) }, '/v1/manual-assets',
    { assets: [{ name: 'Cold storage', kind: 'crypto_wallet' }] }, { assets: [{ name: 'Cold storage', kind: 'other' }] }],
  ['an installment plan', () => { const { isSaved } = useCreateInstallmentPlan(); return () => isSaved(plan) }, '/v1/installment-plans?accountId=7',
    { installmentPlans: [plan] }, { installmentPlans: [{ ...plan, purchaseDate: '2026-09-16' }] }],
  // The list names no exchange and gives a sale's quantity below zero.
  ['a trade', () => { const { isSaved } = useCreatePortfolioTransaction(7); return () => isSaved(tradeDraft) }, '/v1/portfolio/7/transactions',
    { transactions: [trade('AAPL', 3)] }, { transactions: [trade('AAPL', 1), trade('MSFT', 3)] }],
  ['a rule', () => { const { isSaved } = useCreateRule(); return () => isSaved({ name: 'Corner shop' } as never) }, '/v1/rule',
    { rules: [{ name: 'Corner shop' }] }, { rules: [{ name: 'Bakery' }] }],
  ['a group', () => { const saved = useSavedInGroups(); return () => saved.group({ name: 'Trip', currencyCode: 'EUR', people: [], householdMemberIds: [] }) }, '/v1/expense-groups',
    { groups: [{ name: 'Trip' }] }, { groups: [] }],
  ['someone in a group', () => { const saved = useSavedInGroups(); return () => saved.member(4, { name: 'Sam' }) }, '/v1/expense-groups/4',
    { group: { members: [{ name: 'Sam', appuserKey: null }] } }, { group: { members: [{ name: 'Alex', appuserKey: null }] } }],
  ['a household member in a group', () => { const saved = useSavedInGroups(); return () => saved.member(4, { name: '', householdMemberId: 5 }) }, '/v1/expense-groups/4',
    { group: { members: [{ name: 'Sam', appuserKey: 5 }] } }, { group: { members: [{ name: '', appuserKey: 6 }] } }],
  ['a settlement', () => { const saved = useSavedInGroups(); return () => saved.settlement(4, settlement) }, '/v1/expense-groups/4/settlements',
    { settlements: [settled] }, { settlements: [{ ...settled, amount: 10 }, { ...settled, fromMemberKey: 3 }] }],
]

const lookUp = async (use: Case[1]) => {
  const client = new QueryClient()
  const { result } = await renderHook(use, { wrapper: ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider> })
  return { client, isSaved: result.current }
}

describe('whether a save without an answer arrived', () => {
  beforeEach(() => mockRead.mockReset())

  it.each(CASES)('finds %s, and refreshes what shows it', async (_name, use, path, there) => {
    mockRead.mockResolvedValue(there)
    const { client, isSaved } = await lookUp(use)
    const invalidate = jest.spyOn(client, 'invalidateQueries')
    await expect(isSaved()).resolves.toBe(true)
    expect(mockRead).toHaveBeenCalledTimes(1)
    expect(mockRead.mock.calls[0][0].path.startsWith(path)).toBe(true)
    expect(invalidate).toHaveBeenCalled()
  })

  it.each(CASES)('does not take something else for %s', async (_name, use, _path, _there, other) => {
    mockRead.mockResolvedValue(other)
    const { isSaved } = await lookUp(use)
    await expect(isSaved()).resolves.toBe(false)
  })

  it.each(CASES)('says that it could not check %s', async (_name, use) => {
    mockRead.mockRejectedValue(new Error('offline'))
    const { isSaved } = await lookUp(use)
    await expect(isSaved()).rejects.toThrow('offline')
  })

  it('reads every page of the day of a trade', async () => {
    mockRead.mockResolvedValueOnce({ transactions: [trade('MSFT', 3)], nextCursor: 'next' }).mockResolvedValueOnce({ transactions: [trade('AAPL', 3)], nextCursor: null })
    const { isSaved } = await lookUp(CASES[4]![1])
    await expect(isSaved()).resolves.toBe(true)
    expect(mockRead.mock.calls[0][0].path).toContain('fromDate=')
    expect(mockRead.mock.calls[1][0].path).toContain('cursor=next')
  })
})
