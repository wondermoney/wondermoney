import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, renderHook, waitFor } from '@testing-library/react-native'
import type { ReactNode } from 'react'

import { ApiError } from '@/lib/api/errors'

import { ESTIMATE_TIMEOUT_MS, useRedemptionEstimate } from './use-redemption-estimate'

const mockRead = jest.fn()
jest.mock('@/components/providers/product-runtime-provider', () => ({ useProductRuntime: () => ({ runtime: { epochId: 8, apiClient: { read: mockRead } }, blockAccess: jest.fn() }) }))

const request = { assetSymbol: 'CA-SERIE-F', portfolioId: 7, quantity: '4000.5', transactionDate: '2026-12-18T12:00:00.000Z' }

async function setup(initial: Parameters<typeof useRedemptionEstimate>[0]) {
  const client = new QueryClient({ defaultOptions: { queries: { gcTime: 0 } } })
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>
  return renderHook(() => useRedemptionEstimate(initial), { wrapper })
}

describe('useRedemptionEstimate', () => {
  beforeEach(() => { mockRead.mockReset() })
  afterEach(() => { jest.useRealTimers() })

  it('asks for the principal on the day, leaving out the redemption being edited', async () => {
    mockRead.mockResolvedValue({ currencyCode: 'EUR', estimatedAmount: 4200.53 })
    const hook = await setup({ ...request, transactionId: 41 })
    await waitFor(() => expect(hook.result.current).toEqual({ estimate: 4200.53, isFetching: false, isUnsupported: false }))
    const { path, schema } = mockRead.mock.calls[0][0]
    expect(path).toBe('/v1/portfolio/7/redemption-estimate?assetSymbol=CA-SERIE-F&quantity=4000.5&transactionDate=2026-12-18T12%3A00%3A00.000Z&transactionId=41')
    expect(schema.parse({ currencyCode: 'EUR', estimatedAmount: null })).toEqual({ currencyCode: 'EUR', estimatedAmount: null })
  })

  it('asks nothing without a request', async () => {
    const hook = await setup(null)
    expect(hook.result.current).toEqual({ estimate: null, isFetching: false, isUnsupported: false })
    expect(mockRead).not.toHaveBeenCalled()
  })

  it('knows a server without the estimate from one that failed', async () => {
    mockRead.mockRejectedValue(new ApiError('http', 404))
    const old = await setup(request)
    await waitFor(() => expect(old.result.current.isUnsupported).toBe(true))
    mockRead.mockRejectedValue(new ApiError('http', 500))
    const failed = await setup(request)
    await waitFor(() => expect(failed.result.current).toEqual({ estimate: null, isFetching: false, isUnsupported: false }))
  })

  it('stops waiting for an answer that takes too long', async () => {
    jest.useFakeTimers()
    mockRead.mockReturnValue(new Promise(() => {}))
    const hook = await setup(request)
    expect(hook.result.current.isFetching).toBe(true)
    await act(async () => { await jest.advanceTimersByTimeAsync(ESTIMATE_TIMEOUT_MS + 100) })
    expect(hook.result.current).toEqual({ estimate: null, isFetching: false, isUnsupported: false })
  })
})
