import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { renderHook } from '@testing-library/react-native'
import type { PropsWithChildren } from 'react'

import { profileKey } from '@/features/self/query-keys'
import { transactionsKey } from '@/features/transactions/query-keys'
import { ApiError } from '@/lib/api/errors'

import type { RecordSettlementDraft } from './expense-groups-contract'
import { expenseGroupBalancesKey } from './query-keys'
import { useRecordSettlement, useShareExpense, useUpdateExpenseGroup, useUpdateGroupMember } from './use-expense-groups'

const mockWrite = jest.fn()
jest.mock('@/components/providers/product-runtime-provider', () => ({
  useProductRuntime: () => ({ runtime: { epochId: 3, apiClient: { write: mockWrite } }, blockAccess: jest.fn() }),
}))

const EPOCH = 3
const TRANSACTIONS = transactionsKey(EPOCH, { limit: 25 })
const BALANCES = expenseGroupBalancesKey(EPOCH, 4)
const PROFILE = profileKey(EPOCH)

async function hook<Value>(use: () => Value) {
  const client = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity }, mutations: { retry: 0, gcTime: Infinity } } })
  for (const key of [TRANSACTIONS, BALANCES, PROFILE]) client.setQueryData(key, {})
  const wrapper = ({ children }: PropsWithChildren) => <QueryClientProvider client={client}>{children}</QueryClientProvider>
  const { result } = await renderHook(use, { wrapper })
  const refreshed = () => [TRANSACTIONS, BALANCES, PROFILE].map((key) => client.getQueryState(key)!.isInvalidated)
  return { result, refreshed }
}

const accept = async (_endpoint: unknown, options: { commit: () => void }) => { options.commit(); return {} }
const settlement: RecordSettlementDraft = { fromMemberId: 2, toMemberId: 1, amount: '10', currencyCode: 'EUR', settledOn: '2026-11-03', transactionId: null, notes: '' }
const share = { groupId: 4, share: { transactionId: 41, paidByMemberId: 1, method: 'equal' as const, shares: [{ memberId: 1 }, { memberId: 2 }] } }

beforeEach(() => mockWrite.mockReset())

it('refreshes the transactions after a rename, since their shares carry the person’s name', async () => {
  mockWrite.mockImplementation(accept)
  const { result, refreshed } = await hook(useUpdateGroupMember)
  await result.current.mutateAsync({ groupId: 4, memberId: 3, person: { name: 'Samuel' } })
  expect(refreshed()).toEqual([true, true, false])
})

it('leaves the transactions alone after a change to the group itself', async () => {
  mockWrite.mockImplementation(accept)
  const { result, refreshed } = await hook(useUpdateExpenseGroup)
  await result.current.mutateAsync({ groupId: 4, name: 'Porto' })
  expect(refreshed()).toEqual([false, true, false])
})

describe('a write that failed', () => {
  it.each(['network', 'invalid-response'] as const)('may have been saved after "%s", so what it changes is read again', async (code) => {
    mockWrite.mockRejectedValue(new ApiError(code))
    const shared = await hook(useShareExpense)
    await expect(shared.result.current.mutateAsync(share)).rejects.toMatchObject({ code })
    expect(shared.refreshed()).toEqual([true, true, false])

    const settled = await hook(useRecordSettlement)
    await expect(settled.result.current.mutateAsync({ groupId: 4, settlement })).rejects.toMatchObject({ code })
    expect(settled.refreshed()).toEqual([true, true, false])
  })

  it('changed nothing when the API refused it', async () => {
    mockWrite.mockRejectedValue(new ApiError('http', 409, { serverCode: 'expense_group_transaction_conflict' }))
    const { result, refreshed } = await hook(useShareExpense)
    await expect(result.current.mutateAsync(share)).rejects.toMatchObject({ status: 409 })
    expect(refreshed()).toEqual([false, false, false])
  })
})
