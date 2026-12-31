import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { renderHook, waitFor } from '@testing-library/react-native'
import type { ReactNode } from 'react'

import { ApiError } from '@/lib/api/errors'

import { transactionsKey } from './query-keys'
import { inTimeZone } from '@/test/time-zone'

import { useTransactions } from './use-transactions'

const mockRead = jest.fn()
const mockBlockAccess = jest.fn()
let mockEpochId = 9
jest.mock('@/components/providers/product-runtime-provider', () => ({ useProductRuntime: () => ({ runtime: { epochId: mockEpochId, apiClient: { read: mockRead } }, blockAccess: mockBlockAccess }) }))
const setup = () => { const client = new QueryClient({ defaultOptions: { queries: { retry: false } } }); return { client, wrapper: ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider> } }

describe('useTransactions', () => {
  inTimeZone('Asia/Tokyo')
  beforeEach(() => { mockRead.mockReset(); mockBlockAccess.mockReset(); mockEpochId = 9 })
  it('uses filter/account-aware reads and caches under the current epoch', async () => {
    mockRead.mockResolvedValue({ transactions: [] })
    const { client, wrapper } = setup()
    const hook = await renderHook(() => useTransactions({ needsReview: true }, 7), { wrapper })
    await waitFor(() => expect(hook.result.current.data).toEqual({ transactions: [], total: null, totalAmount: null, completeness: null, hasMore: false }))
    expect(mockRead).toHaveBeenCalledWith(expect.objectContaining({ path: '/v1/account/7/transaction?unreviewedOnly=true&timezone=Asia%2FTokyo&accountId=7' }))
    expect(client.getQueryCache().findAll({ queryKey: ['transactions', 9] })).toHaveLength(1)
    await hook.unmount(); client.clear()
  })
  it.each(['invalid-response', 'mfa-required'] as const)('suppresses invalid/access data for %s', async (code) => {
    mockRead.mockRejectedValue(new ApiError(code))
    const { client, wrapper } = setup()
    const hook = await renderHook(() => useTransactions({}), { wrapper })
    await waitFor(() => expect(hook.result.current.isError).toBe(true))
    expect(hook.result.current.data).toBeUndefined()
    expect(hook.result.current.isAccessTransition).toBe(code !== 'invalid-response')
    expect(mockBlockAccess).toHaveBeenCalledTimes(code === 'invalid-response' ? 0 : 1)
    await hook.unmount(); client.clear()
  })
  it('reaches every row, a page at a time, keeping the first page\'s count', async () => {
    // 230 rows answered 100 at a time, as the API does; it counts only on the first page.
    mockRead.mockImplementation(async (endpoint: { path: string }) => {
      const cursor = /[?&]cursor=(\d+)/.exec(endpoint.path)?.[1]
      const start = cursor ? Number(cursor) : 0
      const end = Math.min(start + 100, 230)
      return {
        transactions: Array.from({ length: end - start }, (_, index) => ({ transactionKey: start + index + 1 })),
        total: cursor ? null : 230,
        ...(cursor ? {} : { totalAmount: -12.5, completeness: { currencyCode: 'EUR', isComplete: true } }),
        nextCursor: end < 230 ? String(end) : null,
      }
    })
    const { client, wrapper } = setup()
    const hook = await renderHook(() => useTransactions({ needsReview: true }), { wrapper })
    await waitFor(() => expect(hook.result.current.data?.transactions).toHaveLength(100))
    expect(hook.result.current.data).toMatchObject({ total: 230, hasMore: true })

    await hook.result.current.fetchNextPage()
    await waitFor(() => expect(hook.result.current.data?.transactions).toHaveLength(200))
    await hook.result.current.fetchNextPage()
    await waitFor(() => expect(hook.result.current.data?.hasMore).toBe(false))
    expect(hook.result.current.data).toMatchObject({ total: 230, totalAmount: -12.5, completeness: { currencyCode: 'EUR' } })

    expect(hook.result.current.data?.transactions.map((row) => row.transactionKey)).toEqual(Array.from({ length: 230 }, (_, index) => index + 1))
    expect(hook.result.current.data?.total).toBe(230)
    expect(mockRead.mock.calls.map(([endpoint]: [{ path: string }]) => endpoint.path)).toEqual([
      '/v1/account/transaction?unreviewedOnly=true&timezone=Asia%2FTokyo',
      '/v1/account/transaction?unreviewedOnly=true&timezone=Asia%2FTokyo&cursor=100',
      '/v1/account/transaction?unreviewedOnly=true&timezone=Asia%2FTokyo&cursor=200',
    ])
    await hook.unmount(); client.clear()
  })
    // The review lead reads `{ needsReview }` as one page under the same filters; opening the review
  // list after it must not find a single page where it expects pages (or the other way round).
  it('keeps its pages apart from a single page of the same filters', async () => {
    mockRead.mockResolvedValue({ transactions: [{ transactionKey: 7 }], total: 1, nextCursor: null })
    const { client, wrapper } = setup()
    client.setQueryData(transactionsKey(9, { needsReview: true }), { transactions: [{ transactionKey: 7 }], total: 1 })
    const hook = await renderHook(() => useTransactions({ needsReview: true, limit: 100 }), { wrapper })
    await waitFor(() => expect(hook.result.current.data).toEqual({ transactions: [{ transactionKey: 7 }], total: 1, totalAmount: null, completeness: null, hasMore: false }))
    expect(client.getQueryData(transactionsKey(9, { needsReview: true }))).toEqual({ transactions: [{ transactionKey: 7 }], total: 1 })
    await hook.unmount(); client.clear()
  })
  it('does not request an invalid account id', async () => {
    const { client, wrapper } = setup()
    const hook = await renderHook(() => useTransactions({}, 0), { wrapper })
    expect(hook.result.current.isInvalidAccountId).toBe(true)
    expect(mockRead).not.toHaveBeenCalled()
    await hook.unmount(); client.clear()
  })
})
