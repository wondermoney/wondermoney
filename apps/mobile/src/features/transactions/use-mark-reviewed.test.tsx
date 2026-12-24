import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, renderHook, waitFor } from '@testing-library/react-native'
import type { ReactNode } from 'react'

import { invalidatedKeys, seedQueries } from '@/test/query-invalidation'

import { normalizePersistedTransactionIds, useMarkTransactionReviewed, useTransactionBulkActions } from './use-mark-reviewed'

const mockWrite = jest.fn()
jest.mock('@/components/providers/product-runtime-provider', () => ({ useProductRuntime: () => ({ runtime: { epochId: 12, apiClient: { write: mockWrite } } }) }))

describe('useMarkTransactionReviewed', () => {
  beforeEach(() => mockWrite.mockReset())
  it('uses guarded bulk PATCH once and invalidates only current-epoch transactions after commit', async () => {
    const client = new QueryClient({ defaultOptions: { mutations: { retry: 0 } } })
    const keys = [['transactions', 12, 'aggregate'], ['transactions', 11, 'aggregate'], ['account-insights', 12, 'cashflow'], ['accounts', 12]]
    seedQueries(client, keys)
    mockWrite.mockImplementation(async (_endpoint, options) => { options.commit(undefined); return undefined })
    const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>
    const hook = await renderHook(() => useMarkTransactionReviewed(), { wrapper })
    await act(async () => { await hook.result.current.mutateAsync(41) })
    expect(mockWrite).toHaveBeenCalledTimes(1)
    expect(mockWrite).toHaveBeenCalledWith(expect.objectContaining({ method: 'PATCH', path: '/v1/account/transaction' }), expect.objectContaining({ body: { transactionIds: [41], reviewed: true }, commit: expect.any(Function) }))
    // Being reviewed changes no total.
    expect(invalidatedKeys(client, keys)).toEqual(keys.slice(0, 1))
    await hook.unmount()
    client.clear()
  })
  it('rejects synthetic ids before transport', async () => {
    const client = new QueryClient()
    const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>
    const hook = await renderHook(() => useMarkTransactionReviewed(), { wrapper })
    await act(async () => { await expect(hook.result.current.mutateAsync(-4)).rejects.toThrow('positive persisted') })
    expect(mockWrite).not.toHaveBeenCalled()
    await hook.unmount()
    client.clear()
  })

  it('deduplicates and sorts category ids, omits reviewed, and refreshes what a category moves only on commit', async () => {
    const client = new QueryClient()
    const affected = [['transactions', 12, 'aggregate'], ['account-insights', 12, 'category-spending'], ['budgets', 'list', 12], ['budgets', 'month', 12, 1], ['recurring', 12, 'items'], ['reports', 12, 'cashflow'], ['insights', 12, 'current']]
    const keys = [...affected, ['accounts', 12], ['goals', 12], ['reports', 11, 'cashflow']]
    seedQueries(client, keys)
    let commit: (() => void) | undefined
    mockWrite.mockImplementation(async (_endpoint, options) => { commit = options.commit })
    const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>
    const hook = await renderHook(() => useTransactionBulkActions(), { wrapper })
    await act(async () => { await hook.result.current.mutateAsync({ type: 'category', transactionIds: [9, 2, 9], categoryId: 7 }) })
    expect(mockWrite).toHaveBeenCalledTimes(1)
    expect(mockWrite.mock.calls[0]?.[1].body).toEqual({ transactionIds: [2, 9], categoryId: '7' })
    expect(invalidatedKeys(client, keys)).toEqual([])
    await act(async () => { commit?.() })
    expect(invalidatedKeys(client, keys)).toEqual(affected)
    await hook.unmount(); client.clear()
  })

  it('sends a hidden=true PATCH for the hidden action and refreshes the totals and available balances that leave hidden rows out, not the booked figures', async () => {
    const client = new QueryClient()
    const affected = [['transactions', 12, 'aggregate'], ['account-insights', 12, 'metrics'], ['budgets', 'month', 12, 1], ['reports', 12, 'cashflow'], ['insights', 12, 'current'], ['accounts', 12]]
    const keys = [...affected, ['net-worth', 12], ['goals', 12], ['recurring', 12, 'items']]
    seedQueries(client, keys)
    let commit: (() => void) | undefined
    mockWrite.mockImplementation(async (_endpoint, options) => { commit = options.commit })
    const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>
    const hook = await renderHook(() => useTransactionBulkActions(), { wrapper })
    await act(async () => { await hook.result.current.mutateAsync({ type: 'hidden', transactionIds: [9, 2, 9] }) })
    expect(mockWrite).toHaveBeenCalledTimes(1)
    expect(mockWrite.mock.calls[0]?.[1].body).toEqual({ transactionIds: [2, 9], hidden: true })
    expect(invalidatedKeys(client, keys)).toEqual([])
    await act(async () => { commit?.() })
    expect(invalidatedKeys(client, keys)).toEqual(affected)
    await hook.unmount(); client.clear()
  })

  it('sends a hidden=false PATCH for the unhidden action', async () => {
    const client = new QueryClient()
    mockWrite.mockImplementation(async (_endpoint, options) => { options.commit(undefined); return undefined })
    const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>
    const hook = await renderHook(() => useTransactionBulkActions(), { wrapper })
    await act(async () => { await hook.result.current.mutateAsync({ type: 'unhidden', transactionIds: [4] }) })
    expect(mockWrite.mock.calls[0]?.[1].body).toEqual({ transactionIds: [4], hidden: false })
    await hook.unmount(); client.clear()
  })

  it('locks a pending selected set and never retries an ambiguous failure', async () => {
    const client = new QueryClient()
    let rejectWrite: ((reason: unknown) => void) | undefined
    mockWrite.mockImplementation(() => new Promise((_resolve, reject) => { rejectWrite = reject }))
    const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>
    const hook = await renderHook(() => useTransactionBulkActions(), { wrapper })
    let first!: Promise<unknown>
    await act(() => { first = hook.result.current.mutateAsync({ type: 'review', transactionIds: [4] }) })
    await waitFor(() => expect(mockWrite).toHaveBeenCalledTimes(1))
    await act(async () => { await expect(hook.result.current.mutateAsync({ type: 'review', transactionIds: [5] })).rejects.toThrow('already pending') })
    await act(async () => { rejectWrite?.(new Error('ambiguous')); await expect(first).rejects.toThrow('ambiguous') })
    expect(mockWrite).toHaveBeenCalledTimes(1)
    await hook.unmount(); client.clear()
  })

  it('rejects an empty set or any synthetic id before transport', () => {
    expect(() => normalizePersistedTransactionIds([])).toThrow('positive persisted')
    expect(() => normalizePersistedTransactionIds([4, 0, -2])).toThrow('positive persisted')
    expect(mockWrite).not.toHaveBeenCalled()
  })
  it('sends the list\'s server filters instead of ids for every matching row, scoped to one account on its ledger', async () => {
    const client = new QueryClient()
    mockWrite.mockResolvedValue(undefined)
    const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>
    const hook = await renderHook(() => useTransactionBulkActions(), { wrapper })
    await act(async () => { await hook.result.current.mutateAsync({ type: 'addTag', tagId: 5, filter: { needsReview: true, tagIds: [2, 3], limit: 500 }, accountId: 9 }) })
    expect(mockWrite.mock.calls[0]?.[1].body).toEqual({ filter: { unreviewedOnly: 'true', tagKeys: '2,3', accountKeys: '9' }, addTagIds: [5] })
    await hook.unmount(); client.clear()
  })
})
