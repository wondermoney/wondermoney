import { QueryClient, QueryClientProvider, QueryObserver } from '@tanstack/react-query'
import { act, render, renderHook } from '@testing-library/react-native'
import type { ReactNode } from 'react'

import { enableBankingCredentialKey } from '../query-keys'
import { useActivateEnableBankingCredential, useEmailBankKeySetupLink, useEnableBankingCredential, useSaveEnableBankingCredential } from '../use-enable-banking-setup'

const mockWrite = jest.fn()
const mockRead = jest.fn()
jest.mock('@/components/providers/product-runtime-provider', () => ({
  useProductRuntime: () => ({ runtime: { epochId: 7, apiClient: { read: mockRead, write: mockWrite } } }),
}))

const wrap = (client: QueryClient) => {
  const Wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>
  Wrapper.displayName = 'Wrapper'
  return Wrapper
}

describe('useActivateEnableBankingCredential', () => {
  it('writes the active credential into the cache, so a failed re-read cannot leave the setup showing', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const key = enableBankingCredentialKey(7)
    client.setQueryData(key, { status: 'pending', pending: { expiresAt: '2026-12-03T10:00:00.000Z' } })
    // Someone is reading the credential, so the invalidation re-reads it; that re-read fails.
    mockRead.mockRejectedValue(new Error('offline'))
    const unsubscribe = new QueryObserver(client, { queryKey: key, queryFn: () => mockRead(), staleTime: Infinity }).subscribe(() => undefined)
    const active = { applicationId: '6b1b3c2a-4e9d-4f2a-9c1b-1234567890ab', pending: null, status: 'active' }
    mockWrite.mockResolvedValue(active)

    const hook = await renderHook(() => useActivateEnableBankingCredential(), { wrapper: wrap(client) })
    await act(async () => { await hook.result.current.mutateAsync({ applicationId: active.applicationId, totpCode: '123456' }) })

    expect(mockWrite).toHaveBeenCalledWith(
      expect.objectContaining({ path: '/v1/user/enable-banking-credential/activate' }),
      expect.objectContaining({ body: { applicationId: active.applicationId }, totpCode: '123456' }),
    )
    expect(mockRead).toHaveBeenCalled()
    expect(client.getQueryData(key)).toEqual(active)
    unsubscribe()
    await hook.unmount(); client.clear()
  })
})

describe('useSaveEnableBankingCredential', () => {
  const ID = '6b1b3c2a-4e9d-4f2a-9c1b-1234567890ab'

  it('sends the key and its ID, with the code apart, and keeps the key nowhere once reset', async () => {
    const client = new QueryClient()
    const active = { applicationId: ID, pending: null, status: 'active' }
    mockWrite.mockReset().mockResolvedValue(active)
    const hook = await renderHook(() => useSaveEnableBankingCredential(), { wrapper: wrap(client) })
    await act(async () => {
      hook.result.current.mutate({ applicationId: ID, privateKeyPem: 'the key', totpCode: '123456' }, { onSettled: () => hook.result.current.reset() })
      await new Promise((resolve) => setTimeout(resolve, 20))
    })

    expect(mockWrite).toHaveBeenCalledTimes(1)
    expect(mockWrite).toHaveBeenCalledWith(
      expect.objectContaining({ method: 'POST', path: '/v1/user/enable-banking-credential' }),
      expect.objectContaining({ body: { applicationId: ID, privateKeyPem: 'the key' }, totpCode: '123456' }),
    )
    expect(client.getQueryData(enableBankingCredentialKey(7))).toEqual(active)
    expect(client.getMutationCache().getAll()).toEqual([])
    await hook.unmount(); client.clear()
  })
})

// The connect screen drops the setup as soon as the credential reads active, before the re-read ends.
describe.each([
  ['activating', () => useActivateEnableBankingCredential().mutate as (input: never, options: { onSuccess: () => void }) => void],
  ['saving a key', () => useSaveEnableBankingCredential().mutate as (input: never, options: { onSuccess: () => void }) => void],
])('%s', (_name, useMutate) => {
  it('tells the caller it worked, though the active key takes the caller off the screen', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } })
    client.setQueryData(enableBankingCredentialKey(7), { status: 'pending' })
    mockWrite.mockReset().mockResolvedValue({ applicationId: 'x', pending: null, status: 'active' })
    mockRead.mockReset().mockImplementation(() => new Promise((resolve) => setTimeout(() => resolve({ status: 'active' }), 30)))
    const onSuccess = jest.fn()
    let mutate: ReturnType<typeof useMutate> | null = null
    const Setup = () => {
      mutate = useMutate()
      return null
    }
    const Connect = () => (useEnableBankingCredential().data?.status === 'active' ? null : <Setup />)
    const Wrapper = wrap(client)
    const view = await render(<Wrapper><Connect /></Wrapper>)
    await act(async () => {
      mutate?.({ applicationId: 'x', privateKeyPem: 'the key' } as never, { onSuccess })
      await new Promise((resolve) => setTimeout(resolve, 60))
    })
    expect(onSuccess).toHaveBeenCalledTimes(1)
    await view.unmount(); client.clear()
  })
})

describe('useEmailBankKeySetupLink', () => {
  it('sends the step alone, once, and answers the address the server named', async () => {
    const client = new QueryClient()
    mockWrite.mockReset().mockResolvedValue({ emailAddress: 'person@example.test' })
    const hook = await renderHook(() => useEmailBankKeySetupLink(), { wrapper: wrap(client) })

    let answer: unknown
    await act(async () => { answer = await hook.result.current.mutateAsync({ step: 'activate' }) })

    expect(answer).toEqual({ emailAddress: 'person@example.test' })
    expect(mockWrite).toHaveBeenCalledTimes(1)
    expect(mockWrite).toHaveBeenCalledWith(
      expect.objectContaining({ method: 'POST', path: '/v1/user/enable-banking-credential/setup-link' }),
      expect.objectContaining({ body: { step: 'activate' } }),
    )

    mockWrite.mockRejectedValue(new Error('offline'))
    await act(async () => { await hook.result.current.mutateAsync({ step: 'activate' }).catch(() => undefined) })
    expect(mockWrite).toHaveBeenCalledTimes(2)
    await hook.unmount(); client.clear()
  })
})
