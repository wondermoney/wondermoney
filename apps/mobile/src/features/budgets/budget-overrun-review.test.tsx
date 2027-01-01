import { fireEvent, render, waitFor } from '@testing-library/react-native'
import { I18nextProvider } from 'react-i18next'
import { Alert } from 'react-native'

import { transactionFilterParams } from '@/features/transactions/transactions-contract'
import { initialFilters } from '@/features/transactions/transactions-link'
import { ApiError } from '@/lib/api/errors'
import { initMobileI18n } from '@/lib/i18n'
import { expectAskedBeforeClosing } from '@/test/discard-question'

import { BudgetMoveProvider } from './budget-move'
import { BudgetOverrunReview } from './budget-overrun-review'
import { mapBudget } from './budgets-view-model'
import { budgetFixture, fixtureT, parentRow, rolloverChildRow } from './test-fixtures'

const mockStorage = new Map<string, string>()
const mockTrack = jest.fn()
jest.mock('@/lib/telemetry/analytics', () => ({ captureAnalyticsEvent: (...args: unknown[]) => mockTrack(...args) }))
const actions = () => mockTrack.mock.calls.map(([, p]) => p.action)
const mockPush = jest.fn()
const mockState = { role: 'member', hidden: false, demo: false, server: 'https://local.example.invalid' }
jest.mock('expo-router', () => ({ useIsFocused: () => true, useRouter: () => ({ push: mockPush }) }))
jest.mock('expo-secure-store', () => ({
  getItemAsync: async (key: string) => mockStorage.get(key),
  setItemAsync: async (key: string, value: string) => { mockStorage.set(key, value) },
}))
jest.mock('@/components/providers/server-switch-provider', () => ({ useServerSwitch: () => ({ apiBaseUrl: mockState.server }) }))
jest.mock('@/lib/privacy/privacy-mode', () => ({ usePrivacyMode: () => ({ hidden: mockState.hidden }) }))
jest.mock('@/features/navigation/demo-banner', () => ({ useProfileDemoFlag: () => mockState.demo }))
jest.mock('@/features/household/use-household', () => ({ useHousehold: () => ({
  data: { viewerAppuserKey: 3, members: [{ appuserKey: 1, role: 'owner' }, { appuserKey: 3, role: mockState.role }] },
}) }))

beforeEach(() => {
  jest.useFakeTimers({ now: new Date('2026-06-26T12:00Z') })
  mockStorage.clear()
  mockPush.mockClear()
  mockTrack.mockClear()
  Object.assign(mockState, { role: 'member', hidden: false, demo: false, server: 'https://local.example.invalid' })
})
afterEach(() => {
  jest.useRealTimers()
  jest.restoreAllMocks()
})

async function setup(locale = 'en', goals = 0) {
  const i18n = await initMobileI18n(locale)
  const save = jest.fn().mockResolvedValue(undefined)
  const child = { ...rolloverChildRow(10), category_rollover_incomplete: false, category_budgeted_amount: 1200, category_recurrency: 'ANNUALLY' as const }
  const dto = {
    ...budgetFixture, accounts: [4, 5].map(accountKey => ({ accountKey, accountName: null })),
    periodStartDay: 25, period: { firstDay: '2026-06-25', lastDay: '2026-07-24' },
    categories: [parentRow, child], incomes: [{ ...budgetFixture.incomes[0], amount: 105 }],
    goalContributions: { amount: goals, unconvertedCurrencies: [], unconvertedGoals: 0 },
  }
  const offer = () => (
    <I18nextProvider i18n={i18n}>
      <BudgetOverrunReview budget={mapBudget(dto, fixtureT)} pending={false} onSave={save} />
    </I18nextProvider>
  )
  const view = await render(offer())
  const open = async () => fireEvent.press(await view.findByRole('button', { name: i18n.t('budgetReview.review') }))
  return { view, open, child, save, i18n, refresh: () => view.rerender(offer()) }
}

it('keeps annual amounts per occurrence, previews the remaining and gap, then clears on confirmed resolution', async () => {
  const { view, open, child, refresh, save, i18n } = await setup()
  expect(await view.findByText(/10.00 over/)).toBeOnTheScreen()
  await open()
  const input = () => view.getByLabelText(i18n.t('budgetCategory.amount'))
  await fireEvent.changeText(input(), '1440')
  expect(view.getByText('€10.00')).toBeOnTheScreen()
  expect(view.getByText('€15.00')).toBeOnTheScreen()
  expect(view.getAllByText('€120.00')).toHaveLength(2)
  expect(view.getByTestId('budget-review-total')).toHaveTextContent('Total planned€120.00')
  await expectAskedBeforeClosing(() => fireEvent.press(view.getByRole('button', { name: i18n.t('common.cancel') })), () => view.queryByLabelText(i18n.t('budgetCategory.amount')) !== null)
  expect(save).not.toHaveBeenCalled()
  expect(actions()).not.toContain('completed')
  await open()
  expect(input().props.value).toBe('1200')
  await fireEvent.changeText(input(), '1440')
  await fireEvent.press(view.getByRole('button', { name: i18n.t('budgetCategory.save') }))
  await waitFor(() => expect(save).toHaveBeenCalledWith(11, { amount: 1440, applyToFollowingMonths: false }))
  expect(mockTrack.mock.calls).toEqual([
    ['in_app_nudge_interacted', { nudge: 'budget_overrun', action: 'shown' }],
    ...Array(2).fill(['in_app_nudge_interacted', { nudge: 'budget_overrun', action: 'clicked', choice: 'plan' }]),
    ['in_app_nudge_interacted', { nudge: 'budget_overrun', action: 'completed' }],
  ])
  child.category_budgeted_amount = 1440
  await refresh()
  expect(view.toJSON()).toBeNull()
})

it('previews the gap to the income with what the month counts for goals', async () => {
  const { view, open, i18n } = await setup('en', 40)
  await open()
  await fireEvent.changeText(view.getByLabelText(i18n.t('budgetCategory.amount')), '1440')
  // 105 of income less 120 planned less 40 for goals.
  expect(view.getByText('€55.00')).toBeOnTheScreen()
})

it.each(['en', 'pt-PT', 'es', 'fr', 'it', 'de'])('discards the amount and future-month scope after cancelling in %s', async locale => {
  const { view, open, save, i18n } = await setup(locale)
  const alert = jest.spyOn(Alert, 'alert').mockImplementation((_title, _message, buttons) => {
    buttons?.find(button => button.style === 'cancel')?.onPress?.()
  })
  const input = () => view.getByLabelText(i18n.t('budgetCategory.amount'))
  await open()
  const draft = new Intl.NumberFormat(locale, { useGrouping: false }).format(1440.6)
  await fireEvent.changeText(input(), draft)
  await fireEvent.press(view.getByRole('radio', { name: i18n.t('budgetCategory.scopeForward') }))
  await fireEvent.press(view.getByRole('button', { name: i18n.t('budgetCategory.save') }))
  expect(alert).toHaveBeenCalledTimes(1)
  expect(input().props.value).toBe(draft)
  await expectAskedBeforeClosing(() => fireEvent.press(view.getByRole('button', { name: i18n.t('common.cancel') })), () => view.queryByLabelText(i18n.t('budgetCategory.amount')) !== null, i18n.t('newForm.discardMessage'))
  await open()
  expect(input().props.value).toBe('1200')
  expect(view.getByRole('radio', { name: i18n.t('budgetCategory.scopeMonth') })).toBeChecked()
  expect(save).not.toHaveBeenCalled()
  expect(actions()).not.toContain('completed')
})

it('removes an edit when access changes and opens the viewer ledger on the right accounts, category and budget days', async () => {
  const { view, open, refresh, i18n, save } = await setup()
  await open()
  mockState.role = 'viewer'
  await refresh()
  expect(view.queryByLabelText(i18n.t('budgetCategory.amount'))).toBeNull()
  expect(view.queryByRole('button', { name: i18n.t('budgetReview.review') })).toBeNull()
  await fireEvent.press(await view.findByRole('button', { name: i18n.t('budgetReview.spending') }))
  expect(mockTrack).toHaveBeenLastCalledWith('in_app_nudge_interacted', { nudge: 'budget_overrun', action: 'clicked', choice: 'transactions' })
  const destination = mockPush.mock.calls[0][0]
  expect(destination.pathname).toBe('/accounts/transactions')
  expect(transactionFilterParams(initialFilters(destination.params, false))).toEqual({
    accountKeys: '4,5', categoryKeys: '11', excludeNonSpending: 'true', excludeTransfers: 'true', timezone: 'UTC',
    fromDate: String(Date.parse('2026-06-25T00:00:00Z')), toDate: String(Date.parse('2026-07-24T23:59:59.999Z')),
  })
  expect(save).not.toHaveBeenCalled()
  expect(actions()).not.toContain('completed')
})

it('does not save from a forward confirmation after the month changes', async () => {
  const { view, open, save, i18n } = await setup()
  jest.spyOn(Alert, 'alert').mockImplementation((_title, _message, buttons) => {
    jest.setSystemTime(new Date('2026-07-25T00:00Z'))
    buttons?.[1]?.onPress?.()
  })
  await open()
  await fireEvent.press(view.getByRole('radio', { name: i18n.t('budgetCategory.scopeForward') }))
  await fireEvent.press(view.getByRole('button', { name: i18n.t('budgetCategory.save') }))
  expect(save).not.toHaveBeenCalled()
  expect(actions()).not.toContain('completed')
})

it('keeps only an expiry per server and hides the review when amounts are hidden, demo or incomplete', async () => {
  const { view, refresh, i18n, child } = await setup()
  const dismiss = { name: i18n.t('budgetReview.dismiss') }
  await fireEvent.press(await view.findByRole('button', dismiss))
  expect(view.toJSON()).toBeNull()
  expect(actions()).toEqual(['shown', 'dismissed'])
  expect([...mockStorage.values()]).toEqual([expect.stringMatching(/^\d+$/)])
  mockState.server = 'https://other.example.invalid'
  await refresh()
  expect(await view.findByRole('button', dismiss)).toBeOnTheScreen()
  child.category_rollover_incomplete = true
  await refresh()
  expect(view.toJSON()).toBeNull()
  child.category_rollover_incomplete = false
  mockState.hidden = true
  await refresh()
  expect(view.toJSON()).toBeNull()
  mockState.hidden = false
  mockState.demo = true
  await refresh()
  expect(view.toJSON()).toBeNull()
  mockState.demo = false
  mockState.server = 'https://local.example.invalid'
  await refresh()
  expect(view.toJSON()).toBeNull()
})

it('does not count an unchanged write, a rejection or a stale draft when the plan changes', async () => {
  const { open, save, view, refresh, child, i18n } = await setup()
  const submit = () => fireEvent.press(view.getByRole('button', { name: i18n.t('budgetCategory.save') }))
  await open()
  await submit()
  await open()
  await fireEvent.changeText(view.getByLabelText(i18n.t('budgetCategory.amount')), '1440')
  save.mockRejectedValueOnce(new Error('failed'))
  await submit()
  await waitFor(() => expect(save).toHaveBeenCalledTimes(1))
  child.category_budgeted_amount = 1210
  await refresh()
  await submit()
  await waitFor(() => expect(save).toHaveBeenCalledTimes(2))
  expect(actions()).toEqual(['shown', 'clicked', 'clicked'])
})

it('shows both monthly results, checks the limit and refreshes the draft after a conflict', async () => {
  const i18n = await initMobileI18n('en')
  const move = jest.fn().mockRejectedValueOnce(new ApiError('http', 409)).mockResolvedValue(undefined)
  const renderMonth = (spent: number, sourceId = 12) => {
    const budget = mapBudget({
      ...budgetFixture, periodStartDay: 25, period: { firstDay: '2026-06-25', lastDay: '2026-07-24' },
      categories: [parentRow, rolloverChildRow(0), rolloverChildRow(0, { category_key: sourceId, child_category_name: 'Lunch', category_amount: spent })],
    }, fixtureT)
    return (
      <I18nextProvider i18n={i18n}>
        <BudgetMoveProvider budget={budget} offered pending={false} onMove={move} onReadAgain={jest.fn()}>
          <BudgetOverrunReview budget={budget} pending={false} onSave={jest.fn()} />
        </BudgetMoveProvider>
      </I18nextProvider>
    )
  }
  const view = await render(renderMonth(65))
  await fireEvent.press(await view.findByRole('button', { name: 'Move from another category' }))
  const amount = () => view.getByLabelText('Amount to move')
  expect(amount().props.value).toBe('20')
  expect(view.getByText('€80.00')).toBeOnTheScreen()
  expect(view.getByText('€15.00')).toBeOnTheScreen()
  await fireEvent.changeText(amount(), '36')
  const submit = () => view.getByRole('button', { name: 'Move money' })
  expect(submit()).toBeDisabled()
  await fireEvent.changeText(amount(), '15')
  await fireEvent.press(submit())
  expect(move).toHaveBeenCalledWith({
    amount: 15, currencyCode: 'EUR', periodStartDay: 25,
    source: { adjustment: 0, categoryKey: 12, planned: 100, rolledOver: 0, spent: 65 },
    target: { adjustment: 0, categoryKey: 11, planned: 100, rolledOver: 0, spent: 120 },
  })
  await view.rerender(renderMonth(90))
  expect(amount().props.value).toBe('10')
  await fireEvent.press(submit())
  expect(move).toHaveBeenCalledTimes(2)
  expect(view.queryByLabelText('Amount to move')).toBeNull()
  // A refresh replaced the selected source. The form stays, and the draft never goes to the replacement.
  await fireEvent.press(await view.findByRole('button', { name: 'Move from another category' }))
  await fireEvent.changeText(amount(), '4')
  await view.rerender(renderMonth(65, 13))
  expect(view.queryByLabelText('Amount to move')).toBeNull()
  expect(view.getByRole('alert')).toHaveTextContent(i18n.t('budgetMove.stale'))
  expect(view.getByText('Choose a category')).toBeOnTheScreen()
  expect(submit()).toBeDisabled()
  expect(move).toHaveBeenCalledTimes(2)
  // Nothing can cover it any more.
  await view.rerender(renderMonth(100, 13))
  expect(view.getByRole('alert')).toHaveTextContent(i18n.t('budgetMove.gone'))
  expect(view.queryByText('Choose a category')).toBeNull()
  // Hidden amounts close the form for good.
  mockState.hidden = true
  await view.rerender(renderMonth(65, 13))
  mockState.hidden = false
  await view.rerender(renderMonth(65, 13))
  expect(view.queryByRole('alert')).toBeNull()
})
