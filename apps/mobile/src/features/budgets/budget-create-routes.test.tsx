import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render, waitFor } from '@testing-library/react-native'
import type { ReactNode } from 'react'
import { Alert, Text } from 'react-native'

import { ApiError } from '@/lib/api/errors'

import { BudgetAddCategoryRoute } from './budget-add-category-route'
import { BudgetCreateRoute } from './budget-create-route'
import type { BudgetDraft } from './budget-create-model'
import type { BudgetAddCategoryWrite, BudgetCreateWrite } from './budgets-contract'
import { FirstBudgetPushOffer } from './first-budget-push-offer'
import { budgetFixture } from './test-fixtures'

const mockCreatePayload: BudgetCreateWrite = { houseHoldSize: 2, dependentsNum: 0, incomes: [] }
const mockCategoryPayload: BudgetAddCategoryWrite = { categoryKey: 12, amountBudgeted: 80, recurrency: 'MONTHLY' }
const mockDraft: BudgetDraft = { household: 2, dependents: 0, incomes: [], visibility: 'household' }
const mockCreate = { isPending: false, lostBudget: null, checkBudgets: jest.fn(), createAnother: jest.fn(), mutateAsync: jest.fn() }
const mockAddCategory = { isPending: false, mutateAsync: jest.fn() }
const mockInventory = jest.fn()
let mockReadOnly = false
jest.mock('@/features/household/use-household-members', () => ({ useHouseholdMembers: () => ({ readOnly: mockReadOnly }) }))
jest.mock('@/features/navigation/demo-banner', () => ({ useIsDemoAccount: () => false }))
let mockAccounts: { data?: { accounts: object[]; currencyCode?: string }; isPending: boolean } = { isPending: true }
const mockUseBudgets = jest.fn()
const mockUseBudgetMonth = jest.fn()
const mockRead = jest.fn()
const mockReplace = jest.fn()
const mockUsePreventRemove = jest.fn((_preventRemove: boolean, _onPrevented?: (options: { data: { action: object }; repeat: () => void }) => void) => jest.fn())
let mockParams: { firstBudget?: string; budgetId: string; year?: string; month?: string } = { budgetId: '7' }

jest.mock('@/features/notifications/push-offer', () => ({
  PushOffer: ({ category, confirmation }: { category: string; confirmation?: string }) => {
    const Native = jest.requireActual<typeof import('react-native')>('react-native')
    return <><Native.Text>{confirmation}</Native.Text><Native.Text>{category}</Native.Text></>
  },
}))
jest.mock('expo-router', () => ({
  useRoute: () => ({ key: 'create-visit' }),
  useLocalSearchParams: () => mockParams,
  usePreventRemove: (preventRemove: boolean, onPrevented?: (options: { data: { action: object }; repeat: () => void }) => void) => mockUsePreventRemove(preventRemove, onPrevented),
  useRouter: () => ({ replace: mockReplace }),
}))
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'en', resolvedLanguage: 'en' } }) }))
jest.mock('@/components/providers/product-runtime-provider', () => ({
  useProductRuntime: () => ({ runtime: { epochId: 8, apiClient: { read: mockRead } } }),
}))
jest.mock('@/features/categories/categories-view-model', () => ({ mapCategories: () => [{ id: 12, name: 'Power', children: [] }] }))
jest.mock('@/features/categories/use-categories', () => ({ useCategories: () => ({ data: { categories: [] }, isLoading: false, isError: false, isAccessTransition: false, refetch: jest.fn() }) }))
jest.mock('@/features/accounts/use-accounts', () => ({ useAccounts: () => mockAccounts }))
jest.mock('./use-budget-inventory', () => ({ useBudgetInventory: () => mockInventory() }))
jest.mock('./use-budgets', () => ({ useBudgets: () => mockUseBudgets() }))
jest.mock('./use-budget-month', () => ({ useBudgetMonth: () => mockUseBudgetMonth() }))
jest.mock('./use-create-budget', () => {
  const actual = jest.requireActual<typeof import('./use-create-budget')>('./use-create-budget')
  return { ...actual, useCreateBudget: () => mockCreate }
})
jest.mock('./use-add-budget-category', () => {
  const actual = jest.requireActual<typeof import('./use-add-budget-category')>('./use-add-budget-category')
  return { ...actual, useAddBudgetCategory: () => mockAddCategory }
})
jest.mock('./budget-create-screen', () => ({
  BudgetCreateScreen: (props: { currency: string | null; candidates: readonly { id: number }[] | null; reconciliationFailed: boolean; failure: string | null; onSubmit: (value: BudgetCreateWrite, draft: BudgetDraft) => Promise<void>; onCreateAnother: () => void; onBack: () => void; onDirtyChange?: (dirty: boolean) => void }) => {
    const Native = jest.requireActual<typeof import('react-native')>('react-native')
    return <><Native.Text>{`create:${props.failure ?? 'none'}:${props.reconciliationFailed ? 'failed' : props.candidates?.map((item) => item.id).join(',') ?? 'open'}`}</Native.Text><Native.Text>{`currency:${props.currency}`}</Native.Text><Native.Pressable accessibilityRole="button" accessibilityLabel="Submit create" onPress={() => void props.onSubmit(mockCreatePayload, mockDraft)} /><Native.Pressable accessibilityRole="button" accessibilityLabel="Create another test" onPress={props.onCreateAnother} /><Native.Pressable accessibilityRole="button" accessibilityLabel="Change a value" onPress={() => props.onDirtyChange?.(true)} /><Native.Pressable accessibilityRole="button" accessibilityLabel="Close form" onPress={props.onBack} /></>
  },
}))
jest.mock('./budget-add-category-screen', () => ({
  BudgetAddCategoryScreen: (props: { status: string; failure: string | null; reconciliation: string | null; onSubmit: (value: BudgetAddCategoryWrite) => Promise<void>; onNewAttempt: () => void; onBack: () => void; onDirtyChange?: (dirty: boolean) => void }) => {
    const Native = jest.requireActual<typeof import('react-native')>('react-native')
    return <><Native.Text>{`state:${props.status}`}</Native.Text><Native.Text>{`category:${props.failure ?? 'none'}:${props.reconciliation ?? 'open'}`}</Native.Text><Native.Pressable accessibilityRole="button" accessibilityLabel="Submit category" onPress={() => void props.onSubmit(mockCategoryPayload)} /><Native.Pressable accessibilityRole="button" accessibilityLabel="New category attempt" onPress={props.onNewAttempt} /><Native.Pressable accessibilityRole="button" accessibilityLabel="Close category" onPress={props.onBack} /><Native.Pressable accessibilityRole="button" accessibilityLabel="Change category" onPress={() => props.onDirtyChange?.(true)} /></>
  },
}))

const wrapper = ({ children }: { children: ReactNode }) => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>
}

describe('cancelled budget creation reconciliation', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    mockReadOnly = false
    mockCreate.isPending = false
    mockCreate.mutateAsync.mockRejectedValue(new ApiError('cancelled'))
    mockCreate.checkBudgets.mockResolvedValue([{ id: 9, name: 'Candidate' }])
    mockInventory.mockReturnValue({ data: { budgets: [{ budgetKey: 7, name: 'Existing', budgetTemplates: [] }] }, isLoading: false, isError: false })
    mockRead.mockImplementation(async (endpoint: { path: string }) => endpoint.path === '/v1/budget/full'
      ? { budgets: [budgetFixture] }
      : { budgets: [{ budgetKey: 7, name: 'Existing', budgetTemplates: [] }, { budgetKey: 9, name: 'Candidate', budgetTemplates: [] }] })
  })

  it('asks before it closes a changed form, not an untouched or a saved one', async () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined)
    const view = await render(<BudgetCreateRoute />, { wrapper })
    await fireEvent.press(view.getByRole('button', { name: 'Change a value' }))
    await fireEvent.press(view.getByRole('button', { name: 'Close form' }))
    expect(alert).toHaveBeenCalledTimes(1)
    expect(mockReplace).not.toHaveBeenCalled()
    await act(async () => alert.mock.lastCall?.[2]?.[0]?.onPress?.())
    expect(mockReplace).not.toHaveBeenCalled()

    // Saved, and the new budget is still loading: nothing is lost any more.
    mockCreate.mutateAsync.mockResolvedValue({ budgetKey: 9 })
    mockRead.mockReturnValue(new Promise(() => undefined))
    await fireEvent.press(view.getByRole('button', { name: 'Submit create' }))
    expect(mockUsePreventRemove.mock.lastCall?.[0]).toBe(false)
    await fireEvent.press(view.getByRole('button', { name: 'Close form' }))
    expect(mockReplace).toHaveBeenCalledWith('/budgets')
    expect(alert).toHaveBeenCalledTimes(1)
    alert.mockRestore()
  })

  it('keeps a viewer out of setup even on direct navigation', async () => {
    mockReadOnly = true
    const view = await render(<BudgetCreateRoute />, { wrapper })
    expect(view.getByText('budgetCreate.failures.read-only')).toBeOnTheScreen()
    expect(view.queryByRole('button', { name: 'Submit create' })).toBeNull()
    expect(mockCreate.mutateAsync).not.toHaveBeenCalled()
  })

  // The API creates a budget in its creator's own currency, the one the accounts answer names.
  it.each([
    [{ data: { accounts: [], currencyCode: 'JPY' }, isPending: false }, 'JPY'],
    [{ data: { accounts: [], currencyCode: 'KWD' }, isPending: false }, 'KWD'],
    // An older server names it only on the person's own accounts.
    [{ data: { accounts: [{ isOwnedByViewer: false, accountOwnerAppuserKey: { currencyKey: { code: 'EUR' } } }, { isOwnedByViewer: true, accountOwnerAppuserKey: { currencyKey: { code: 'JPY' } } }] }, isPending: false }, 'JPY'],
    [{ isPending: true }, 'null'],
    [{ data: { accounts: [] }, isPending: false }, 'null'],
  ])('gives the form the currency the budget will be created in, or none', async (accounts, currency) => {
    mockAccounts = accounts
    const view = await render(<BudgetCreateRoute />, { wrapper })
    expect(view.getByText(`currency:${currency}`)).toBeOnTheScreen()
  })

  it.each([true, false])('marks only a confirmed first creation on the destination (first = %s)', async (first) => {
    if (first) mockInventory.mockReturnValue({ data: { budgets: [] } })
    mockCreate.mutateAsync.mockResolvedValueOnce({ budgetKey: 7 })
    const view = await render(<BudgetCreateRoute />, { wrapper })
    await fireEvent.press(view.getByRole('button', { name: 'Submit create' }))
    await waitFor(() => expect(mockReplace).toHaveBeenCalledWith({
      pathname: '/budgets/[budgetId]/[year]/[month]',
      params: { budgetId: '7', year: '2026', month: '7', ...(first ? { firstBudget: 'create-visit' } : {}) },
    }))
  })

  it('shows the offer after creation, never from a link to a budget alone', async () => {
    const client = new QueryClient()
    const wrap = (children: ReactNode) => <QueryClientProvider client={client}>{children}</QueryClientProvider>
    mockParams = { budgetId: '7', firstBudget: 'create-visit' }
    const view = await render(wrap(<FirstBudgetPushOffer />))
    expect(view.queryByText('budgetAlerts')).toBeNull()
    mockInventory.mockReturnValue({ data: { budgets: [] } })
    mockCreate.mutateAsync.mockResolvedValueOnce({ budgetKey: 7 })
    await view.rerender(wrap(<BudgetCreateRoute />))
    await fireEvent.press(view.getByRole('button', { name: 'Submit create' }))
    await waitFor(() => expect(mockReplace).toHaveBeenCalled())
    const review = <FirstBudgetPushOffer budgetId={7}><Text>review</Text></FirstBudgetPushOffer>
    await view.rerender(wrap(review))
    expect(view.getByText('review')).toBeOnTheScreen()
    expect(view.getByText('budgetAlerts')).toBeOnTheScreen()
    expect(view.getByText('milestones.first_budget')).toBeOnTheScreen()
    await view.unmount()
    const replay = await render(wrap(review))
    expect(replay.queryByText('review')).toBeNull()
    expect(replay.queryByText('milestones.first_budget')).toBeNull()
  })

  it.each([true, false])('uses the creator’s first save even when the visible list suggests otherwise (first = %s)', async (firstBudget) => {
    const client = new QueryClient()
    const wrap = (children: ReactNode) => <QueryClientProvider client={client}>{children}</QueryClientProvider>
    mockParams = { budgetId: '9', firstBudget: 'create-visit' }
    if (!firstBudget) mockInventory.mockReturnValue({ data: { budgets: [] } })
    mockCreate.mutateAsync.mockResolvedValueOnce({ budgetKey: 9, firstBudget })
    const view = await render(wrap(<BudgetCreateRoute />))
    await fireEvent.press(view.getByRole('button', { name: 'Submit create' }))
    await waitFor(() => expect(mockReplace).toHaveBeenCalledWith(firstBudget ? { pathname: '/budgets', params: { firstBudget: 'create-visit' } } : '/budgets'))
    await view.rerender(wrap(<FirstBudgetPushOffer />))
    expect(Boolean(view.queryByText('milestones.first_budget'))).toBe(firstBudget)
    expect(view.queryByText('budgetAlerts')).toBeNull()
  })

  it('keeps the first creation marker when falling back to the list', async () => {
    mockInventory.mockReturnValue({ data: { budgets: [] } })
    mockCreate.mutateAsync.mockResolvedValueOnce({ budgetKey: 9 })
    const view = await render(<BudgetCreateRoute />, { wrapper })
    await fireEvent.press(view.getByRole('button', { name: 'Submit create' }))
    await waitFor(() => expect(mockReplace).toHaveBeenCalledWith({ pathname: '/budgets', params: { firstBudget: 'create-visit' } }))
  })

  it('reads the budgets, retains the payload, and blocks resubmit until Create another', async () => {
    const view = await render(<BudgetCreateRoute />, { wrapper })
    await act(async () => { fireEvent.press(view.getByRole('button', { name: 'Submit create' })) })
    await waitFor(() => expect(view.getByText('create:unknown:9')).toBeOnTheScreen())
    expect(mockCreate.checkBudgets).toHaveBeenCalledTimes(1)
    await act(async () => { fireEvent.press(view.getByRole('button', { name: 'Submit create' })) })
    expect(mockCreate.mutateAsync).toHaveBeenCalledTimes(1)
    expect(mockCreate.mutateAsync).toHaveBeenCalledWith({ draft: mockDraft, payload: mockCreatePayload })
    await act(async () => { fireEvent.press(view.getByRole('button', { name: 'Create another test' })) })
    await waitFor(() => expect(view.getByText('create:none:open')).toBeOnTheScreen())
    await act(async () => { fireEvent.press(view.getByRole('button', { name: 'Submit create' })) })
    await waitFor(() => expect(mockCreate.mutateAsync).toHaveBeenCalledTimes(2))
    expect(mockCreate.mutateAsync).toHaveBeenLastCalledWith({ draft: mockDraft, payload: mockCreatePayload })
  })

  it('keeps the form open for another try when the budget never left the phone', async () => {
    mockCreate.mutateAsync.mockRejectedValue(new ApiError('network', undefined, { writeDispatchState: 'pre-dispatch' }))
    const view = await render(<BudgetCreateRoute />, { wrapper })
    for (const calls of [1, 2]) {
      await fireEvent.press(view.getByRole('button', { name: 'Submit create' }))
      await waitFor(() => expect(view.getByText('create:general:open')).toBeOnTheScreen())
      expect(mockCreate.mutateAsync).toHaveBeenCalledTimes(calls)
    }
  })

  it('keeps creation blocked when the budgets cannot be read', async () => {
    mockCreate.checkBudgets.mockRejectedValue(new ApiError('network'))
    const view = await render(<BudgetCreateRoute />, { wrapper })
    await act(async () => { fireEvent.press(view.getByRole('button', { name: 'Submit create' })) })
    await waitFor(() => expect(view.getByText('create:unknown:failed')).toBeOnTheScreen())
    await act(async () => { fireEvent.press(view.getByRole('button', { name: 'Submit create' })) })
    expect(mockCreate.mutateAsync).toHaveBeenCalledTimes(1)
  })
})

describe('cancelled category-add reconciliation', () => {
  const month = (categoryKeys: readonly number[]) => ({
    budget: { ...budgetFixture, categories: categoryKeys.map((categoryKey) => ({ ...budgetFixture.categories[1], category_key: categoryKey })) },
    hasPreviousMonth: true,
    hasNextMonth: true,
  })

  beforeEach(() => {
    jest.clearAllMocks()
    mockAddCategory.isPending = false
    mockParams = { budgetId: '7' }
    mockAddCategory.mutateAsync.mockRejectedValue(new ApiError('cancelled'))
    mockUseBudgets.mockReturnValue({ data: { budgets: [budgetFixture] }, isLoading: false, isError: false, isAccessTransition: false, refetch: jest.fn() })
  })

  it.each([[new ApiError('network'), 'ready'], [new ApiError('http', 502), 'ready'], [new ApiError('http', 403), 'error']])('after a refresh that failed with %s the form is %s', async (error, state) => {
    mockUseBudgets.mockReturnValue({ data: { budgets: [budgetFixture] }, isLoading: false, isError: true, error, isAccessTransition: false, refetch: jest.fn() })
    mockUseBudgetMonth.mockReturnValue({ data: month([11]), isLoading: false, isError: true, error, isNotFound: false, isAccessTransition: false })
    const view = await render(<BudgetAddCategoryRoute />)
    expect(view.getByText(`state:${state}`)).toBeOnTheScreen()
  })

  it('offers recovery when reading the budget list fails, even before a month is known', async () => {
    mockUseBudgets.mockReturnValue({ data: undefined, isLoading: false, isError: true, isAccessTransition: false, refetch: jest.fn() })
    mockUseBudgetMonth.mockReturnValue({ data: undefined, isLoading: false, isError: false, isNotFound: false, isAccessTransition: false })
    const view = await render(<BudgetAddCategoryRoute />)
    expect(view.getByText('state:error')).toBeOnTheScreen()
  })

  it.each(['Close category', 'Submit category'])('returns to the month the editor was opened from after %s', async (action) => {
    mockParams = { budgetId: '7', year: '2027', month: '4' }
    mockUseBudgetMonth.mockReturnValue({ data: month([11]), isLoading: false, refetch: jest.fn().mockResolvedValue({ data: month([11, 12]) }) })
    mockAddCategory.mutateAsync.mockResolvedValue(undefined)
    const view = await render(<BudgetAddCategoryRoute />)
    await fireEvent.press(view.getByRole('button', { name: action }))
    expect(mockReplace).toHaveBeenLastCalledWith({
      pathname: '/budgets/[budgetId]/[year]/[month]',
      params: { budgetId: '7', year: '2027', month: '4' },
    })
  })

  it('asks before it closes a changed category, and not once it is added, even while the month is read again', async () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined)
    mockParams = { budgetId: '7', year: '2027', month: '4' }
    let answer: (value: object) => void = () => undefined
    mockUseBudgetMonth.mockReturnValue({ data: month([11]), isLoading: false, refetch: () => new Promise((resolve) => { answer = resolve }) })
    const changed = await render(<BudgetAddCategoryRoute />)
    await fireEvent.press(changed.getByRole('button', { name: 'Change category' }))
    expect(mockUsePreventRemove.mock.lastCall?.[0]).toBe(true)
    await fireEvent.press(changed.getByRole('button', { name: 'Close category' }))
    expect(alert).toHaveBeenCalledTimes(1)
    expect(mockReplace).not.toHaveBeenCalled()
    await act(async () => alert.mock.lastCall?.[2]?.[1]?.onPress?.())
    expect(mockReplace).toHaveBeenCalledTimes(1)
    await changed.unmount()
    alert.mockClear()

    mockAddCategory.mutateAsync.mockResolvedValue(undefined)
    const saved = await render(<BudgetAddCategoryRoute />)
    await fireEvent.press(saved.getByRole('button', { name: 'Change category' }))
    await fireEvent.press(saved.getByRole('button', { name: 'Submit category' }))
    expect(mockUsePreventRemove.mock.lastCall?.[0]).toBe(false)
    await act(async () => answer({ data: month([11, 12]) }))
    await waitFor(() => expect(mockReplace).toHaveBeenCalledTimes(2))
    expect(alert).not.toHaveBeenCalled()
    alert.mockRestore()
  })

  it.each([
    ['committed', [12], 'committed'],
    ['absent', [11], 'absent'],
  ] as const)('refreshes the current month and resolves presence as %s', async (_label, categoryKeys, expected) => {
    const refetch = jest.fn().mockResolvedValue({ isError: false, data: month(categoryKeys) })
    mockUseBudgetMonth.mockReturnValue({ data: month([11]), isLoading: false, isError: false, isNotFound: false, isAccessTransition: false, refetch })
    const view = await render(<BudgetAddCategoryRoute />)
    await act(async () => { fireEvent.press(view.getByRole('button', { name: 'Submit category' })) })
    await waitFor(() => expect(view.getByText(`category:unknown:${expected}`)).toBeOnTheScreen())
    expect(refetch).toHaveBeenCalledTimes(1)
    await act(async () => { fireEvent.press(view.getByRole('button', { name: 'Submit category' })) })
    expect(mockAddCategory.mutateAsync).toHaveBeenCalledTimes(1)
  })

  it('keeps the category open for another try when it never left the phone', async () => {
    mockAddCategory.mutateAsync.mockRejectedValue(new ApiError('network', undefined, { writeDispatchState: 'pre-dispatch' }))
    const view = await render(<BudgetAddCategoryRoute />, { wrapper })
    for (const calls of [1, 2]) {
      await fireEvent.press(view.getByRole('button', { name: 'Submit category' }))
      await waitFor(() => expect(view.getByText('category:general:open')).toBeOnTheScreen())
      expect(mockAddCategory.mutateAsync).toHaveBeenCalledTimes(calls)
    }
  })

  it('retains the payload and clears the gate only after an explicit new attempt for confirmed absence', async () => {
    const refetch = jest.fn().mockResolvedValue({ isError: false, data: month([11]) })
    mockUseBudgetMonth.mockReturnValue({ data: month([11]), isLoading: false, isError: false, isNotFound: false, isAccessTransition: false, refetch })
    const view = await render(<BudgetAddCategoryRoute />)
    await act(async () => { fireEvent.press(view.getByRole('button', { name: 'Submit category' })) })
    await waitFor(() => expect(view.getByText('category:unknown:absent')).toBeOnTheScreen())
    await act(async () => { fireEvent.press(view.getByRole('button', { name: 'New category attempt' })) })
    await waitFor(() => expect(view.getByText('category:none:open')).toBeOnTheScreen())
    await act(async () => { fireEvent.press(view.getByRole('button', { name: 'Submit category' })) })
    await waitFor(() => expect(mockAddCategory.mutateAsync).toHaveBeenCalledTimes(2))
    expect(mockAddCategory.mutateAsync).toHaveBeenNthCalledWith(2, { budgetId: 7, value: mockCategoryPayload })
  })

  it.each([
    ['duplicate-unknown', [11], 'duplicate-unknown'],
    ['committed', [12], 'committed'],
  ] as const)('keeps a duplicate response locked when reconciliation is %s', async (_label, categoryKeys, expected) => {
    mockAddCategory.mutateAsync.mockRejectedValue(new ApiError('http', 400))
    const refetch = jest.fn().mockResolvedValue({ isError: false, data: month(categoryKeys) })
    mockUseBudgetMonth.mockReturnValue({ data: month([11]), isLoading: false, isError: false, isNotFound: false, isAccessTransition: false, refetch })
    const view = await render(<BudgetAddCategoryRoute />)
    await act(async () => { fireEvent.press(view.getByRole('button', { name: 'Submit category' })) })
    await waitFor(() => expect(view.getByText(`category:duplicate:${expected}`)).toBeOnTheScreen())
    await act(async () => { fireEvent.press(view.getByRole('button', { name: 'New category attempt' })) })
    expect(view.getByText(`category:duplicate:${expected}`)).toBeOnTheScreen()
    await act(async () => { fireEvent.press(view.getByRole('button', { name: 'Submit category' })) })
    expect(mockAddCategory.mutateAsync).toHaveBeenCalledTimes(1)
    expect(mockAddCategory.mutateAsync).toHaveBeenCalledWith({ budgetId: 7, value: mockCategoryPayload })
  })

  it('keeps a failed current-month refresh unknown and refuses gate clearing or resubmit', async () => {
    const refetch = jest.fn().mockResolvedValue({ isError: true, data: undefined })
    mockUseBudgetMonth.mockReturnValue({ data: month([11]), isLoading: false, isError: false, isNotFound: false, isAccessTransition: false, refetch })
    const view = await render(<BudgetAddCategoryRoute />)
    await act(async () => { fireEvent.press(view.getByRole('button', { name: 'Submit category' })) })
    await waitFor(() => expect(view.getByText('category:unknown:refresh-failed')).toBeOnTheScreen())
    await act(async () => { fireEvent.press(view.getByRole('button', { name: 'New category attempt' })) })
    expect(view.getByText('category:unknown:refresh-failed')).toBeOnTheScreen()
    await act(async () => { fireEvent.press(view.getByRole('button', { name: 'Submit category' })) })
    expect(mockAddCategory.mutateAsync).toHaveBeenCalledTimes(1)
  })
})
