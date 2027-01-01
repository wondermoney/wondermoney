import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, renderHook } from '@testing-library/react-native'
import type { ReactNode } from 'react'

import { createApiClient } from '@/lib/api/client'
import { ApiError } from '@/lib/api/errors'
import { createFetchTransport } from '@/lib/api/fetch-transport'
import { createSessionOperationScope } from '@/lib/auth/session-operation-scope'

import { classifyCreatePortfolioTransactionFailure, useCreatePortfolioTransaction } from './use-create-portfolio-transaction'

const mockWrite = jest.fn()
const mockBlockAccess = jest.fn()
jest.mock('@/components/providers/product-runtime-provider', () => ({ useProductRuntime: () => ({ runtime: { epochId: 8, apiClient: { write: mockWrite } }, blockAccess: mockBlockAccess }) }))
jest.mock('@/lib/telemetry/error-reporting', () => ({ captureError: jest.fn() }))

const draft = { assetSymbol: 'AAPL', financialTransactionTypeId: 3, notes: '', quantity: '10', settlementCurrencyId: 2, transactionDate: '2026-08-01', unitPrice: '150.25' }

const setup = () => {
  const client = new QueryClient({ defaultOptions: { mutations: { retry: false, gcTime: 0 } } })
  return { client, wrapper: ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider> }
}

describe('useCreatePortfolioTransaction', () => {
  beforeEach(() => { mockWrite.mockReset(); mockBlockAccess.mockReset() })

  it('saves the transaction with a plain-text 201 and refreshes the current portfolio', async () => {
    const { client, wrapper } = setup()
    const invalidate = jest.spyOn(client, 'invalidateQueries')
    const fetchImpl = jest.fn(async () => new Response('Created', { status: 201 }))
    const apiClient = createApiClient({
      transport: createFetchTransport({ baseUrl: 'https://example.test', fetchImpl }),
      operationScope: createSessionOperationScope(),
      authRecovery: {
        getTokenSnapshot: async () => ({ status: 'available', snapshot: { accessToken: 'test-token', tokenGeneration: 0 } }),
        refreshAfterUnauthorized: async () => ({ status: 'unavailable' }),
        recoverTrustedUnauthorized: async () => ({ status: 'auth-session' }),
      },
    })
    mockWrite.mockImplementation(apiClient.write)
    const hook = await renderHook(() => useCreatePortfolioTransaction(7), { wrapper })
    await act(async () => { await hook.result.current.mutateAsync(draft) })
    expect(fetchImpl).toHaveBeenCalledTimes(1)
    expect(mockWrite.mock.calls[0][0]).toMatchObject({ method: 'POST', path: '/v1/portfolio/7/transaction', successStatuses: [201] })
    expect(mockWrite.mock.calls[0][1].body).toEqual({
      assetSymbol: 'AAPL', financialTransactionTypeId: 3, quantity: '10', settlementCurrencyId: 2, transactionDate: '2026-08-01T12:00:00.000Z', unitPrice: '150.25',
    })
    const predicate = invalidate.mock.calls[0][0]?.predicate
    expect(predicate?.({ queryKey: ['portfolio-activity', 8, 7] } as never)).toBe(true)
    expect(predicate?.({ queryKey: ['portfolio-holdings', 8, 7] } as never)).toBe(true)
    // A trade moves net worth (with its history and member filter) and the holdings-based reports.
    expect(predicate?.({ queryKey: ['net-worth', 8] } as never)).toBe(true)
    expect(predicate?.({ queryKey: ['net-worth', 8, 'history', 12] } as never)).toBe(true)
    expect(predicate?.({ queryKey: ['net-worth', 8, 'member', 'shared'] } as never)).toBe(true)
    expect(predicate?.({ queryKey: ['reports', 8, 'portfolio-performance', '2026-01-01'] } as never)).toBe(true)
    expect(predicate?.({ queryKey: ['reports', 8, 'net-worth-history', '2026-01-01'] } as never)).toBe(true)
    expect(predicate?.({ queryKey: ['reports', 8, 'cashflow', '2026-01-01'] } as never)).toBe(false)
    expect(predicate?.({ queryKey: ['net-worth', 9] } as never)).toBe(false)
    await hook.unmount(); client.clear()
  })

  it('rejects an invalid portfolio id before ever calling write', async () => {
    const { client, wrapper } = setup()
    const hook = await renderHook(() => useCreatePortfolioTransaction(0), { wrapper })
    await act(async () => { await expect(hook.result.current.mutateAsync(draft)).rejects.toThrow() })
    expect(mockWrite).not.toHaveBeenCalled()
    await hook.unmount(); client.clear()
  })

  it('rejects a draft missing a transaction type or settlement currency before ever calling write', async () => {
    const { client, wrapper } = setup()
    const hook = await renderHook(() => useCreatePortfolioTransaction(7), { wrapper })
    await act(async () => { await expect(hook.result.current.mutateAsync({ ...draft, financialTransactionTypeId: null })).rejects.toThrow() })
    expect(mockWrite).not.toHaveBeenCalled()
    await hook.unmount(); client.clear()
  })

  it('blocks access on an MFA rejection', async () => {
    const { client, wrapper } = setup()
    mockWrite.mockRejectedValue(new ApiError('mfa-required'))
    const hook = await renderHook(() => useCreatePortfolioTransaction(7), { wrapper })
    await act(async () => { await expect(hook.result.current.mutateAsync(draft)).rejects.toMatchObject({ code: 'mfa-required' }) })
    expect(mockBlockAccess).toHaveBeenCalledWith('mfa-required')
    await hook.unmount(); client.clear()
  })

  it('classifies known failures', () => {
    expect(classifyCreatePortfolioTransactionFailure(new ApiError('demo-forbidden'))).toBe('demo')
    expect(classifyCreatePortfolioTransactionFailure(new ApiError('http', 400))).toBe('invalid')
    expect(classifyCreatePortfolioTransactionFailure(new ApiError('network'))).toBe('unknown')
    expect(classifyCreatePortfolioTransactionFailure(new ApiError('http', 501))).toBe('unknown-ticker')
    expect(classifyCreatePortfolioTransactionFailure(new Error('boom'))).toBe('general')
  })
})
