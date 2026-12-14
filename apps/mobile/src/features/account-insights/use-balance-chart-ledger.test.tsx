import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { renderHook, waitFor } from '@testing-library/react-native'
import type { ReactNode } from 'react'

import { useAccountsBalanceChartLedger } from './use-balance-chart-ledger'

const mockRead = jest.fn()
jest.mock('@/components/providers/product-runtime-provider', () => ({ useProductRuntime: () => ({ runtime: { epochId: 3, apiClient: { read: mockRead } }, blockAccess: jest.fn() }) }))
const setup = () => { const client = new QueryClient({ defaultOptions: { queries: { retry: false } } }); return { client, wrapper: ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider> } }

// 230 rows across the household's accounts, answered 100 at a time; `failAt` fails that page.
let failAt: string | undefined
const answerPages = async (endpoint: { path: string }) => {
  const cursor = /[?&]cursor=(\d+)/.exec(endpoint.path)?.[1]
  if (cursor !== undefined && cursor === failAt) throw new Error('server error')
  const start = cursor ? Number(cursor) : 0
  const end = Math.min(start + 100, 230)
  return {
    transactions: Array.from({ length: end - start }, (_, index) => ({ transactionKey: start + index + 1 })),
    total: cursor ? null : 230,
    nextCursor: end < 230 ? String(end) : null,
  }
}
const scope = { fromDate: '2026-01-01T00:00:00.000Z', toDate: '2026-12-14T23:59:59.999Z' }

describe('useAccountsBalanceChartLedger (issue #1398)', () => {
  beforeEach(() => { mockRead.mockReset(); mockRead.mockImplementation(answerPages); failAt = undefined })

  it('gets every row of the period from the all-accounts list, without being asked page by page', async () => {
    const { client, wrapper } = setup()
    const hook = await renderHook(() => useAccountsBalanceChartLedger(scope), { wrapper })
    await waitFor(() => expect(hook.result.current.complete).toBe(true))
    expect(hook.result.current.data?.transactions).toHaveLength(230)
    expect(hook.result.current.truncated).toBe(false)
    const paths = mockRead.mock.calls.map(([endpoint]: [{ path: string }]) => endpoint.path)
    expect(paths).toHaveLength(3)
    for (const path of paths) {
      expect(path.startsWith('/v1/account/transaction?')).toBe(true)
      const query = new URLSearchParams(path.split('?')[1])
      expect(query.get('limit')).toBe('500')
      expect(query.get('fromDate')).toBe(String(Date.parse(scope.fromDate)))
      expect(query.get('toDate')).toBe(String(Date.parse(scope.toDate)))
      expect(query.get('includeHidden')).toBe('true')
    }
    await hook.unmount(); client.clear()
  })

  it('stops at a page that fails, keeps what it has and says the period is cut short', async () => {
    failAt = '100'
    const { client, wrapper } = setup()
    const hook = await renderHook(() => useAccountsBalanceChartLedger(scope), { wrapper })
    await waitFor(() => expect(hook.result.current.complete).toBe(true))
    expect(hook.result.current.data?.transactions).toHaveLength(100)
    expect(hook.result.current.truncated).toBe(true)
    // Give a runaway loop the chance to show itself.
    await new Promise((resolve) => setTimeout(resolve, 100))
    expect(mockRead).toHaveBeenCalledTimes(2)
    await hook.unmount(); client.clear()
  })
})
