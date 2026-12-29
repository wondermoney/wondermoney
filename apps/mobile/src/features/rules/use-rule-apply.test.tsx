import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, renderHook } from '@testing-library/react-native'
import type { ReactNode } from 'react'

import { hasAnythingFailed, resetFailures } from '@/lib/rating/run-failures'
import { invalidatedKeys, seedQueries } from '@/test/query-invalidation'

import { useRuleApply } from './use-rules'

const mockWrite = jest.fn()
const mockRead = jest.fn()
jest.mock('@/components/providers/product-runtime-provider', () => ({
  useProductRuntime: () => ({ runtime: { epochId: 4, apiClient: { read: mockRead, write: mockWrite } }, blockAccess: jest.fn() }),
}))

const affected = [
  ['transactions', 4, 'aggregate', {}], ['transactions', 4, 'review-summary'], ['account', 4, 7, 'credit-card-statements'],
  ['account-insights', 4, 'category-spending'], ['budgets', 'list', 4], ['budgets', 'month', 4, 1, 2026, 12],
  ['recurring', 4, 'items'], ['reports', 4, 'spending-by-category'], ['insights', 4, 'current'], ['accounts', 4],
]
// A rule sets what a row is, never its amount: only the available balance moves, when it hides a pending row.
const unaffected = [['net-worth', 4], ['goals', 4], ['rules', 'read', 4], ['categories', 4], ['transactions', 3, 'aggregate', {}], ['insights', 3, 'current']]

async function runApply(status: string) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  seedQueries(client, [...affected, ...unaffected])
  mockWrite.mockResolvedValue({ operationId: 'rule.apply:1' })
  mockRead.mockResolvedValue({ status, progress: { changed: 2 } })
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>
  const hook = await renderHook(() => useRuleApply({ wait: async () => undefined }), { wrapper })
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
    const { phase, invalidated } = await runApply(status)
    expect(phase).toBe('done')
    expect(hasAnythingFailed()).toBe(false)
    expect(invalidated).toEqual(affected)
  })

  it.each(['failed', 'needs_action', 'stale'])('refreshes nothing when the run ends %s', async (status) => {
    const { phase, invalidated } = await runApply(status)
    expect(phase).toBe('error')
    expect(hasAnythingFailed()).toBe(true)
    expect(invalidated).toEqual([])
  })
})
