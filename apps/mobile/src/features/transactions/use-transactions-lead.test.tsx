import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { renderHook, waitFor } from '@testing-library/react-native'
import type { ReactNode } from 'react'

import { useTransactionsLead } from './use-transactions-lead'

const mockRead = jest.fn()
jest.mock('@/components/providers/product-runtime-provider', () => ({ useProductRuntime: () => ({ runtime: { epochId: 2, apiClient: { read: mockRead } }, blockAccess: jest.fn() }) }))
const range = { fromDate: '2026-10-15T00:00:00.000Z', toDate: '2026-12-14T23:59:59.999Z' }
const wrapper = (client: QueryClient) => function Wrapper({ children }: { children: ReactNode }) {
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>
}
const metric = { accountKey: 1, type: 'inflow', inflowCurrentPeriod: 1200, outflowCurrentPeriod: 450 }

/** Money in and out are labelled with the currency their own response names (#1537). */
describe('useTransactionsLead', () => {
  beforeEach(() => mockRead.mockReset())
  it.each([
    ['names', { currencyCode: 'USD', metrics: [metric] }, 'USD'],
    ['names only in its completeness', { completeness: { currencyCode: 'USD' }, metrics: [metric] }, 'USD'],
    ['does not name', { metrics: [metric] }, null],
  ])('carries the currency the metrics response %s', async (_, metrics, currency) => {
    mockRead.mockImplementation(async (endpoint: { path: string }) => endpoint.path.includes('metrics') ? metrics : { transactions: [], total: 0 })
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const hook = await renderHook(() => useTransactionsLead(range, true), { wrapper: wrapper(client) })
    await waitFor(() => expect(hook.result.current.flows.status).toBe('loaded'))
    expect(hook.result.current.flows).toEqual({ status: 'loaded', value: { moneyIn: 1200, moneyOut: 450, currency } })
    await hook.unmount(); client.clear()
  })
})
