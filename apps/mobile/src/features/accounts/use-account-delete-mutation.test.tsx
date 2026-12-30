import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, renderHook } from '@testing-library/react-native'
import type { ReactNode } from 'react'

import { ApiError } from '@/lib/api/errors'
import { invalidatedKeys, seedQueries } from '@/test/query-invalidation'

import { classifyAccountDeleteFailure, useAccountDeleteMutation } from './use-account-delete-mutation'

const mockWrite = jest.fn()
const mockBlockAccess = jest.fn()
jest.mock('@/components/providers/product-runtime-provider', () => ({ useProductRuntime: () => ({ runtime: { epochId: 8, apiClient: { write: mockWrite } }, blockAccess: mockBlockAccess }) }))

const setup = () => {
  const client = new QueryClient({ defaultOptions: { mutations: { retry: false, gcTime: 0 } } })
  return { client, wrapper: ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider> }
}

describe('useAccountDeleteMutation', () => {
  beforeEach(() => { mockWrite.mockReset(); mockBlockAccess.mockReset() })

  it('deletes with no body and, after commit, refreshes every screen that showed the account', async () => {
    const { client, wrapper } = setup()
    // The deleted account's own queries leave the cache instead of refetching into 404s.
    const removed = [
      ['account', 8, 12], ['account', 8, 12, 'forecast', 30], ['account', 8, 12, 'shares'],
      ['transactions', 8, 'account', 12, {}], ['transactions', 8, 'recent', 12], ['account-insights', 8, 'account', 12, 'metrics', 'default'],
    ]
    const affected = [
      ['accounts', 8], ['account', 8, 3], ['account', 8, 3, 'forecast', 30], ['transactions', 8, 'account', 3, {}],
      ['net-worth', 8], ['net-worth', 8, 'history', 12], ['net-worth', 8, 'member', 'shared'],
      ['transactions', 8, 'aggregate', {}], ['transactions', 8, 'review-summary'],
      ['account-insights', 8, 'cashflow'], ['budgets', 'list', 8], ['budgets', 'month', 8, 1, 2026, 12],
      ['recurring', 8, 'items'], ['reports', 8, 'cashflow'], ['insights', 8, 'current'],
      ['goals', 8], ['goals', 'archived', 8], ['goal', 8, 4], ['goal-activity', 8, 4],
      // The merchants to pick on a new transaction, and the Reports merchant filter.
      ['transaction-create', 8, 'merchants', '', 20], ['reports', 8, 'merchants', ''],
    ]
    const unaffected = [['accounts', 7], ['net-worth', 7], ['categories', 8], ['rules', 'read', 8], ['portfolio-create', 8, 'currencies'], ['transaction-create', 8, 'types'], ['transaction-create', 7, 'merchants', '', 20]]
    seedQueries(client, [...removed, ...affected, ...unaffected])
    let committed = false
    mockWrite.mockImplementation(async (_endpoint, options) => {
      expect(invalidatedKeys(client, affected)).toEqual([])
      options.commit(undefined)
      committed = true
      return undefined
    })
    const hook = await renderHook(() => useAccountDeleteMutation(), { wrapper })
    await act(async () => { await hook.result.current.mutateAsync(12) })
    expect(committed).toBe(true)
    expect(mockWrite).toHaveBeenCalledTimes(1)
    expect(mockWrite.mock.calls[0][0]).toMatchObject({ method: 'DELETE', path: '/v1/account/12' })
    expect(mockWrite.mock.calls[0][1].body).toBeUndefined()
    expect(invalidatedKeys(client, [...affected, ...unaffected])).toEqual(affected)
    expect(removed.filter((key) => client.getQueryState(key) !== undefined)).toEqual([])
    await hook.unmount(); client.clear()
  })

  it('rejects an invalid account id before ever calling write', async () => {
    const { client, wrapper } = setup()
    const hook = await renderHook(() => useAccountDeleteMutation(), { wrapper })
    await act(async () => { await expect(hook.result.current.mutateAsync(0)).rejects.toThrow() })
    expect(mockWrite).not.toHaveBeenCalled()
    await hook.unmount(); client.clear()
  })

  it('blocks access on an MFA rejection', async () => {
    const { client, wrapper } = setup()
    mockWrite.mockRejectedValue(new ApiError('mfa-required'))
    const hook = await renderHook(() => useAccountDeleteMutation(), { wrapper })
    await act(async () => { await expect(hook.result.current.mutateAsync(12)).rejects.toMatchObject({ code: 'mfa-required' }) })
    expect(mockBlockAccess).toHaveBeenCalledWith('mfa-required')
    await hook.unmount(); client.clear()
  })

  it('classifies known failures and defaults unknown errors to general', () => {
    expect(classifyAccountDeleteFailure(new ApiError('demo-forbidden'))).toBe('demo')
    expect(classifyAccountDeleteFailure(new ApiError('cancelled'))).toBe('cancelled')
    expect(classifyAccountDeleteFailure(new ApiError('network'))).toBe('network-ambiguous')
    expect(classifyAccountDeleteFailure(new ApiError('http', 404))).toBe('not-found')
    expect(classifyAccountDeleteFailure(new ApiError('invalid-response'))).toBe('invalid')
    expect(classifyAccountDeleteFailure(new ApiError('http', 500))).toBe('general')
    expect(classifyAccountDeleteFailure(new Error('boom'))).toBe('general')
  })
})
