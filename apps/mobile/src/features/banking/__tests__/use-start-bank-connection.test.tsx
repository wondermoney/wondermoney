import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, renderHook, waitFor } from '@testing-library/react-native'
import type { ReactNode } from 'react'

import { ApiError } from '@/lib/api/errors'

import { classifyStartBankConnectionFailure, startBankConnectionFailureMessageKey, useStartBankConnection } from '../use-start-bank-connection'

const mockWrite = jest.fn()
const mockBlockAccess = jest.fn()
jest.mock('@/components/providers/product-runtime-provider', () => ({
  useProductRuntime: () => ({ runtime: { epochId: 8, apiClient: { write: mockWrite } }, blockAccess: mockBlockAccess }),
}))

const setup = () => {
  const client = new QueryClient({ defaultOptions: { mutations: { retry: false, gcTime: 0 } } })
  return { client, wrapper: ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider> }
}

describe('useStartBankConnection', () => {
  beforeEach(() => { mockWrite.mockReset(); mockBlockAccess.mockReset() })

  it('posts to the start-connection endpoint for the chosen bank id and returns the redirectUrl', async () => {
    mockWrite.mockResolvedValue({ redirectUrl: 'https://ob.gocardless.com/session/abc' })
    const { client, wrapper } = setup()
    const hook = await renderHook(() => useStartBankConnection(), { wrapper })
    let result: unknown
    await act(async () => { result = await hook.result.current.mutateAsync({ bankId: 'REVOLUT_REVOGB21', reconnectConnectionId: null }) })
    expect(mockWrite).toHaveBeenCalledTimes(1)
    expect(mockWrite.mock.calls[0][0]).toMatchObject({ method: 'POST', path: '/v1/banking/bank/REVOLUT_REVOGB21/start?returnTo=mobile' })
    // A new connection says so, which the API reads as taking no existing account by its name.
    expect(mockWrite.mock.calls[0][1]).toMatchObject({ body: { reconnectConnectionId: null } })
    expect(result).toEqual({ redirectUrl: 'https://ob.gocardless.com/session/abc' })
    await hook.unmount(); client.clear()
  })

  it('names the connection a Reconnect renews', async () => {
    mockWrite.mockResolvedValue({ redirectUrl: 'https://ob.gocardless.com/session/abc' })
    const { client, wrapper } = setup()
    const hook = await renderHook(() => useStartBankConnection(), { wrapper })
    await act(async () => { await hook.result.current.mutateAsync({ bankId: 'REVOLUT_REVOGB21', reconnectConnectionId: 42 }) })
    expect(mockWrite.mock.calls[0][1]).toMatchObject({ body: { reconnectConnectionId: 42 } })
    await hook.unmount(); client.clear()
  })

  it('rejects a concurrent start while one is already in flight', async () => {
    const { client, wrapper } = setup()
    let resolve!: (value: { redirectUrl: string }) => void
    mockWrite.mockReturnValue(new Promise((done) => { resolve = done }))
    const hook = await renderHook(() => useStartBankConnection(), { wrapper })
    let first!: Promise<unknown>
    await act(() => { first = hook.result.current.mutateAsync({ bankId: 'bank-1', reconnectConnectionId: null }) })
    await waitFor(() => expect(hook.result.current.isPending).toBe(true))
    await act(async () => {
      await expect(hook.result.current.mutateAsync({ bankId: 'bank-2', reconnectConnectionId: null })).rejects.toThrow(/already starting/i)
    })
    expect(mockWrite).toHaveBeenCalledTimes(1)
    await act(async () => { resolve({ redirectUrl: 'https://ob.gocardless.com/session/abc' }); await first })
    await hook.unmount(); client.clear()
  })

  it('routes mfa-required into blockAccess', async () => {
    mockWrite.mockRejectedValueOnce(new ApiError('mfa-required', 403))
    const { client, wrapper } = setup()
    const hook = await renderHook(() => useStartBankConnection(), { wrapper })
    await act(async () => { await expect(hook.result.current.mutateAsync({ bankId: 'bank-1', reconnectConnectionId: null })).rejects.toBeInstanceOf(ApiError) })
    expect(mockBlockAccess).toHaveBeenCalledWith('mfa-required')
    await hook.unmount(); client.clear()
  })
})

describe('classifyStartBankConnectionFailure', () => {
  it('classifies mfa, access, not-found, unavailable, and general failures distinctly', () => {
    expect(classifyStartBankConnectionFailure(new ApiError('mfa-required', 401))).toBe('mfa')
    expect(classifyStartBankConnectionFailure(new ApiError('http', 403))).toBe('access')
    expect(classifyStartBankConnectionFailure(new ApiError('household-read-only', 403))).toBe('access')
    expect(classifyStartBankConnectionFailure(new ApiError('http', 404))).toBe('not-found')
    expect(classifyStartBankConnectionFailure(new ApiError('network'))).toBe('unavailable')
    expect(classifyStartBankConnectionFailure(new ApiError('http', 502))).toBe('unavailable')
    expect(classifyStartBankConnectionFailure(new ApiError('http', 418))).toBe('general')
    expect(classifyStartBankConnectionFailure(new Error('boom'))).toBe('general')
  })

  it('names an Enable Banking application that is not active, and says what to fix', () => {
    const failure = classifyStartBankConnectionFailure(new ApiError('http', 400, { serverCode: 'enable_banking_application_not_activated' }))
    expect(failure).toBe('application-inactive')
    expect(startBankConnectionFailureMessageKey(failure)).toBe('banking.connect.startError.applicationInactive')
  })

  it('names a key Enable Banking refused, and says where to replace it', () => {
    const failure = classifyStartBankConnectionFailure(new ApiError('http', 400, { serverCode: 'enable_banking_credential_refused' }))
    expect(failure).toBe('key-refused')
    expect(startBankConnectionFailureMessageKey(failure)).toBe('banking.connect.startError.keyRefused')
  })
})
