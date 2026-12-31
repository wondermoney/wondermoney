import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, renderHook } from '@testing-library/react-native'
import type { ReactNode } from 'react'

import { ApiError } from '@/lib/api/errors'
import { hasAnythingFailed, resetFailures } from '@/lib/rating/run-failures'
import { invalidatedKeys, seedQueries } from '@/test/query-invalidation'

import { useRuleApply } from './use-rules'

const mockWrite = jest.fn()
const mockRead = jest.fn()
const mockBlockAccess = jest.fn()
jest.mock('@/components/providers/product-runtime-provider', () => ({
  useProductRuntime: () => ({ runtime: { epochId: 4, apiClient: { read: mockRead, write: mockWrite } }, blockAccess: mockBlockAccess }),
}))

const affected = [
  ['transactions', 4, 'aggregate', {}], ['transactions', 4, 'review-summary'], ['account', 4, 7, 'credit-card-statements'],
  ['account-insights', 4, 'category-spending'], ['budgets', 'list', 4], ['budgets', 'month', 4, 1, 2026, 12],
  ['recurring', 4, 'items'], ['reports', 4, 'spending-by-category'], ['insights', 4, 'current'], ['accounts', 4],
]
// A rule sets what a row is, never its amount: only the available balance moves, when it hides a pending row.
const unaffected = [['net-worth', 4], ['goals', 4], ['rules', 'read', 4], ['categories', 4], ['transactions', 3, 'aggregate', {}], ['insights', 3, 'current']]

const operation = (status: string) => ({ status, progress: { changed: 2 } })

async function runApply(poll: () => Promise<unknown>) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  seedQueries(client, [...affected, ...unaffected])
  mockWrite.mockResolvedValue({ operationId: 'rule.apply:1' })
  mockRead.mockImplementation(poll)
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>
  const hook = await renderHook(() => useRuleApply({ maxPollAttempts: 4, wait: async () => undefined }), { wrapper })
  await act(async () => { await hook.result.current.start(4) })
  const result = { phase: hook.result.current.state.phase, invalidated: invalidatedKeys(client, [...affected, ...unaffected]) }
  await hook.unmount()
  client.clear()
  return result
}

describe('useRuleApply', () => {
  beforeEach(() => { jest.clearAllMocks(); resetFailures() })

  // Settings › Rules and the transactions screen both start it: the hook refreshes for both.
  it.each(['succeeded', 'partial'])('refreshes every screen built from the changed transactions when the run %s', async (status) => {
    const { phase, invalidated } = await runApply(async () => operation(status))
    expect(phase).toBe('done')
    expect(hasAnythingFailed()).toBe(false)
    expect(invalidated).toEqual(affected)
  })

  it.each(['failed', 'needs_action', 'stale'])('refreshes them too when the run ends %s: what it saved before stays changed', async (status) => {
    const { phase, invalidated } = await runApply(async () => operation(status))
    expect(phase).toBe('error')
    expect(hasAnythingFailed()).toBe(true)
    expect(invalidated).toEqual(affected)
  })

  it.each([
    ['a lost connection', new ApiError('network')],
    ['a server error', new ApiError('http', 503)],
  ])('keeps following the run after %s', async (_name, error) => {
    let polls = 0
    const { phase, invalidated } = await runApply(async () => {
      polls += 1
      if (polls === 1) throw error
      return operation(polls === 2 ? 'running' : 'succeeded')
    })
    expect(phase).toBe('done')
    expect(hasAnythingFailed()).toBe(false)
    expect(invalidated).toEqual(affected)
  })

  it.each([
    ['still runs', async () => operation('running')],
    ['cannot be read', async () => { throw new ApiError('network') }],
    ['needs a second factor to be read', async () => { throw new ApiError('mfa-required') }],
  ])('says the run goes on, and refreshes, when it %s at the end of the wait', async (name, poll) => {
    const { phase, invalidated } = await runApply(poll)
    expect(phase).toBe('background')
    expect(invalidated).toEqual(affected)
    expect(mockBlockAccess).toHaveBeenCalledTimes(name.includes('second factor') ? 1 : 0)
  })

  it('refreshes nothing when the run could not be started', async () => {
    const client = new QueryClient()
    seedQueries(client, affected)
    mockWrite.mockRejectedValue(new ApiError('network'))
    const hook = await renderHook(() => useRuleApply(), { wrapper: ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider> })
    await act(async () => { await hook.result.current.start(4) })
    expect(hook.result.current.state).toEqual({ phase: 'error', reason: 'general' })
    expect(invalidatedKeys(client, affected)).toEqual([])
    client.clear()
  })

  it('starts one run for two quick taps', async () => {
    const client = new QueryClient()
    mockWrite.mockResolvedValue({ operationId: 'rule.apply:1' })
    mockRead.mockResolvedValue(operation('succeeded'))
    const hook = await renderHook(() => useRuleApply(), { wrapper: ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider> })
    await act(async () => { const { start } = hook.result.current; await Promise.all([start(4), start(4)]) })
    expect(mockWrite).toHaveBeenCalledTimes(1)
    client.clear()
  })
})
