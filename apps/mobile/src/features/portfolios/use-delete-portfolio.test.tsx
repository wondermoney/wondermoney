import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, renderHook } from '@testing-library/react-native'
import type { ReactNode } from 'react'

import { invalidatedKeys, seedQueries } from '@/test/query-invalidation'

import { useDeletePortfolio } from './use-delete-portfolio'

const mockWrite = jest.fn()
jest.mock('@/components/providers/product-runtime-provider', () => ({
  useProductRuntime: () => ({ runtime: { epochId: 8, apiClient: { write: mockWrite } }, blockAccess: jest.fn() }),
}))

it('removes a deleted portfolio from performance and history reports in the current session', async () => {
  const client = new QueryClient()
  const affected = [
    ['portfolios', 8], ['net-worth', 8, 'history', 12],
    ['reports', 8, 'portfolio-performance', '2026-01-01'], ['reports', 8, 'net-worth-history'],
  ]
  const keys = [...affected, ['reports', 8, 'cashflow'], ['reports', 7, 'portfolio-performance'], ['portfolio-settings', 8, 3, 'unknown-outcome']]
  seedQueries(client, keys)
  mockWrite.mockImplementation(async (_endpoint, options) => { options.commit(undefined) })
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>
  const hook = await renderHook(() => useDeletePortfolio(), { wrapper })
  await act(async () => { await hook.result.current.mutateAsync(3) })
  expect(invalidatedKeys(client, keys)).toEqual(affected)
  await hook.unmount(); client.clear()
})
