import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, renderHook, waitFor } from '@testing-library/react-native'
import type { ReactNode } from 'react'

import { ApiError } from '@/lib/api/errors'

import { PROCESSING_POLL_INTERVAL_MS, PROCESSING_POLL_TIMEOUT_MS } from '../connection-poll-policy'
import { useBankConnections } from '../use-bank-connections'

const mockRead = jest.fn()
const mockBlockAccess = jest.fn()
jest.mock('@/components/providers/product-runtime-provider', () => ({
  useProductRuntime: () => ({ runtime: { epochId: 8, apiClient: { read: mockRead } }, blockAccess: mockBlockAccess }),
}))

const setup = () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })
  return { client, wrapper: ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider> }
}

describe('useBankConnections polling', () => {
  beforeEach(() => {
    mockRead.mockReset(); mockBlockAccess.mockReset()
    jest.useFakeTimers()
  })
  afterEach(() => { jest.useRealTimers() })

  it('polls again after the fixed interval while a connection reads processing', async () => {
    mockRead.mockResolvedValue({ connections: [{ accessType: 'open_banking', dataFreshAsOf: null, expiresAt: null, institutionName: 'Bank', provider: 'GoCardless', status: 'processing' }] })
    const { client, wrapper } = setup()
    const hook = await renderHook(() => useBankConnections(), { wrapper })
    await waitFor(() => expect(hook.result.current.data).toBeDefined())
    expect(mockRead).toHaveBeenCalledTimes(1)

    await act(async () => { await jest.advanceTimersByTimeAsync(PROCESSING_POLL_INTERVAL_MS) })
    await waitFor(() => expect(mockRead).toHaveBeenCalledTimes(2))
    await hook.unmount(); client.clear()
  })

  it('reads the accounts and the rows again once a sync settles, and not before', async () => {
    const connection = { connectionId: 7, provider: 'EnableBanking', status: 'processing' }
    mockRead.mockResolvedValueOnce({ connections: [connection] }).mockResolvedValue({ connections: [{ ...connection, status: 'connected' }] })
    const { client, wrapper } = setup()
    const synced = [['account', 8, 3], ['transactions', 8, 'aggregate']]
    synced.forEach((key) => { client.setQueryDefaults(key, { gcTime: Infinity }); client.setQueryData(key, {}) })
    const refreshed = () => synced.map((key) => client.getQueryState(key)?.isInvalidated)
    const hook = await renderHook(() => useBankConnections(), { wrapper })
    await waitFor(() => expect(hook.result.current.data).toBeDefined())
    expect(refreshed()).toEqual([false, false])
    await act(async () => { await jest.advanceTimersByTimeAsync(PROCESSING_POLL_INTERVAL_MS) })
    await waitFor(() => expect(refreshed()).toEqual([true, true]))
    await hook.unmount(); client.clear()
  })

  it('does not poll again once every connection reads a settled status', async () => {
    mockRead.mockResolvedValue({ connections: [{ accessType: 'open_banking', dataFreshAsOf: null, expiresAt: null, institutionName: 'Bank', provider: 'GoCardless', status: 'connected' }] })
    const { client, wrapper } = setup()
    const hook = await renderHook(() => useBankConnections(), { wrapper })
    await waitFor(() => expect(hook.result.current.data).toBeDefined())
    expect(mockRead).toHaveBeenCalledTimes(1)

    await jest.advanceTimersByTimeAsync(PROCESSING_POLL_INTERVAL_MS * 2)
    expect(mockRead).toHaveBeenCalledTimes(1)
    await hook.unmount(); client.clear()
  })

  it('stops polling when a subsequent read says the processing connection is unavailable', async () => {
    mockRead.mockResolvedValueOnce({ connections: [{ connectionId: 7, provider: 'EnableBanking', status: 'processing' }] })
      .mockRejectedValue(new ApiError('http', 404))
    const { client, wrapper } = setup()
    const hook = await renderHook(() => useBankConnections(), { wrapper })
    await waitFor(() => expect(hook.result.current.data).toBeDefined())
    await act(async () => { await jest.advanceTimersByTimeAsync(PROCESSING_POLL_INTERVAL_MS) })
    await waitFor(() => expect(hook.result.current.isNotFound).toBe(true))
    await act(async () => { await jest.advanceTimersByTimeAsync(PROCESSING_POLL_INTERVAL_MS * 2) })

    expect(mockRead).toHaveBeenCalledTimes(2)
    await hook.unmount()
    client.clear()
  })

  it('polls a new connection even when a different provider has timed out with the same ID', async () => {
    const old = { connectionId: 7, provider: 'EnableBanking', status: 'processing' }
    const fresh = { connectionId: 7, provider: 'SimpleFIN', status: 'processing' }
    mockRead.mockResolvedValue({ connections: [old] })
    const { client, wrapper } = setup()
    const hook = await renderHook(() => useBankConnections(), { wrapper })
    await waitFor(() => expect(hook.result.current.data).toBeDefined())
    await act(async () => { await jest.advanceTimersByTimeAsync(PROCESSING_POLL_TIMEOUT_MS + 2 * PROCESSING_POLL_INTERVAL_MS) })

    mockRead.mockResolvedValue({ connections: [old, fresh] })
    await act(async () => { await hook.result.current.refetch() })
    const before = mockRead.mock.calls.length
    await act(async () => { await jest.advanceTimersByTimeAsync(PROCESSING_POLL_INTERVAL_MS) })
    expect(mockRead).toHaveBeenCalledTimes(before + 1)
    await hook.unmount(); client.clear()
  })
})
