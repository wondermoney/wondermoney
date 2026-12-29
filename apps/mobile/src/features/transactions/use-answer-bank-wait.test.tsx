import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, renderHook } from '@testing-library/react-native'
import type { ReactNode } from 'react'

import { ApiError } from '@/lib/api/errors'

import { useAnswerBankWait } from './use-answer-bank-wait'

const mockWrite = jest.fn()
const mockBlockAccess = jest.fn()
jest.mock('@/components/providers/product-runtime-provider', () => ({ useProductRuntime: () => ({ runtime: { epochId: 12, apiClient: { write: mockWrite } }, blockAccess: mockBlockAccess }) }))

const ACCOUNT = ['account', 12, 3]
const ROWS = ['transactions', 12, 'aggregate']
const OTHER = ['transactions', 11, 'aggregate']

async function setup() {
  const client = new QueryClient({ defaultOptions: { mutations: { retry: 0 } } })
  for (const key of [ACCOUNT, ROWS, OTHER]) client.setQueryData(key, {})
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>
  const hook = await renderHook(() => useAnswerBankWait(), { wrapper })
  const refreshed = () => [ACCOUNT, ROWS, OTHER].filter((key) => client.getQueryState(key)?.isInvalidated)
  return { hook, refreshed, end: async () => { await hook.unmount(); client.clear() } }
}

describe('useAnswerBankWait', () => {
  beforeEach(() => { mockWrite.mockReset(); mockBlockAccess.mockReset() })

  it.each([true, false])('saves the answer %s and reads the account and the rows again', async (included) => {
    mockWrite.mockImplementation(async (_endpoint, options) => { options.commit(undefined); return undefined })
    const { hook, refreshed, end } = await setup()
    await act(async () => { await hook.result.current.mutateAsync({ transactionId: 42, included }) })
    expect(mockWrite).toHaveBeenCalledWith(
      expect.objectContaining({ method: 'PUT', path: '/v1/account/transaction/42/bank-balance' }),
      expect.objectContaining({ body: { included } }),
    )
    expect(refreshed()).toEqual([ACCOUNT, ROWS])
    await end()
  })

  it.each([
    [409, 'transaction_not_waiting', [ACCOUNT, ROWS]],
    [404, 'not_found', [ACCOUNT, ROWS]],
    [500, 'internal_error', []],
  ] as const)('after a %i reads again only what may have changed', async (status, serverCode, expected) => {
    mockWrite.mockRejectedValue(new ApiError('http', status, { serverCode }))
    const { hook, refreshed, end } = await setup()
    await act(async () => { await expect(hook.result.current.mutateAsync({ transactionId: 42, included: true })).rejects.toBeInstanceOf(ApiError) })
    expect(refreshed()).toEqual(expected)
    await end()
  })

  it('sends a second press once', async () => {
    let finish!: (value: unknown) => void
    mockWrite.mockImplementation(() => new Promise((resolve) => { finish = resolve }))
    const { hook, end } = await setup()
    await act(async () => {
      const first = hook.result.current.mutateAsync({ transactionId: 42, included: true })
      await expect(hook.result.current.mutateAsync({ transactionId: 42, included: true })).rejects.toThrow()
      finish(undefined)
      await first
    })
    expect(mockWrite).toHaveBeenCalledTimes(1)
    await end()
  })

  it('blocks access when a second factor is asked for', async () => {
    mockWrite.mockRejectedValue(new ApiError('mfa-required'))
    const { hook, end } = await setup()
    await act(async () => { await expect(hook.result.current.mutateAsync({ transactionId: 42, included: true })).rejects.toBeInstanceOf(ApiError) })
    expect(mockBlockAccess).toHaveBeenCalledWith('mfa-required')
    await end()
  })
})
