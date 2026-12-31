import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, renderHook } from '@testing-library/react-native'
import type { ReactNode } from 'react'

import { ApiError } from '@/lib/api/errors'
import { invalidatedKeys, seedQueries } from '@/test/query-invalidation'

import { classifyTagManageFailure, tagsKey, useCreateTag, useDeleteTag, useEditTag, useTaggedTransactionCount } from './use-tags'

const mockWrite = jest.fn()
const mockRead = jest.fn()
const mockBlockAccess = jest.fn()
jest.mock('@/components/providers/product-runtime-provider', () => ({
  useProductRuntime: () => ({ runtime: { epochId: 4, apiClient: { read: mockRead, write: mockWrite } }, blockAccess: mockBlockAccess }),
}))

const affected = [tagsKey(4), ['transactions', 4, 'aggregate', {}]]
const unaffected = [tagsKey(3), ['transactions', 3, 'aggregate', {}], ['accounts', 4], ['budgets', 'list', 4], ['reports', 4, 'cashflow']]

const setup = () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false, gcTime: 0 } } })
  seedQueries(client, [...affected, ...unaffected])
  return { client, wrapper: ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider> }
}
const tag = { tagKey: 7, name: 'Holiday', color: '#22c55e' }

describe('the transactions a tag is on', () => {
  it('counts the rows the person may see, whatever their date, hidden ones too', async () => {
    const { client, wrapper } = setup()
    const hook = await renderHook(() => useTaggedTransactionCount(), { wrapper })
    mockRead.mockResolvedValueOnce({ transactions: [], total: 3 })
    await expect(hook.result.current(7)).resolves.toBe(3)
    const query = new URL(mockRead.mock.calls[0]![0].path, 'https://api.example.test')
    expect(query.pathname).toBe('/v1/account/transaction')
    expect(Object.fromEntries(query.searchParams)).toMatchObject({ includeHidden: 'true', limit: '1', tagKeys: '7' })
    expect(query.searchParams.has('fromDate')).toBe(false)
    // An older server without a total, or a read that failed.
    mockRead.mockResolvedValueOnce({ transactions: [] })
    await expect(hook.result.current(7)).resolves.toBeNull()
    mockRead.mockRejectedValueOnce(new ApiError('network'))
    await expect(hook.result.current(7)).resolves.toBeNull()
    await hook.unmount(); client.clear()
  })

  it('stops waiting for a server that never answers', async () => {
    const { client, wrapper } = setup()
    const hook = await renderHook(() => useTaggedTransactionCount(), { wrapper })
    jest.useFakeTimers()
    try {
      mockRead.mockReturnValueOnce(new Promise(() => {}))
      const settled = jest.fn()
      void hook.result.current(7).then(settled)
      await jest.advanceTimersByTimeAsync(3_900)
      expect(settled).not.toHaveBeenCalled()
      await jest.advanceTimersByTimeAsync(200)
      expect(settled).toHaveBeenCalledWith(null)
    } finally {
      jest.useRealTimers()
    }
    await hook.unmount(); client.clear()
  })
})

describe('tag writes', () => {
  beforeEach(() => jest.clearAllMocks())

  it('creates a tag with its colour', async () => {
    const { client, wrapper } = setup()
    mockWrite.mockImplementation(async (_endpoint, options) => { options.commit({ tag }); return { tag } })
    const hook = await renderHook(() => useCreateTag(), { wrapper })
    await act(async () => { await hook.result.current.mutateAsync({ name: ' Holiday ', color: '#22C55E' }) })
    expect(mockWrite.mock.calls[0]).toMatchObject([{ method: 'POST', path: '/v1/tag' }, { body: { name: 'Holiday', color: '#22c55e' } }])
    await hook.unmount(); client.clear()
  })

  it('sends only what changed, and refreshes the tags and the rows that show them', async () => {
    const { client, wrapper } = setup()
    mockWrite.mockImplementation(async (_endpoint, options) => { options.commit({ tag }); return { tag } })
    const hook = await renderHook(() => useEditTag(), { wrapper })
    await act(async () => { await hook.result.current.mutateAsync({ tagKey: 7, name: 'Holiday' }) })
    expect(mockWrite.mock.calls[0]![0]).toMatchObject({ method: 'PATCH', path: '/v1/tag/7' })
    expect(mockWrite.mock.calls[0]![1].body).toEqual({ name: 'Holiday' })
    expect(invalidatedKeys(client, [...affected, ...unaffected])).toEqual(affected)
    await hook.unmount(); client.clear()
  })

  it('deletes a tag, and refreshes the tags and the rows that showed it', async () => {
    const { client, wrapper } = setup()
    mockWrite.mockImplementation(async (_endpoint, options) => { options.commit(undefined) })
    const hook = await renderHook(() => useDeleteTag(), { wrapper })
    await act(async () => { await hook.result.current.mutateAsync(7) })
    expect(mockWrite.mock.calls[0]![0]).toMatchObject({ method: 'DELETE', path: '/v1/tag/7' })
    expect(invalidatedKeys(client, [...affected, ...unaffected])).toEqual(affected)
    await hook.unmount(); client.clear()
  })

  it('refreshes nothing and tries once when a write fails, and asks for the second factor when that is why', async () => {
    const { client, wrapper } = setup()
    mockWrite.mockRejectedValue(new ApiError('mfa-required', 401))
    const hook = await renderHook(() => ({ edit: useEditTag(), remove: useDeleteTag() }), { wrapper })
    await act(async () => { await expect(hook.result.current.edit.mutateAsync({ tagKey: 7, name: 'x' })).rejects.toMatchObject({ code: 'mfa-required' }) })
    await act(async () => { await expect(hook.result.current.remove.mutateAsync(7)).rejects.toMatchObject({ code: 'mfa-required' }) })
    expect(mockWrite).toHaveBeenCalledTimes(2)
    expect(mockBlockAccess.mock.calls).toEqual([['mfa-required'], ['mfa-required']])
    expect(invalidatedKeys(client, affected)).toEqual([])
    await hook.unmount(); client.clear()
  })

  it.each([
    [new ApiError('http', 404), 'missing'],
    [new ApiError('http', 409), 'taken'],
    [new ApiError('household-read-only', 403), 'read-only'],
    [new ApiError('demo-forbidden', 403), 'demo'],
    [new ApiError('network'), 'network'],
    [new ApiError('http', 500), 'error'],
    [new Error('x'), 'error'],
  ])('names the failure %s', (error, failure) => {
    expect(classifyTagManageFailure(error)).toBe(failure)
  })
})
