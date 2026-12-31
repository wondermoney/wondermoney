import { fireEvent, render } from '@testing-library/react-native'
import { I18nextProvider } from 'react-i18next'
import { Alert } from 'react-native'

import { ApiError } from '@/lib/api/errors'
import { initMobileI18n } from '@/lib/i18n'

import { BudgetMonthRoute } from './budget-month-route'
import { budgetFixture, parentRow, rolloverChildRow } from './test-fixtures'

const mockState = { hidden: false, role: 'member' }
const mockMonth = jest.fn()
const mockMutate = jest.fn()
jest.mock('expo-router', () => ({
  useIsFocused: () => true,
  useLocalSearchParams: () => ({ budgetId: '7', year: '2026', month: '7' }),
  usePreventRemove: jest.fn(),
  useRouter: () => ({ push: jest.fn(), replace: jest.fn() }),
}))
jest.mock('expo-secure-store', () => ({ getItemAsync: async () => null, setItemAsync: async () => undefined }))
jest.mock('@/lib/telemetry/analytics', () => ({ captureAnalyticsEvent: jest.fn() }))
jest.mock('@/components/providers/server-switch-provider', () => ({ useServerSwitch: () => ({ apiBaseUrl: 'https://local.example.invalid' }) }))
jest.mock('@/lib/privacy/privacy-mode', () => ({ usePrivacyMode: () => ({ hidden: mockState.hidden }) }))
jest.mock('@/features/navigation/demo-banner', () => ({ useProfileDemoFlag: () => false }))
jest.mock('@/features/accounts/use-accounts', () => ({ useAccounts: () => ({ data: { accounts: [], currencyCode: 'EUR' }, isPending: false }) }))
jest.mock('@/features/goals/use-goals', () => ({ useGoals: () => ({ data: undefined, refetch: jest.fn() }) }))
jest.mock('@/features/household/use-household', () => ({ useHousehold: () => ({
  isSuccess: true,
  data: { viewerAppuserKey: 3, members: [{ appuserKey: 1, role: 'owner' }, { appuserKey: 3, role: mockState.role }] },
}) }))
jest.mock('@/features/household/use-household-members', () => ({
  useHouseholdMembers: () => ({ ...jest.requireActual('@/features/household/member-attribution').NO_HOUSEHOLD_MEMBERS, roleConfirmed: true, readOnly: mockState.role === 'viewer' }),
}))
jest.mock('./first-budget-push-offer', () => ({ FirstBudgetPushOffer: () => null }))
jest.mock('./use-budget-month', () => ({ useBudgetMonth: () => mockMonth() }))
jest.mock('./use-budget-year', () => ({ useBudgetYear: () => ({ data: undefined, refetch: jest.fn() }) }))
jest.mock('./use-budget-suggestions', () => ({ useBudgetSuggestions: () => ({ data: undefined }) }))
jest.mock('./use-budget-category-mutation', () => ({
  ...jest.requireActual('./use-budget-category-mutation'),
  useBudgetCategoryMutation: () => ({ isPending: false, mutateAsync: mockMutate }),
}))
jest.mock('./use-budget-category-delete-mutation', () => ({
  ...jest.requireActual('./use-budget-category-delete-mutation'),
  useBudgetCategoryDeleteMutation: () => ({ isPending: false, mutateAsync: jest.fn() }),
}))

beforeEach(() => {
  jest.useFakeTimers({ now: new Date('2026-07-10T12:00Z') })
  Object.assign(mockState, { hidden: false, role: 'member' })
  mockMutate.mockReset()
})
afterEach(() => {
  jest.useRealTimers()
  jest.restoreAllMocks()
})

/** Rent is 20 over its plan and Lunch has 35 left. */
const month = (query: object = {}) => ({
  data: {
    budget: {
      ...budgetFixture,
      categories: [parentRow, rolloverChildRow(0), rolloverChildRow(0, { category_key: 12, child_category_name: 'Lunch', category_amount: 65 })],
    },
    completeness: { currencyCode: 'EUR', isComplete: true, unconvertedTransactions: 0 },
    hasNextMonth: true, hasPreviousMonth: true, rolloverComplete: true,
  },
  refetch: jest.fn(),
  ...query,
})

async function setup() {
  const i18n = await initMobileI18n('en')
  const page = () => <I18nextProvider i18n={i18n}><BudgetMonthRoute /></I18nextProvider>
  mockMonth.mockReturnValue(month())
  const view = await render(page())
  return {
    i18n, view,
    refresh: async (query: object = {}) => {
      mockMonth.mockReturnValue(month(query))
      await view.rerender(page())
    },
  }
}

/** Opens a row's "…" menu, presses the entry called `press` and returns what the menu offered. */
async function menu(view: Awaited<ReturnType<typeof setup>>['view'], press?: string) {
  let offered: (string | undefined)[] = []
  jest.spyOn(Alert, 'alert').mockImplementationOnce((_title, _message, buttons) => {
    offered = buttons?.map(button => button.text) ?? []
    buttons?.find(button => button.text === press)?.onPress?.()
  })
  await fireEvent.press(view.getByRole('button', { name: 'Actions for Rent' }))
  return offered
}

it('keeps an open category editor and its amount when a background refresh fails', async () => {
  const { i18n, view, refresh } = await setup()
  await menu(view, 'Edit Rent budget')
  const amount = () => view.getByLabelText(i18n.t('budgetCategory.amount'))
  await fireEvent.changeText(amount(), '137')
  await refresh({ isRefreshFailure: true })
  expect(view.getByText(i18n.t('budgetMonth.stale'))).toBeOnTheScreen()
  expect(amount().props.value).toBe('137')
  expect(await menu(view)).not.toContain(i18n.t('budgetMove.title'))
  await refresh()
  expect(amount().props.value).toBe('137')
})

it('keeps the failure and the typed amount of a move when the server is down', async () => {
  const { i18n, view, refresh } = await setup()
  await menu(view, i18n.t('budgetMove.title'))
  const amount = () => view.getByLabelText(i18n.t('budgetMove.amount'))
  expect(amount().props.value).toBe('20')
  await fireEvent.changeText(amount(), '15')
  mockMutate.mockRejectedValueOnce(new ApiError('network'))
  await fireEvent.press(view.getByRole('button', { name: i18n.t('budgetMove.submit') }))
  await refresh({ isRefreshFailure: true })
  expect(view.getByText(i18n.t('budgetMove.failed'))).toBeOnTheScreen()
  expect(amount().props.value).toBe('15')
})

it('offers the move in the category menu, except to viewers and with hidden amounts', async () => {
  const { i18n, view, refresh } = await setup()
  const title = i18n.t('budgetMove.title')
  expect(await menu(view)).toContain(title)
  expect(await view.findByRole('button', { name: title })).toBeOnTheScreen()
  mockState.hidden = true
  await refresh()
  expect(await menu(view)).not.toContain(title)
  expect(view.queryByRole('button', { name: title })).toBeNull()
  Object.assign(mockState, { hidden: false, role: 'viewer' })
  await refresh()
  expect(view.queryByRole('button', { name: 'Actions for Rent' })).toBeNull()
  expect(view.queryByRole('button', { name: title })).toBeNull()
})
