import { onlineManager, QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, render, waitFor } from '@testing-library/react-native'
import { I18nextProvider } from 'react-i18next'
import { RefreshControl, type RefreshControlProps } from 'react-native'

import { ApiError } from '@/lib/api/errors'
import { initMobileI18n } from '@/lib/i18n'

import { GoalsRoute } from './goals-route'
import { archivedGoalsKey } from './query-keys'
import { goalFixture } from './test-fixtures'
import type { useGoalMutations } from './use-goal-mutations'

const goals = { goals: [{ ...goalFixture, type: 'save_up' }] }
const mockRead = jest.fn()
const mockWrite = jest.fn()
let mockMoney: ReturnType<typeof useGoalMutations>

jest.mock('expo-router', () => ({ useFocusEffect: jest.fn(), useRouter: () => ({ push: jest.fn() }) }))
jest.mock('@/features/household/use-household-members', () => ({ useHouseholdMembers: () => ({ roleKnown: true, readOnly: false, refetch: async () => undefined }) }))
// Where money is assigned from on this page; the lock is the page's own.
jest.mock('./goal-contribution', () => ({ GoalContribution: ({ mutation }: { mutation: typeof mockMoney }) => { mockMoney = mutation; return null } }))
jest.mock('@/components/providers/product-runtime-provider', () => {
  const value = { runtime: { epochId: 3, apiClient: { read: (endpoint: unknown) => mockRead(endpoint), write: (...args: unknown[]) => mockWrite(...args) } }, blockAccess: jest.fn(), signOut: jest.fn() }
  return { useProductRuntime: () => value }
})

// The preset's RefreshControl renders without its props; it keeps the last one mounted instead.
const pullToRefresh = () => act(async () => { (RefreshControl as unknown as { latestRef: { props: RefreshControlProps } }).latestRef.props.onRefresh!() })

it('unlocks a goal whose money was moved without an answer when a refresh begun offline is answered', async () => {
  const i18n = await initMobileI18n('en')
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity }, mutations: { retry: false, gcTime: 0, networkMode: 'always' } } })
  client.setQueryData(archivedGoalsKey(3), goals)
  mockRead.mockResolvedValue(goals)
  mockWrite.mockRejectedValue(new ApiError('network'))
  const page = () => <I18nextProvider i18n={i18n}><QueryClientProvider client={client}><GoalsRoute /></QueryClientProvider></I18nextProvider>
  const view = await render(page())
  const { goalKey } = goalFixture
  await act(async () => { await mockMoney.mutateAsync({ kind: 'assign', goalId: goalKey, amount: 10 }).catch(() => undefined) })
  expect(mockMoney.isGoalWriteBlocked(goalKey)).toBe(true)
  try {
    onlineManager.setOnline(false)
    await pullToRefresh()
    await waitFor(() => expect(client.getQueryState(archivedGoalsKey(3))?.fetchStatus).toBe('paused'))
    expect(mockMoney.isGoalWriteBlocked(goalKey)).toBe(true)
    // The page renders while the read waits, which gives the query the page's own function.
    await view.rerender(page())
    await act(async () => { onlineManager.setOnline(true) })
    await waitFor(() => expect(mockMoney.isGoalWriteBlocked(goalKey)).toBe(false))
  } finally {
    onlineManager.setOnline(true)
    client.clear()
  }
})
