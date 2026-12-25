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
const completeness = (currencyCode: string) => ({ currencyCode, isComplete: true })

/** Money in and out are the list's own sums, in the currency their response names (#1537). */
describe('useTransactionsLead', () => {
  const lead = async (sums: object) => {
    mockRead.mockImplementation(async (endpoint: { path: string }) => endpoint.path.includes('review-summary') ? { count: 1, totalAbs: 10, currency: 'EUR' } : { transactions: [], total: 0, ...sums })
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const hook = await renderHook(() => useTransactionsLead(range, true), { wrapper: wrapper(client) })
    await waitFor(() => { expect(hook.result.current.flows.status).not.toBe('loading'); expect(hook.result.current.reviewCount.status).toBe('loaded') })
    const result = hook.result.current
    await hook.unmount(); client.clear()
    return result
  }
  beforeEach(() => mockRead.mockReset())

  it.each([
    ['names', { completeness: completeness('USD') }, 'USD'],
    ['does not name', {}, null],
  ])('carries the currency the response %s', async (_, extra, currency) => {
    const { flows } = await lead({ moneyIn: 1200, moneyOut: 450, ...extra })
    expect(flows).toEqual({ status: 'loaded', value: expect.objectContaining({ moneyIn: 1200, moneyOut: 450, currency }) })
  })

  it('leaves out transfers and categories that are not spending, and counts reviews as the inbox does', async () => {
    const { reviewCount } = await lead({ moneyIn: 1, moneyOut: 1 })
    const paths = mockRead.mock.calls.map(([endpoint]) => (endpoint as { path: string }).path)
    expect(paths).toEqual(expect.arrayContaining([expect.stringMatching(/excludeTransfers=true&excludeNonSpending=true.*limit=1$/), '/v1/account/transaction/review-summary']))
    expect(reviewCount).toEqual({ status: 'loaded', value: 1 })
  })

  it('shows no sums from a server that sends none, rather than zero', async () => {
    expect((await lead({})).flows).toEqual({ status: 'error' })
  })
})
