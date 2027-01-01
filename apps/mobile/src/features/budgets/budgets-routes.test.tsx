import { fireEvent, render } from '@testing-library/react-native'

import type { BudgetMonthScreenProps } from './budget-month-screen'
import { BudgetMonthRoute } from './budget-month-route'
import { BudgetsRoute } from './budgets-route'
import { budgetFixture } from './test-fixtures'

const mockPush = jest.fn()
const mockReplace = jest.fn()
const mockUsePreventRemove = jest.fn((_preventRemove: boolean, _onPrevented?: (options: { data: { action: object }; repeat: () => void }) => void) => jest.fn())
let mockParams: Record<string, string | string[] | undefined> = {}
const mockUseBudgets = jest.fn()
const mockUseBudgetMonth = jest.fn()
const mockCategoryMutation = { isPending: false, mutateAsync: jest.fn() }
const mockCategoryDeleteMutation = { isPending: false, mutateAsync: jest.fn() }
jest.mock('expo-router', () => ({ useRouter: () => ({ push: mockPush, replace: mockReplace }), usePreventRemove: (preventRemove: boolean, onPrevented?: (options: { data: { action: object }; repeat: () => void }) => void) => mockUsePreventRemove(preventRemove, onPrevented), useLocalSearchParams: () => mockParams }))
jest.mock('@/features/goals/use-goals', () => ({ useGoals: () => ({ data: undefined, refetch: jest.fn() }) }))
jest.mock('@/features/navigation/demo-banner', () => ({ useProfileDemoFlag: () => false }))
let mockRole: 'member' | 'viewer' | 'pending' = 'member'
jest.mock('@/features/household/use-household', () => ({ useHousehold: () => ({ data: { viewerAppuserKey: 2, members: [{ appuserKey: 2, role: mockRole }] } }) }))
jest.mock('./use-budgets', () => ({ useBudgets: () => mockUseBudgets() }))
jest.mock('@/features/household/use-household-members', () => ({
  useHouseholdMembers: () => ({ ...jest.requireActual('@/features/household/member-attribution').NO_HOUSEHOLD_MEMBERS, roleKnown: mockRole !== 'pending', refetch: jest.fn(), readOnly: mockRole === 'viewer' }),
}))
jest.mock('@/features/household/use-write-access', () => ({
  useHouseholdWriteAccess: () => ({ access: { member: 'allowed', viewer: 'refused', pending: 'checking' }[mockRole], refetch: jest.fn() }),
}))
jest.mock('./use-budget-month', () => ({ useBudgetMonth: (...args: unknown[]) => mockUseBudgetMonth(...args) }))
jest.mock('./use-budget-year', () => ({ useBudgetYear: () => ({ data: undefined, refetch: jest.fn() }) }))
jest.mock('./use-budget-suggestions', () => ({ useBudgetSuggestions: () => ({ data: undefined }) }))
jest.mock('./use-budget-category-mutation', () => ({ useBudgetCategoryMutation: () => mockCategoryMutation }))
jest.mock('./use-budget-category-delete-mutation', () => ({ useBudgetCategoryDeleteMutation: () => mockCategoryDeleteMutation }))
let mockListActions: { onCreateBudget?: unknown; onEditBudget?: unknown } = {}
jest.mock('./budgets-screen', () => ({
  BudgetsScreen: ({ onOpenBudget, onCreateBudget, onEditBudget }: { onOpenBudget: (id: number, year: number, month: number) => void; onCreateBudget?: unknown; onEditBudget?: unknown }) => {
    mockListActions = { onCreateBudget, onEditBudget }
    const Native = jest.requireActual<typeof import('react-native')>('react-native')
    return <Native.Pressable accessibilityRole="button" accessibilityLabel="Open budget" onPress={() => onOpenBudget(7, 2026, 7)}><Native.Text>Open</Native.Text></Native.Pressable>
  },
}))
jest.mock('./budget-month-screen', () => ({
  BudgetMonthScreen: ({ state, onPrevious, onNext, onAddCategory, onSaveCategory, onRemoveCategory, categoriesReadOnly, onOpenIncome, onManageAccounts, onEdit }: BudgetMonthScreenProps) => {
    const Native = jest.requireActual<typeof import('react-native')>('react-native')
    const budget = 'budget' in state ? state.budget : undefined
    return <>
      <Native.Text>{`${state.status}:${budget?.year ?? '-'}:${budget?.month ?? '-'}`}</Native.Text>
      <Native.Pressable accessibilityRole="button" accessibilityLabel="Previous" onPress={onPrevious} />
      <Native.Pressable accessibilityRole="button" accessibilityLabel="Next" onPress={onNext} />
      {onManageAccounts && <Native.Pressable accessibilityRole="button" accessibilityLabel="Accounts" onPress={onManageAccounts} />}
      {onEdit && <Native.Pressable accessibilityRole="button" accessibilityLabel="Edit budget" onPress={onEdit} />}
      {onAddCategory && <Native.Pressable accessibilityRole="button" accessibilityLabel="Add category" onPress={onAddCategory} />}
      {onSaveCategory && !categoriesReadOnly && <Native.Pressable accessibilityRole="button" accessibilityLabel="Save child route" onPress={() => void onSaveCategory(11, { amount: 90, recurrency: 'MONTHLY', applyToFollowingMonths: false })} />}
      {onRemoveCategory && <Native.Pressable accessibilityRole="button" accessibilityLabel="Remove child route" onPress={() => void onRemoveCategory(11, 'forward')} />}
      {onOpenIncome ? <>
        <Native.Pressable accessibilityRole="button" accessibilityLabel="Open income" onPress={() => onOpenIncome(4)} />
        <Native.Pressable accessibilityRole="button" accessibilityLabel="Add income" onPress={() => onOpenIncome(null)} />
      </> : null}
    </>
  },
}))

describe('budget routes', () => {
  beforeEach(() => { mockPush.mockReset(); mockReplace.mockReset(); mockUsePreventRemove.mockClear(); mockUseBudgets.mockReset(); mockUseBudgetMonth.mockReset(); mockCategoryMutation.isPending = false; mockCategoryMutation.mutateAsync.mockReset().mockResolvedValue(undefined); mockCategoryDeleteMutation.isPending = false; mockCategoryDeleteMutation.mutateAsync.mockReset().mockResolvedValue(undefined); mockParams = {}; mockRole = 'member' })

  it('allows viewers to open budgets but hides creation and editing', async () => {
    mockRole = 'viewer'
    mockUseBudgets.mockReturnValue({ data: { budgets: [budgetFixture] }, isLoading: false, isAccessTransition: false, isRefreshFailure: false, refetch: jest.fn() })
    const view = await render(<BudgetsRoute />)
    expect(mockListActions.onCreateBudget).toBeUndefined()
    expect(mockListActions.onEditBudget).toBeUndefined()
    expect(view.getByRole('button', { name: 'Open budget' })).toBeOnTheScreen()
  })

  it('opens a nested month route from the list', async () => {
    mockUseBudgets.mockReturnValue({ data: { budgets: [budgetFixture] }, isLoading: false, isAccessTransition: false, isRefreshFailure: false, refetch: jest.fn() })
    const view = await render(<BudgetsRoute />)
    await fireEvent.press(view.getByRole('button', { name: 'Open budget' }))
    expect(mockPush).toHaveBeenCalledWith({ pathname: '/budgets/[budgetId]/[year]/[month]', params: { budgetId: '7', year: '2026', month: '7' } })
  })

  it('rejects malformed params locally without a valid request', async () => {
    mockParams = { budgetId: ['7'], year: '2026', month: '7' }
    mockUseBudgetMonth.mockReturnValue({ isInvalidRoute: true, refetch: jest.fn() })
    const view = await render(<BudgetMonthRoute />)
    expect(mockUseBudgetMonth).toHaveBeenCalledWith(null, 2026, 7)
    expect(view.getByText('invalid-route:-:-')).toBeOnTheScreen()
  })

  it('uses route period over response metadata and rolls Jan/Dec navigation', async () => {
    mockParams = { budgetId: '7', year: '2026', month: '1' }
    mockUseBudgetMonth.mockReturnValue({ isInvalidRoute: false, isAccessTransition: false, isLoading: false, data: { budget: { ...budgetFixture, year: 2020, month: 8 }, hasPreviousMonth: true, hasNextMonth: true }, isRefreshFailure: false, refetch: jest.fn() })
    const view = await render(<BudgetMonthRoute />)
    expect(view.getByText('loaded:2026:1')).toBeOnTheScreen()
    await fireEvent.press(view.getByRole('button', { name: 'Previous' }))
    expect(mockReplace).toHaveBeenLastCalledWith({ pathname: '/budgets/[budgetId]/[year]/[month]', params: { budgetId: '7', year: '2025', month: '12' } })
    mockParams = { budgetId: '7', year: '2026', month: '12' }
    await view.rerender(<BudgetMonthRoute />)
    await fireEvent.press(view.getByRole('button', { name: 'Next' }))
    expect(mockReplace).toHaveBeenLastCalledWith({ pathname: '/budgets/[budgetId]/[year]/[month]', params: { budgetId: '7', year: '2027', month: '1' } })
  })

  it.each(['viewer', 'pending'] as const)('leaves navigation and linked accounts but no month writes for a %s role', async (role) => {
    mockRole = role
    mockParams = { budgetId: '7', year: '2026', month: '4' }
    mockUseBudgetMonth.mockReturnValue({ data: { budget: budgetFixture } })
    const view = await render(<BudgetMonthRoute />)
    expect(view.getAllByRole('button').map(button => button.props.accessibilityLabel)).toEqual(['Previous', 'Next', 'Accounts'])
    await fireEvent.press(view.getByRole('button', { name: 'Accounts' }))
    expect(mockPush).toHaveBeenCalledWith({ pathname: '/budgets/[budgetId]/accounts', params: { budgetId: '7' } })

    mockUseBudgetMonth.mockReturnValue({ data: { budget: { ...budgetFixture, accounts: [] } } })
    await view.rerender(<BudgetMonthRoute />)
    expect(view.getByRole('button', { name: 'Accounts' })).toBeOnTheScreen()
  })

  it('opens the income editor for the month, except for a household viewer', async () => {
    mockParams = { budgetId: '7', year: '2026', month: '4' }
    mockUseBudgetMonth.mockReturnValue({ isInvalidRoute: false, isAccessTransition: false, isLoading: false, data: { budget: budgetFixture, hasPreviousMonth: true, hasNextMonth: true }, isRefreshFailure: false, refetch: jest.fn() })
    const view = await render(<BudgetMonthRoute />)
    await fireEvent.press(view.getByRole('button', { name: 'Open income' }))
    await fireEvent.press(view.getByRole('button', { name: 'Add income' }))
    const params = { budgetId: '7', year: '2026', month: '4' }
    expect(mockPush.mock.calls).toEqual([
      [{ pathname: '/budgets/[budgetId]/income', params: { ...params, incomeId: '4' } }],
      [{ pathname: '/budgets/[budgetId]/income', params }],
    ])

    mockRole = 'viewer'
    await view.rerender(<BudgetMonthRoute />)
    expect(view.queryByRole('button', { name: 'Open income' })).toBeNull()
  })

  it('uses validated route period, not response metadata, for child category writes', async () => {
    mockParams = { budgetId: '7', year: '2028', month: '4' }
    mockUseBudgetMonth.mockReturnValue({ isInvalidRoute: false, isAccessTransition: false, isLoading: false, data: { budget: { ...budgetFixture, year: 2020, month: 8 }, hasPreviousMonth: true, hasNextMonth: true }, isRefreshFailure: false, refetch: jest.fn() })
    const view = await render(<BudgetMonthRoute />)
    await fireEvent.press(view.getByRole('button', { name: 'Save child route' }))
    expect(mockCategoryMutation.mutateAsync).toHaveBeenCalledWith({ budgetId: 7, year: 2028, month: 4, categoryId: 11, value: { amount: 90, recurrency: 'MONTHLY', applyToFollowingMonths: false } })
  })

  it('carries the viewed period when opening Add category', async () => {
    mockParams = { budgetId: '7', year: '2028', month: '4' }
    mockUseBudgetMonth.mockReturnValue({ data: { budget: budgetFixture, hasPreviousMonth: true, hasNextMonth: true } })
    const view = await render(<BudgetMonthRoute />)
    await fireEvent.press(view.getByRole('button', { name: 'Add category' }))
    expect(mockPush).toHaveBeenCalledWith({ pathname: '/budgets/[budgetId]/categories/add', params: { budgetId: '7', year: '2028', month: '4' } })
  })

  it('blocks navigator back removal while the guarded category write is pending', async () => {
    mockParams = { budgetId: '7', year: '2028', month: '4' }
    mockCategoryMutation.isPending = true
    mockUseBudgetMonth.mockReturnValue({ isInvalidRoute: false, isAccessTransition: false, isLoading: false, data: { budget: budgetFixture, hasPreviousMonth: true, hasNextMonth: true }, isRefreshFailure: false, refetch: jest.fn() })
    await render(<BudgetMonthRoute />)
    expect(mockUsePreventRemove.mock.lastCall?.[0]).toBe(true)
  })

  it('blocks navigator back removal while the guarded category deletion is pending', async () => {
    mockParams = { budgetId: '7', year: '2028', month: '4' }
    mockCategoryDeleteMutation.isPending = true
    mockUseBudgetMonth.mockReturnValue({ isInvalidRoute: false, isAccessTransition: false, isLoading: false, data: { budget: budgetFixture, hasPreviousMonth: true, hasNextMonth: true }, isRefreshFailure: false, refetch: jest.fn() })
    await render(<BudgetMonthRoute />)
    expect(mockUsePreventRemove.mock.lastCall?.[0]).toBe(true)
  })

  it('uses validated route period, not response metadata, for child category removal', async () => {
    mockParams = { budgetId: '7', year: '2028', month: '4' }
    mockUseBudgetMonth.mockReturnValue({ isInvalidRoute: false, isAccessTransition: false, isLoading: false, data: { budget: { ...budgetFixture, year: 2020, month: 8 }, hasPreviousMonth: true, hasNextMonth: true }, isRefreshFailure: false, refetch: jest.fn() })
    const view = await render(<BudgetMonthRoute />)
    await fireEvent.press(view.getByRole('button', { name: 'Remove child route' }))
    expect(mockCategoryDeleteMutation.mutateAsync).toHaveBeenCalledWith({ budgetId: 7, categoryId: 11, scope: 'forward', year: 2028, month: 4 })
  })
})
