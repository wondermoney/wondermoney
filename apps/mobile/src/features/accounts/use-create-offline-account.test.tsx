import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, renderHook, waitFor } from '@testing-library/react-native'
import type { ReactNode } from 'react'

import { ApiError } from '@/lib/api/errors'
import { captureAnalyticsEvent } from '@/lib/telemetry/analytics'

import { classifyOfflineAccountCreateFailure, useCreateOfflineAccount } from './use-create-offline-account'

const mockWrite = jest.fn()
const mockRead = jest.fn()
const mockBlockAccess = jest.fn()
jest.mock('@/components/providers/product-runtime-provider', () => ({ useProductRuntime: () => ({ runtime: { epochId: 8, apiClient: { read: mockRead, write: mockWrite } }, blockAccess: mockBlockAccess }) }))
jest.mock('@/lib/telemetry/analytics', () => ({ captureAnalyticsEvent: jest.fn() }))
const captured = jest.mocked(captureAnalyticsEvent)

const setup = () => {
  const client = new QueryClient({ defaultOptions: { mutations: { retry: false, gcTime: 0 }, queries: { retry: false } } })
  return { client, wrapper: ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider> }
}
const payload = { name: 'Cash', currentBalance: 25.5, currencyId: 151, financialInstitutionId: 8 }

describe('manual account creation safety', () => {
  beforeEach(() => { mockWrite.mockReset(); mockBlockAccess.mockReset(); captured.mockClear() })

  // `account_created` and `first_account_created` are recorded by the API.
  it('sends no analytics when it creates an account', async () => {
    const { client, wrapper } = setup()
    client.setQueryData(['accounts', 8], { accounts: [] })
    mockWrite.mockImplementation(async (_endpoint, options) => { options.commit(undefined); return undefined })
    const hook = await renderHook(() => useCreateOfflineAccount(), { wrapper })

    await act(async () => { await hook.result.current.mutateAsync(payload) })

    expect(captured).not.toHaveBeenCalled()
    await hook.unmount(); client.clear()
  })

  it('freezes the exact body, runs once, and awaits current-epoch reconciliation before success', async () => {
    const { client, wrapper } = setup()
    const invalidate = jest.spyOn(client, 'invalidateQueries').mockResolvedValue(undefined)
    mockWrite.mockImplementation(async (endpoint, options) => {
      expect(endpoint).toMatchObject({ method: 'POST', path: '/v1/account/offline', successStatuses: [201] })
      expect(Object.isFrozen(options.body)).toBe(true)
      options.commit(undefined)
      return undefined
    })
    const hook = await renderHook(() => useCreateOfflineAccount(), { wrapper })
    await act(async () => { await hook.result.current.mutateAsync(payload) })
    expect(mockWrite).toHaveBeenCalledTimes(1)
    expect(mockWrite.mock.calls[0][1].body).toEqual({ ...payload, returnAccountKey: true })
    expect(mockWrite.mock.calls[0][1].body).not.toHaveProperty('accountType')
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['accounts', 8], exact: true, refetchType: 'all' })
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['account', 8] })
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['account-insights', 8] })
    // Not exact: home's history chart and a member's net worth show the same total.
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['net-worth', 8] })
    expect(client.getMutationCache().getAll()[0].options).toMatchObject({ retry: false, networkMode: 'always' })
    await hook.unmount(); client.clear()
  })

  it('requests the saved key for setup without changing the reviewed balance', async () => {
    const { client, wrapper } = setup()
    mockWrite.mockImplementation(async (endpoint, options) => {
      const result = endpoint.schema.parse({ accountKey: 42 })
      options.commit(result)
      return result
    })
    const hook = await renderHook(() => useCreateOfflineAccount(), { wrapper })
    await act(async () => { await expect(hook.result.current.mutateAsync(payload)).resolves.toEqual({ accountKey: 42 }) })
    expect(mockWrite.mock.calls[0][1].body).toEqual({ ...payload, returnAccountKey: true })
    await hook.unmount(); client.clear()
  })

  it('rejects a double tap and never retries or infers a created id', async () => {
    const { client, wrapper } = setup()
    let resolve!: () => void
    mockWrite.mockReturnValue(new Promise<void>((done) => { resolve = done }))
    const hook = await renderHook(() => useCreateOfflineAccount(), { wrapper })
    let first!: Promise<unknown>
    await act(() => { first = hook.result.current.mutateAsync(payload) })
    await waitFor(() => expect(hook.result.current.isPending).toBe(true))
    await act(async () => { await expect(hook.result.current.mutateAsync({ ...payload, name: 'Other' })).rejects.toThrow(/already pending/i) })
    expect(mockWrite).toHaveBeenCalledTimes(1)
    await act(async () => { resolve(); await first })
    await hook.unmount(); client.clear()
  })

  it.each([
    new ApiError('network'), new ApiError('invalid-response'), new ApiError('cancelled', undefined, { writeDispatchState: 'post-dispatch' }), new ApiError('http', 500),
  ])('gates an unknown outcome, preserves reviewed values, and lifts the gate when the person goes on after the accounts were read (%s)', async (error) => {
    const { client, wrapper } = setup()
    mockWrite.mockRejectedValueOnce(error)
    const hook = await renderHook(() => useCreateOfflineAccount(), { wrapper })
    await act(async () => { await expect(hook.result.current.mutateAsync(payload)).rejects.toBe(error) })
    await waitFor(() => expect(hook.result.current.unknownGuard?.payload).toEqual(payload))
    await act(async () => { await expect(hook.result.current.mutateAsync(payload)).rejects.toMatchObject({ code: 'network' }) })
    expect(mockWrite).toHaveBeenCalledTimes(1)
    mockRead.mockRejectedValueOnce(new ApiError('network')).mockResolvedValueOnce({ accounts: [{ accountKey: 4, accountName: 'Cash' }] })
    await act(async () => { await expect(hook.result.current.readAccounts('Cash')).rejects.toMatchObject({ code: 'network' }) })
    expect(hook.result.current.unknownGuard).not.toBeNull()
    await act(async () => { await expect(hook.result.current.readAccounts('Cash')).resolves.toBe(true) })
    expect(hook.result.current.unknownGuard).not.toBeNull()
    await act(async () => { hook.result.current.createAnother() })
    await waitFor(() => expect(hook.result.current.unknownGuard).toBeNull())
    await hook.unmount(); client.clear()
  })

  it('treats pre-dispatch cancellation as definitive and does not establish the unknown gate', async () => {
    const { client, wrapper } = setup()
    const cancellation = new ApiError('cancelled', undefined, { writeDispatchState: 'pre-dispatch' })
    mockWrite.mockRejectedValueOnce(cancellation).mockRejectedValueOnce(new ApiError('demo-forbidden', 403))
    const hook = await renderHook(() => useCreateOfflineAccount(), { wrapper })
    await act(async () => { await expect(hook.result.current.mutateAsync(payload)).rejects.toBe(cancellation) })
    expect(hook.result.current.unknownGuard).toBeNull()
    await act(async () => { await expect(hook.result.current.mutateAsync(payload)).rejects.toMatchObject({ code: 'demo-forbidden' }) })
    expect(mockWrite).toHaveBeenCalledTimes(2)
    await hook.unmount(); client.clear()
  })

  it('classifies validation, demo, access, MFA, unknown, and general failures distinctly', () => {
    expect(classifyOfflineAccountCreateFailure(new ApiError('http', 422))).toBe('validation')
    expect(classifyOfflineAccountCreateFailure(new ApiError('demo-forbidden', 403))).toBe('demo')
    expect(classifyOfflineAccountCreateFailure(new ApiError('mfa-required', 401))).toBe('mfa')
    expect(classifyOfflineAccountCreateFailure(new ApiError('cancelled', undefined, { writeDispatchState: 'pre-dispatch' }))).toBe('cancelled')
    expect(classifyOfflineAccountCreateFailure(new ApiError('cancelled', undefined, { writeDispatchState: 'post-dispatch' }))).toBe('unknown')
    expect(classifyOfflineAccountCreateFailure(new ApiError('cancelled'))).toBe('cancelled')
    expect(classifyOfflineAccountCreateFailure(new ApiError('network'))).toBe('unknown')
    expect(classifyOfflineAccountCreateFailure(new ApiError('http', 418))).toBe('general')
  })
})
