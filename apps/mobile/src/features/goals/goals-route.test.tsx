import { act, render, waitFor } from '@testing-library/react-native'
import { useEffect } from 'react'

import { GoalsRoute } from './goals-route'
import { goalFixture } from './test-fixtures'

let mockAccess = 'allowed'
jest.mock('@/features/household/use-write-access', () => ({ useHouseholdWriteAccess: () => ({ access: mockAccess, demo: false, refetch: jest.fn() }) }))

const mockUseGoals = jest.fn()
const mockPush = jest.fn()
const mockMutation = { mutateAsync: jest.fn(), isGoalPending: jest.fn(() => false), clearGoalUnknown: jest.fn(), isGoalUnknown: jest.fn((_goalId: number) => false) }
let mockUnknownGate: null | { payload: { name: string; targetAmount: number } } = null
const mockUseEffect = useEffect
jest.mock('expo-router', () => ({ useFocusEffect: (effect: () => void) => mockUseEffect(effect, [effect]), useRouter: () => ({ push: mockPush }) }))
let capturedState: { status: string; data?: { goals: { goalId: number }[] } } | null = null
let capturedViewGoal: ((goalId: number) => void) | null = null
let capturedCreateGoal: (() => void) | null = null
let capturedRefresh: (() => Promise<void>) | null = null
let capturedRestoreGoal: ((goalId: number) => void) | null = null
let capturedViewDebtStrategy: (() => void) | null = null
jest.mock('./use-goals', () => ({ useGoals: (...args: unknown[]) => mockUseGoals(...args) }))
jest.mock('./use-goal-mutations', () => ({ useGoalMutations: () => mockMutation }))
const mockReviewList = jest.fn()
jest.mock('./use-create-goal', () => ({ useLostGoal: () => ({ needsReview: mockUnknownGate !== null, reviewList: mockReviewList }) }))
jest.mock('@/components/providers/product-runtime-provider', () => ({
  useProductRuntime: () => ({ signOut: jest.fn() }),
}))
jest.mock('./goals-screen', () => ({
  GoalsScreen: ({ state, onRefresh, onViewGoal, onCreateGoal, onRestoreGoal, onViewDebtStrategy }: { state: { status: string }; onRefresh: () => Promise<void>; onViewGoal: (goalId: number) => void; onCreateGoal: () => void; onRestoreGoal: (goalId: number) => void; onViewDebtStrategy: () => void }) => {
    const Native = jest.requireActual<typeof import('react-native')>('react-native')
    capturedState = state
    capturedViewGoal = onViewGoal
    capturedCreateGoal = onCreateGoal
    capturedRefresh = onRefresh
    capturedRestoreGoal = onRestoreGoal
    capturedViewDebtStrategy = onViewDebtStrategy
    return <Native.Text>{state.status}</Native.Text>
  },
}))

describe('GoalsRoute', () => {
  beforeEach(() => { mockAccess = 'allowed'; mockUnknownGate = null; mockReviewList.mockReset().mockResolvedValue({ goals: [] }); mockPush.mockClear(); mockUseGoals.mockReset(); mockMutation.mutateAsync.mockReset(); mockMutation.clearGoalUnknown.mockReset(); mockMutation.isGoalUnknown.mockReturnValue(false) })
  it.each(['refused', 'checking'])('keeps the list readable without creation or restoration while writing is %s', async (access) => {
    mockAccess = access
    mockUseGoals.mockReturnValue({ data: { goals: [] }, isLoading: false, isAccessTransition: false })
    await render(<GoalsRoute />)
    expect(capturedState?.status).toBe('loaded')
    expect(capturedCreateGoal).toBeUndefined()
    expect(capturedRestoreGoal).toBeUndefined()
  })

  it.each([
    [{ isAccessTransition: true }, 'access-transition'],
    [{ isAccessTransition: false, isLoading: true }, 'loading'],
    [{ isAccessTransition: false, isLoading: false, data: { goals: [] }, isRefreshFailure: false, isRefreshing: false }, 'loaded'],
  ])('maps query presentation state', async (query, status) => {
    mockUseGoals.mockReturnValue({ refetch: jest.fn(), error: null, ...query })
    const view = await render(<GoalsRoute />)
    expect(view.getByText(status)).toBeOnTheScreen()
    expect(capturedState?.status).toBe(status)
  })

  it('navigates the dedicated row action to the authenticated dynamic route', async () => {
    mockUseGoals.mockReturnValue({ refetch: jest.fn(), error: null, isAccessTransition: false, isLoading: false, data: { goals: [] }, isRefreshFailure: false, isRefreshing: false })
    await render(<GoalsRoute />)
    capturedViewGoal?.(3)
    expect(mockPush).toHaveBeenCalledWith({ pathname: '/goals/[goalId]', params: { goalId: '3' } })
  })

  it('starts creation from the Goals list action', async () => {
    mockUseGoals.mockReturnValue({ refetch: jest.fn(), error: null, isAccessTransition: false, isLoading: false, data: { goals: [] }, isRefreshFailure: false, isRefreshing: false })
    await render(<GoalsRoute />)
    capturedCreateGoal?.()
    expect(mockPush).toHaveBeenCalledWith('/goals/create')
  })

  it('rejects the create entry action while the active epoch has an unknown outcome', async () => {
    mockUnknownGate = { payload: { name: 'Reserve', targetAmount: 100 } }
    const refetch = jest.fn()
    mockUseGoals.mockReturnValue({ refetch, error: null, isAccessTransition: false, isLoading: false, data: { goals: [] }, isRefreshFailure: false, isRefreshing: false })
    await render(<GoalsRoute />)
    await waitFor(() => expect(mockReviewList).toHaveBeenCalledTimes(1))
    expect(refetch).not.toHaveBeenCalled()
    capturedCreateGoal?.()
    expect(mockPush).not.toHaveBeenCalledWith('/goals/create')
  })

  it('takes changes to a goal again once the list was read after one without an answer', async () => {
    const goals = [goalFixture, { ...goalFixture, goalKey: 9 }]
    const refetch = jest.fn()
    const readAnew = jest.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce({ goals })
    mockMutation.isGoalUnknown.mockImplementation((goalId) => goalId === 9)
    mockUseGoals.mockReturnValue({ refetch, readAnew, error: null, isAccessTransition: false, isLoading: false, data: { goals }, isRefreshFailure: false, isRefreshing: false })
    await render(<GoalsRoute />)
    await act(async () => { await capturedRefresh?.() })
    expect(mockMutation.clearGoalUnknown).not.toHaveBeenCalled()
    await act(async () => { await capturedRefresh?.() })
    expect(mockMutation.clearGoalUnknown.mock.calls).toEqual([[9]])
    expect(refetch).not.toHaveBeenCalled()
  })

  it('reads every goal, archived ones included, for the page to filter', async () => {
    mockUseGoals.mockReturnValue({ refetch: jest.fn(), error: null, isAccessTransition: false, isLoading: false, data: { goals: [goalFixture, { ...goalFixture, goalKey: 9, status: 'archived' }] }, isRefreshFailure: false, isRefreshing: false })
    await render(<GoalsRoute />)
    expect(mockUseGoals).toHaveBeenCalledWith(true)
    expect(capturedState?.data?.goals.map((goal) => goal.goalId)).toEqual([3, 9])
  })

  it('navigates to the debt payoff strategy screen from the Goals list action', async () => {
    mockUseGoals.mockReturnValue({ refetch: jest.fn(), error: null, isAccessTransition: false, isLoading: false, data: { goals: [] }, isRefreshFailure: false, isRefreshing: false })
    await render(<GoalsRoute />)
    capturedViewDebtStrategy?.()
    expect(mockPush).toHaveBeenCalledWith('/goals/debt-strategy')
  })

  it('restores a goal through the mutation and does not navigate away', async () => {
    mockUseGoals.mockReturnValue({ refetch: jest.fn(), error: null, isAccessTransition: false, isLoading: false, data: { goals: [] }, isRefreshFailure: false, isRefreshing: false })
    await render(<GoalsRoute />)
    capturedRestoreGoal?.(9)
    await waitFor(() => expect(mockMutation.mutateAsync).toHaveBeenCalledWith({ kind: 'restore', goalId: 9 }))
    expect(mockPush).not.toHaveBeenCalled()
  })
})
