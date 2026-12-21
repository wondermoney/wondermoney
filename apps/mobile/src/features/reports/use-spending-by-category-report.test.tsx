import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, renderHook, waitFor } from '@testing-library/react-native'
import type { ReactNode } from 'react'

import { useSpendingByCategoryReport } from './use-spending-by-category-report'

const mockRead = jest.fn()
jest.mock('@/components/providers/product-runtime-provider', () => ({
  useProductRuntime: () => ({ runtime: { epochId: 7, apiClient: { read: mockRead } }, blockAccess: jest.fn() }),
}))

it('refreshes both periods so the trend uses updated figures from each', async () => {
  const filters = { fromDate: '2026-03-01T10:00:00.000Z', toDate: '2026-03-02T10:00:00.000Z' }
  const client = new QueryClient()
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>
  const response = (totalAmount: number) => ({ data: [{ categoryKey: '12', name: 'Food', color: '#112233', totalAmount }], generatedAt: '2026-03-02T11:00:00.000Z' })
  let version = 0
  mockRead.mockImplementation(async ({ path }: { path: string }) => {
    const from = new URLSearchParams(path.split('?')[1]).get('fromDate')
    return response(from === filters.fromDate ? 40 + version : 12 + version)
  })

  const hook = await renderHook(() => useSpendingByCategoryReport(filters), { wrapper })
  await waitFor(() => expect(hook.result.current.priorData?.data[0]?.totalAmount).toBe(12))
  version = 10
  await act(async () => { await hook.result.current.refetch() })

  await waitFor(() => expect(hook.result.current.data?.data[0]?.totalAmount).toBe(50))
  expect(hook.result.current.priorData?.data[0]?.totalAmount).toBe(22)
  await hook.unmount()
  client.clear()
})
