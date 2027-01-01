import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, renderHook, waitFor } from '@testing-library/react-native'
import type { ReactNode } from 'react'

import { ApiError } from '@/lib/api/errors'

import { refreshAfterTransactionChange } from './transaction-changes'
import { useTransactionGone } from './use-transaction-gone'

const mockRead = jest.fn()
jest.mock('@/components/providers/product-runtime-provider', () => ({ useProductRuntime: () => ({ runtime: { epochId: 12, apiClient: { read: mockRead } } }) }))

const LINKS = { reimbursements: [], linkableAmount: 1 }

async function setup(id: number | null) {
  const client = new QueryClient()
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>
  const hook = await renderHook(() => useTransactionGone(id), { wrapper })
  return { client, hook, end: async () => { await hook.unmount(); client.clear() } }
}

describe('useTransactionGone', () => {
  beforeEach(() => { mockRead.mockReset().mockResolvedValue(LINKS) })

  it('asks for nothing while every row is in the list', async () => {
    const { hook, end } = await setup(null)
    await act(() => hook.result.current.check())
    expect(mockRead).not.toHaveBeenCalled()
    expect(hook.result.current.gone).toBe(false)
    await end()
  })

  it.each([
    ['one the server no longer has', () => Promise.reject(new ApiError('http', 404, { serverCode: 'not_found' })), true],
    ['one that no longer matches', () => Promise.resolve(LINKS), false],
    ['one it could not ask about', () => Promise.reject(new ApiError('network')), false],
    ['one behind a 404 that is not about it', () => Promise.reject(new ApiError('http', 404)), false],
    ['one the server failed on', () => Promise.reject(new ApiError('http', 500)), false],
  ])('tells %s', async (_which, read, gone) => {
    mockRead.mockImplementation(read)
    const { client, hook, end } = await setup(41)
    await waitFor(() => expect(mockRead).toHaveBeenCalledWith(expect.objectContaining({ path: '/v1/account/transaction/41/reimbursements' })))
    await waitFor(() => expect(client.isFetching()).toBe(0))
    await waitFor(() => expect(hook.result.current.gone).toBe(gone))
    await end()
  })

  it('asks again after a change to the transactions, and when told to', async () => {
    const { client, hook, end } = await setup(41)
    await waitFor(() => expect(mockRead).toHaveBeenCalledTimes(1))
    await act(async () => {})
    await act(() => hook.result.current.check())
    expect(mockRead).toHaveBeenCalledTimes(2)
    expect(hook.result.current.gone).toBe(false)
    mockRead.mockRejectedValue(new ApiError('http', 404, { serverCode: 'not_found' }))
    await act(async () => refreshAfterTransactionChange(client, 12, 'money'))
    await waitFor(() => expect(hook.result.current.gone).toBe(true))
    await end()
  })
})
