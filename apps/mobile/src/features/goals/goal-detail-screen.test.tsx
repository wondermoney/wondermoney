import { act, fireEvent, render, waitFor } from '@testing-library/react-native'
import { I18nextProvider } from 'react-i18next'
import { Alert, StyleSheet } from 'react-native'

import { initMobileI18n } from '@/lib/i18n'

import { GoalDetailScreen, type GoalDetailData, type GoalDetailScreenProps, type GoalDetailViewState } from './goal-detail-screen'
import { mapGoalActivities, mapGoalDetail } from './goal-detail-view-model'
import { goalFixture } from './test-fixtures'

const { summary, ...goal } = goalFixture
const data: GoalDetailData = {
  goal: mapGoalDetail({
    goal,
    summary: { ...summary, availableAmount: 1250, remainingToTarget: 0, progressPercentage: 100, status: 'funded' },
  }),
  activities: mapGoalActivities([{
    goalActivityKey: 1,
    type: 'assigned',
    amount: 25,
    occurredAt: '2026-07-19T10:00:00.000Z',
    note: 'Monthly plan',
    currencyCode: 'EUR',
  }], 'EUR'),
  totalActivities: 26,
}

async function renderScreen(state: GoalDetailViewState, locale = 'en', mutationPending = false, goalWriteUnknown = false, options: Partial<GoalDetailScreenProps> = {}) {
  const i18n = await initMobileI18n(locale)
  const handlers = { back: jest.fn(), refresh: jest.fn(), loadMore: jest.fn(), logout: jest.fn(), save: jest.fn(), link: jest.fn(), unlink: jest.fn(), assign: jest.fn(), moveOut: jest.fn(), archive: jest.fn().mockResolvedValue(undefined), pendingCheck: jest.fn(() => false) }
  const element = (nextState: GoalDetailViewState, nextOptions: Partial<GoalDetailScreenProps> = {}) => <I18nextProvider i18n={i18n}><GoalDetailScreen state={nextState} onBack={handlers.back} onRefresh={handlers.refresh} onLoadMore={handlers.loadMore} onLogout={handlers.logout} accountContext={{ status: 'loaded', accounts: [{ accountId: 42, name: 'Current account' }, { accountId: 55, name: 'Savings account' }] }} mutationPending={mutationPending} goalWriteUnknown={goalWriteUnknown} isGoalWriteBlocked={handlers.pendingCheck} onSaveMetadata={handlers.save} onLinkAccount={handlers.link} onUnlinkAccount={handlers.unlink} onAssign={handlers.assign} onMoveOut={handlers.moveOut} onArchive={handlers.archive} {...options} {...nextOptions} /></I18nextProvider>
  const view = await render(element(state))
  return { view, handlers, rerender: (nextState: GoalDetailViewState, nextOptions?: Partial<GoalDetailScreenProps>) => view.rerender(element(nextState, nextOptions)) }
}

async function openSheet(view: Awaited<ReturnType<typeof render>>, name: RegExp | string) {
  await fireEvent.press(view.getByRole('button', { name }))
}

async function openEdit(view: Awaited<ReturnType<typeof render>>) {
  await openSheet(view, 'Manage goal')
  await fireEvent.press(view.getByRole('button', { name: 'Edit goal' }))
}

describe('GoalDetailScreen', () => {
  it('keeps the goal deadline on its saved calendar day in a western time zone', async () => {
    const DateTimeFormat = Intl.DateTimeFormat
    const formatter = jest.spyOn(Intl, 'DateTimeFormat').mockImplementation((locales, options) =>
      new DateTimeFormat(locales, { ...options, timeZone: options?.timeZone ?? 'America/Los_Angeles' }),
    )
    try {
      const { view } = await renderScreen({ status: 'loaded', data, activityStatus: 'loaded', hasMore: false })
      expect(view.getByLabelText('Target date, Jul 18, 2027')).toBeOnTheScreen()
    } finally {
      formatter.mockRestore()
    }
  })

  it('leads with the name, status, actions and Available, then target, progress and the monthly contribution', async () => {
    const { view } = await renderScreen({ status: 'loaded', data, activityStatus: 'loaded', hasMore: true })
    expect(view.getByRole('header', { name: 'Emergency reserve' })).toBeOnTheScreen()
    // The ordinary state is not named.
    expect(view.queryByText('Active')).toBeNull()
    expect(view.getByRole('button', { name: 'Assign money' })).toBeOnTheScreen()
    expect(view.getByRole('button', { name: 'Move money out' })).toBeOnTheScreen()
    expect(view.getByRole('button', { name: 'Manage goal' })).toBeOnTheScreen()
    expect(view.getByText('€1,250.00')).toBeOnTheScreen()
    expect(view.getByLabelText('Target amount, €1,000.00')).toBeOnTheScreen()
    expect(view.getByText('Progress: 100%')).toBeOnTheScreen()
    expect(view.getByLabelText('Target date, Jul 18, 2027')).toBeOnTheScreen()
    expect(StyleSheet.flatten(view.getByTestId('goal-detail-progress-fill').props.style).width).toBe('100%')
    expect(view.getByRole('header', { name: 'Monthly contribution' })).toBeOnTheScreen()
    expect(view.getByLabelText('Assigned this month, €100.00')).toBeOnTheScreen()
    expect(view.getByLabelText('Needed this month, €150.00')).toBeOnTheScreen()
    expect(view.getByLabelText('Short by, €25.00')).toBeOnTheScreen()
    expect(view.getByLabelText('Remaining, €0.00')).toBeOnTheScreen()
    expect(view.getByLabelText('Spent, €200.00')).toBeOnTheScreen()
    expect(view.getAllByText('Current account').length).toBeGreaterThan(0)
    expect(view.getByRole('header', { name: 'Linked account' })).toBeOnTheScreen()
    expect(view.getByText('Showing 1 of 26')).toBeOnTheScreen()
    expect(view.getByRole('button', { name: 'Link account context' })).toBeOnTheScreen()
  })

  it('shows a debt goal\'s payoff plan in place of the monthly contribution', async () => {
    const debtGoal = mapGoalDetail({
      goal: { ...goal, type: 'debt_paydown', annualInterestRateBps: 1999 },
      summary: { ...summary, debtProjection: { currentBalance: 900, monthlyPayment: 120, months: 8, payoffDate: '2027-03-01T00:00:00.000Z', paysOff: true, progressPercentage: 10, totalInterest: 55 } },
    })
    const { view } = await renderScreen({ status: 'loaded', data: { ...data, goal: debtGoal }, activityStatus: 'loaded', hasMore: false })
    expect(view.getByRole('header', { name: 'Payoff plan' })).toBeOnTheScreen()
    expect(view.getByText('19.99% interest rate')).toBeOnTheScreen()
    expect(view.getByLabelText('Payoff date, Mar 1, 2027')).toBeOnTheScreen()
    expect(view.getByLabelText('Time to payoff, 8 months')).toBeOnTheScreen()
    expect(view.getByLabelText('Total interest, €55.00')).toBeOnTheScreen()
    expect(view.getByLabelText('Monthly payment, €120.00')).toBeOnTheScreen()
    expect(view.queryByRole('header', { name: 'Monthly contribution' })).not.toBeOnTheScreen()
  })

  it('leaves total interest unavailable when the debt cannot be paid off at its current payment', async () => {
    const debtGoal = mapGoalDetail({
      goal: { ...goal, type: 'debt_paydown', annualInterestRateBps: 2400 },
      summary: { ...summary, debtProjection: { currentBalance: 900, monthlyPayment: 8, months: null, payoffDate: null, paysOff: false, progressPercentage: 10, totalInterest: 0 } },
    })
    const { view } = await renderScreen({ status: 'loaded', data: { ...data, goal: debtGoal }, activityStatus: 'loaded', hasMore: false })
    expect(view.getByLabelText('Total interest, —')).toBeOnTheScreen()
  })

  it('localizes activity type, date, amount, and loads another offset page explicitly', async () => {
    const { view, handlers } = await renderScreen({ status: 'loaded', data, activityStatus: 'loaded', hasMore: true }, 'pt-PT')
    expect(view.getByText('Dinheiro atribuído')).toBeOnTheScreen()
    expect(view.getByText('+25,00 €')).toBeOnTheScreen()
    expect(view.getByText('Monthly plan')).toBeOnTheScreen()
    const loadMore = view.getByRole('button', { name: 'Carregar mais' })
    expect(StyleSheet.flatten(loadMore.props.style).minHeight).toBeGreaterThanOrEqual(44)
    await fireEvent.press(loadMore)
    expect(handlers.loadMore).toHaveBeenCalledTimes(1)
  })

  it('retries activity independently of the goal summary', async () => {
    const onRetryActivity = jest.fn()
    const { view, handlers } = await renderScreen(
      { status: 'loaded', data, activityStatus: 'error', hasMore: false },
      'en', false, false, { onRetryActivity },
    )
    await fireEvent.press(view.getByRole('button', { name: 'Retry' }))
    expect(onRetryActivity).toHaveBeenCalledTimes(1)
    expect(handlers.refresh).not.toHaveBeenCalled()
  })

  it('renders explicit empty, activity error, load-more error, and stale states', async () => {
    const emptyData = { ...data, activities: [], totalActivities: 0 }
    const empty = await renderScreen({ status: 'loaded', data: emptyData, activityStatus: 'loaded', hasMore: false })
    expect(empty.view.getByText('No activity is available for this goal')).toBeOnTheScreen()

    const activityError = await renderScreen({ status: 'loaded', data: emptyData, activityStatus: 'error', hasMore: false })
    expect(activityError.view.getByText('Could not load goal activity. Check your connection and try again')).toBeOnTheScreen()

    const loadError = await renderScreen({ status: 'loaded', data, activityStatus: 'loaded', hasMore: true, loadMoreError: true })
    expect(loadError.view.getByText('Could not load more activity. Try again')).toBeOnTheScreen()

    const stale = await renderScreen({ status: 'refresh-error', data, activityStatus: 'loaded', hasMore: false })
    expect(stale.view.getByText('Could not refresh. Showing previously loaded goal details and activity')).toBeOnTheScreen()
    expect(stale.view.getByText('Emergency reserve')).toBeOnTheScreen()
  })

  it.each([
    ['loading', 'Loading goal details'],
    ['error', 'Could not load this goal'],
    ['not-found', 'Goal not found'],
    ['invalid-id', 'Goal not available'],
    ['invalid-response', 'Could not verify goal data'],
  ] as const)('renders the explicit %s state', async (status, expected) => {
    const { view } = await renderScreen({ status })
    expect(status === 'loading' ? view.getByRole('progressbar', { name: expected }) : view.getByText(expected)).toBeOnTheScreen()
  })

  it('renders nothing while the MFA boundary takes over', async () => {
    const { view } = await renderScreen({ status: 'access-transition' })
    expect(view.toJSON()).toBeNull()
  })

  it('shows money leaving the goal with a minus sign', async () => {
    const activities = [{ ...data.activities[0], type: 'moved_out' as const }]
    const { view } = await renderScreen({ status: 'loaded', data: { ...data, activities }, activityStatus: 'loaded', hasMore: false })
    expect(view.getByText('−€25.00')).toBeOnTheScreen()
  })

  it('shows available funds in the goal currency when assigning from detail', async () => {
    const { view } = await renderScreen({ status: 'loaded', data, activityStatus: 'loaded', hasMore: false }, 'en', false, false, { assignable: { amount: 48.21, exchangeRateMissing: false } })
    await openSheet(view, 'Assign money')
    expect(view.getByLabelText(/Available.*€48.21/)).toBeOnTheScreen()
  })

  it('edits debt figures and clears the target date and description without changing the saved balance', async () => {
    const debt = mapGoalDetail({ goal: { ...goal, type: 'debt_paydown', description: 'Card', currentBalance: 750, minimumPayment: 30, annualInterestRateBps: 525, extraPayment: 5 }, summary })
    const { view, handlers } = await renderScreen({ status: 'loaded', data: { ...data, goal: debt }, activityStatus: 'loaded', hasMore: false })
    await openEdit(view)
    expect(view.getByLabelText('Annual interest rate (%)').props.value).toBe('5.25')
    await fireEvent.changeText(view.getByLabelText('Annual interest rate (%)'), '0')
    await fireEvent.changeText(view.getByLabelText('Minimum payment'), '40')
    await fireEvent.changeText(view.getByLabelText('Extra payment'), '')
    await fireEvent.changeText(view.getByLabelText('Description'), '')
    await fireEvent.changeText(view.getByLabelText('Target date'), '')
    await fireEvent.press(view.getByRole('button', { name: 'Save changes' }))
    expect(handlers.save).toHaveBeenCalledWith({ annualInterestRatePercent: 0, minimumPayment: 40, extraPayment: 0, targetDate: null, description: null })
  })

  it('submits only dirty metadata, validates the currency’s decimals, and retains ambiguous input', async () => {
    const { view, handlers } = await renderScreen({ status: 'loaded', data, activityStatus: 'loaded', hasMore: false })
    await openEdit(view)
    const save = view.getByRole('button', { name: 'Save changes' })
    expect(save).toBeDisabled()
    await fireEvent.changeText(view.getByLabelText('Name'), '  Rainy day  ')
    await fireEvent.changeText(view.getByLabelText('Monthly contribution target'), '')
    expect(view.getByRole('button', { name: 'Save changes' })).toBeEnabled()
    await fireEvent.press(view.getByRole('button', { name: 'Save changes' }))
    expect(handlers.save).toHaveBeenCalledWith({ name: 'Rainy day', monthlyContributionTarget: null })
    // A saved edit closes the sheet; reopen it.
    await waitFor(() => expect(view.queryByRole('button', { name: 'Save changes' })).not.toBeOnTheScreen())
    await openEdit(view)

    handlers.save.mockRejectedValueOnce(new (jest.requireActual('@/lib/api/errors').ApiError)('network'))
    await fireEvent.changeText(view.getByLabelText('Target amount'), '12.345')
    await fireEvent.press(view.getByRole('button', { name: 'Save changes' }))
    expect(view.getByText('Check the highlighted details. Amounts must be above zero, and the smallest unit is €0.01')).toBeOnTheScreen()
    expect(view.getByLabelText('Target amount').props.value).toBe('12.345')
    await fireEvent.changeText(view.getByLabelText('Target amount'), '12.34')
    await fireEvent.press(view.getByRole('button', { name: 'Save changes' }))
    expect(view.getByText(/connection ended before we could confirm/i)).toBeOnTheScreen()
    expect(view.getByLabelText('Target amount').props.value).toBe('12.34')
  })

  it('treats trim and numeric formatting equivalents as no-ops while distinguishing invalid input', async () => {
    const { view, handlers } = await renderScreen({ status: 'loaded', data, activityStatus: 'loaded', hasMore: false })
    await openEdit(view)
    await fireEvent.changeText(view.getByLabelText('Name'), '  Emergency reserve  ')
    await fireEvent.changeText(view.getByLabelText('Target amount'), '1000.0')
    await fireEvent.changeText(view.getByLabelText('Monthly contribution target'), '125.0')
    const save = view.getByRole('button', { name: 'Save changes' })
    expect(save).toBeDisabled()
    await fireEvent.press(save)
    expect(handlers.save).not.toHaveBeenCalled()
    expect(view.queryByText('Check the highlighted details. Amounts must be above zero, and the smallest unit is €0.01')).not.toBeOnTheScreen()

    await fireEvent.changeText(view.getByLabelText('Target amount'), '1000.00001')
    expect(view.getByRole('button', { name: 'Save changes' })).toBeEnabled()
    await fireEvent.press(view.getByRole('button', { name: 'Save changes' }))
    expect(view.getByText('Check the highlighted details. Amounts must be above zero, and the smallest unit is €0.01')).toBeOnTheScreen()
    expect(handlers.save).not.toHaveBeenCalled()
  })

  it('keeps unsaved goal fields and follows fresh values for untouched fields', async () => {
    const initial = { status: 'loaded', data, activityStatus: 'loaded', hasMore: false } as const
    const { view, handlers, rerender } = await renderScreen(initial)
    await openEdit(view)
    await fireEvent.changeText(view.getByLabelText('Name'), 'Emergency reserve ')
    expect(view.getByLabelText('Name')).toHaveDisplayValue('Emergency reserve ')
    await fireEvent.changeText(view.getByLabelText('Name'), 'Rainy day')
    await fireEvent.changeText(view.getByLabelText('Monthly contribution target'), '125.0')
    await rerender({ ...initial, data: { ...data, goal: { ...data.goal, targetAmount: 1600, monthlyContributionTarget: 150 } } })

    expect(view.getByLabelText('Name')).toHaveDisplayValue('Rainy day')
    expect(view.getByLabelText('Target amount')).toHaveDisplayValue('1600')
    expect(view.getByLabelText('Monthly contribution target')).toHaveDisplayValue('150')
    await fireEvent.press(view.getByRole('button', { name: 'Save changes' }))
    expect(handlers.save).toHaveBeenCalledWith({ name: 'Rainy day' })
  })

  it('confirms and freezes a localized assign payload, clears only on success, and announces it', async () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(jest.fn())
    const { view, handlers } = await renderScreen({ status: 'loaded', data, activityStatus: 'loaded', hasMore: false }, 'pt-PT')
    handlers.assign.mockResolvedValue(undefined)
    await openSheet(view, 'Atribuir dinheiro')
    await fireEvent.changeText(view.getByLabelText('Montante'), '10,5000')
    await fireEvent.press(view.getByRole('button', { name: 'Atribuir ao objetivo' }))
    expect(alert).toHaveBeenCalledWith(
      'Atribuir a Emergency reserve?',
      expect.stringMatching(/10,50 €.*Emergency reserve.*alocação de planeamento.*transferência bancária/i),
      expect.any(Array),
      expect.objectContaining({ cancelable: true }),
    )
    await fireEvent.changeText(view.getByLabelText('Montante'), '99')
    expect(view.getByLabelText('Montante').props.value).toBe('10,5000')
    const buttons = alert.mock.calls[0][2]!
    await act(async () => { buttons[1]?.onPress?.(); await Promise.resolve() })
    expect(handlers.assign).toHaveBeenCalledWith(10.5)
    await waitFor(() => expect(view.getByText('Foram atribuídos 10,50 € a Emergency reserve')).toBeOnTheScreen())
    expect(view.queryByLabelText('Montante')).not.toBeOnTheScreen()
    alert.mockRestore()
  })

  it('prechecks available reserve and never opens a move-out confirmation for excess', async () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(jest.fn())
    const { view, handlers } = await renderScreen({ status: 'loaded', data, activityStatus: 'loaded', hasMore: false })
    await openSheet(view, 'Move money out')
    await fireEvent.changeText(view.getByLabelText('Amount'), '1250.0001')
    await fireEvent.press(view.getByRole('button', { name: 'Move out of goal' }))
    expect(view.getByText(/cannot exceed the available reserve/i)).toBeOnTheScreen()
    expect(alert).not.toHaveBeenCalled()
    expect(handlers.moveOut).not.toHaveBeenCalled()
    expect(view.getByLabelText('Amount').props.value).toBe('1250.0001')
    alert.mockRestore()
  })

  it.each([
    ['all of a converted balance', 'EUR', 6.0068, '6', '€6.00', 6.0068],
    ['all of a yen balance in hundredths', 'JPY', 666.67, '666', '¥666', 666.67],
    ['part of a balance', 'EUR', 6.0068, '5.99', '€5.99', 5.99],
  ])('moves out %s, confirming what was typed', async (_label, currencyCode, availableAmount, typed, shown, amount) => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(jest.fn())
    const { view, handlers } = await renderScreen({ status: 'loaded', data: { ...data, goal: { ...data.goal, availableAmount, currencyCode } }, activityStatus: 'loaded', hasMore: false })
    handlers.moveOut.mockResolvedValue(undefined)
    await openSheet(view, 'Move money out')
    await fireEvent.changeText(view.getByLabelText('Amount'), typed)
    await fireEvent.press(view.getByRole('button', { name: 'Move out of goal' }))
    expect(alert.mock.calls[0][1]).toContain(`${shown} out of`)
    await act(async () => { alert.mock.calls[0][2]![1]?.onPress?.(); await Promise.resolve() })
    expect(handlers.moveOut).toHaveBeenCalledWith(amount)
    alert.mockRestore()
  })

  it.each([
    ['Assign money', 'Assign to goal', 'EUR', '12.3399', '€0.01'],
    ['Move money out', 'Move out of goal', 'EUR', '12.3399', '€0.01'],
    ['Assign money', 'Assign to goal', 'JPY', '12.5', '¥1'],
  ])('takes no more decimals than the currency has: %s, %s, %s', async (open, submit, currencyCode, typed, unit) => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(jest.fn())
    const { view } = await renderScreen({ status: 'loaded', data: { ...data, goal: { ...data.goal, currencyCode } }, activityStatus: 'loaded', hasMore: false })
    await openSheet(view, open)
    await fireEvent.changeText(view.getByLabelText('Amount'), typed)
    await fireEvent.press(view.getByRole('button', { name: submit }))
    expect(view.getByText(`Enter an amount above zero. The smallest unit is ${unit}`)).toBeOnTheScreen()
    expect(alert).not.toHaveBeenCalled()
    alert.mockRestore()
  })

  it.each([
    ['EUR', 0.0068, '€0.01'],
    ['JPY', 0.67, '¥1'],
    ['KWD', 0.0004, 'KWD\u00a00.001'],
  ])('empties a %s goal that holds less than can be typed', async (currencyCode, availableAmount, unit) => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(jest.fn())
    const { view, handlers } = await renderScreen({ status: 'loaded', data: { ...data, goal: { ...data.goal, availableAmount, currencyCode } }, activityStatus: 'loaded', hasMore: false })
    handlers.moveOut.mockResolvedValue(undefined)
    await openSheet(view, 'Move money out')
    expect(view.getByText(`Less than ${unit} is left in this goal`)).toBeOnTheScreen()
    expect(view.queryByLabelText('Amount')).toBeNull()
    await fireEvent.press(view.getByRole('button', { name: 'Move out everything left' }))
    expect(alert.mock.calls[0][1]).toContain(`Move everything left out of Emergency reserve, less than ${unit}.`)
    await act(async () => { alert.mock.calls[0][2]![1]?.onPress?.(); await Promise.resolve() })
    expect(handlers.moveOut).toHaveBeenCalledWith(availableAmount)
    expect(view.getByText('Moved everything left out of Emergency reserve')).toBeOnTheScreen()
    alert.mockRestore()
  })

  it('shows what is available and what moved as they were confirmed, never a cent more', async () => {
    const moved = (goalActivityKey: number, amount: number) => ({ goalActivityKey, type: 'moved_out' as const, amount, occurredAt: '2026-07-19T10:00:00.000Z', note: null, currencyCode: 'EUR' })
    const { view } = await renderScreen({ status: 'loaded', data: { ...data, goal: { ...data.goal, availableAmount: 7.4068, assignedThisMonth: 9.0068 }, activities: mapGoalActivities([moved(1, 6.0068), moved(2, 0.0068)], 'EUR') }, activityStatus: 'loaded', hasMore: false })
    expect(view.getByText('€7.40')).toBeOnTheScreen()
    expect(view.getByLabelText('Assigned this month, €9.00')).toBeOnTheScreen()
    expect(view.getByText('−€6.00')).toBeOnTheScreen()
    expect(view.getByText('−Less than €0.01')).toBeOnTheScreen()
  })

  it('shows what is still to come rounded up, so that no figure is a cent short of another', async () => {
    const { view } = await renderScreen({ status: 'loaded', data: { ...data, goal: { ...data.goal, targetAmount: 10, availableAmount: 7.4068, remainingToTarget: 2.5932, monthlyShortfall: 2.6, requiredMonthlyContribution: 123.4512 } }, activityStatus: 'loaded', hasMore: false })
    expect(view.getByLabelText('Remaining, €2.60')).toBeOnTheScreen()
    expect(view.getByLabelText('Short by, €2.60')).toBeOnTheScreen()
    expect(view.getByLabelText('Needed this month, €123.46')).toBeOnTheScreen()
  })

  it('edits stored amounts in the currency’s decimals and saves only the one that changed', async () => {
    const { view, handlers } = await renderScreen({ status: 'loaded', data: { ...data, goal: { ...data.goal, monthlyContributionTarget: 10.5678, targetAmount: 100.1234 } }, activityStatus: 'loaded', hasMore: false })
    await openEdit(view)
    expect(view.getByLabelText('Target amount')).toHaveDisplayValue('100.12')
    expect(view.getByRole('button', { name: 'Save changes' })).toBeDisabled()
    await fireEvent.changeText(view.getByLabelText('Monthly contribution target'), '12.34')
    await fireEvent.press(view.getByRole('button', { name: 'Save changes' }))
    expect(handlers.save).toHaveBeenCalledWith({ monthlyContributionTarget: 12.34 })
  })

  it('confirms move-out as a frozen planning allocation without bank transfer wording', async () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(jest.fn())
    const { view, handlers } = await renderScreen({ status: 'loaded', data, activityStatus: 'loaded', hasMore: false })
    handlers.moveOut.mockResolvedValue(undefined)
    await openSheet(view, 'Move money out')
    await fireEvent.changeText(view.getByLabelText('Amount'), '20.2500')
    await fireEvent.press(view.getByRole('button', { name: 'Move out of goal' }))
    expect(alert).toHaveBeenCalledWith(
      'Move out of Emergency reserve?',
      expect.stringMatching(/Move €20\.25 out of Emergency reserve.*planning allocation only; no bank transfer/i),
      expect.any(Array),
      expect.objectContaining({ cancelable: true }),
    )
    const buttons = alert.mock.calls[0][2]!
    await act(async () => { buttons[1]?.onPress?.(); await Promise.resolve() })
    expect(handlers.moveOut).toHaveBeenCalledWith(20.25)
    alert.mockRestore()
  })

  it('rechecks the shared lock in an open reserve confirmation and retains definitive failure input', async () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(jest.fn())
    const { view, handlers } = await renderScreen({ status: 'loaded', data, activityStatus: 'loaded', hasMore: false })
    await openSheet(view, 'Assign money')
    await fireEvent.changeText(view.getByLabelText('Amount'), '25')
    await fireEvent.press(view.getByRole('button', { name: 'Assign to goal' }))
    const buttons = alert.mock.calls[0][2]!
    handlers.pendingCheck.mockReturnValue(true)
    await act(() => buttons[1]?.onPress?.())
    expect(handlers.assign).not.toHaveBeenCalled()
    handlers.pendingCheck.mockReturnValue(false)
    handlers.assign.mockRejectedValueOnce(new (jest.requireActual('@/lib/api/errors').ApiError)('demo-forbidden', 403))
    await fireEvent.press(view.getByRole('button', { name: 'Assign to goal' }))
    const latestButtons = alert.mock.calls.at(-1)![2]!
    await act(async () => { latestButtons[1]?.onPress?.(); await Promise.resolve() })
    await waitFor(() => expect(view.getByText(/Demo mode is read-only/)).toBeOnTheScreen())
    expect(view.getByLabelText('Amount').props.value).toBe('25')
    alert.mockRestore()
  })

  it.each([
    ['en', 'Assign money', 'Assign to goal', 'goal_amount_not_available', 'This is more than you have available to assign'],
    ['en', 'Assign money', 'Assign to goal', 'goal_exchange_rate_missing', /exchange rate from or to KWD is missing/],
    ['pt-PT', 'Atribuir dinheiro', 'Atribuir ao objetivo', 'goal_exchange_rate_missing', /falta uma taxa de câmbio de ou para KWD/],
  ])('says in %s why a goal in another currency takes no more money (%s, %s, %s)', async (locale, open, submit, serverCode, reason) => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(jest.fn())
    const { view, handlers } = await renderScreen({ status: 'loaded', data: { ...data, goal: { ...data.goal, currencyCode: 'KWD' } }, activityStatus: 'loaded', hasMore: false }, locale)
    handlers.assign.mockRejectedValueOnce(new (jest.requireActual('@/lib/api/errors').ApiError)('http', 400, { serverCode }))
    await openSheet(view, open)
    await fireEvent.changeText(view.getByLabelText(/^(Amount|Montante)$/), '12')
    await fireEvent.press(view.getByRole('button', { name: submit }))
    expect(alert.mock.calls[0][1]).toMatch(/KWD/)
    await act(async () => { alert.mock.calls[0][2]![1]?.onPress?.(); await Promise.resolve() })
    await waitFor(() => expect(view.getByText(reason)).toBeOnTheScreen())
    alert.mockRestore()
  })

  it('retains reserve input after an ambiguous invalid response without offering a direct retry', async () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(jest.fn())
    const { view, handlers } = await renderScreen({ status: 'loaded', data, activityStatus: 'loaded', hasMore: false })
    handlers.assign.mockRejectedValueOnce(new (jest.requireActual('@/lib/api/errors').ApiError)('invalid-response'))
    await openSheet(view, 'Assign money')
    await fireEvent.changeText(view.getByLabelText('Amount'), '30.12')
    await fireEvent.press(view.getByRole('button', { name: 'Assign to goal' }))
    const buttons = alert.mock.calls[0][2]!
    await act(async () => { buttons[1]?.onPress?.(); await Promise.resolve() })
    await waitFor(() => expect(view.getByText(/reserve response could not be verified/i)).toBeOnTheScreen())
    expect(view.getByLabelText('Amount').props.value).toBe('30.12')
    expect(view.queryByRole('button', { name: /retry/i })).not.toBeOnTheScreen()
    alert.mockRestore()
  })

  it('shows the ambiguous gate and disables every goal mutation control until refresh recovery', async () => {
    const { view } = await renderScreen({ status: 'loaded', data, activityStatus: 'loaded', hasMore: false }, 'en', false, true)
    expect(view.getByText(/Goal writes are locked until goal details and activity refresh successfully/)).toBeOnTheScreen()
    expect(view.getByRole('button', { name: 'Assign money' })).toBeDisabled()
    expect(view.getByRole('button', { name: 'Move money out' })).toBeDisabled()
    expect(view.getByRole('button', { name: 'Manage goal' })).toBeDisabled()
    expect(view.getByRole('button', { name: 'Unlink Current account' })).toBeDisabled()
  })

  it('filters linked accounts, guards duplicate context, and confirms unlink with no-movement copy', async () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(jest.fn())
    const { view, handlers } = await renderScreen({ status: 'loaded', data, activityStatus: 'loaded', hasMore: false })
    expect(view.queryByRole('radio', { name: 'Current account' })).not.toBeOnTheScreen()
    const savings = view.getByLabelText('Savings account')
    await fireEvent.press(savings)
    await fireEvent.press(view.getByRole('button', { name: 'Link account context' }))
    expect(handlers.link).toHaveBeenCalledWith(55)
    fireEvent.press(view.getByRole('button', { name: 'Unlink Current account' }))
    expect(alert).toHaveBeenCalledWith(
      'Unlink Current account?',
      expect.stringMatching(/context only.*does not move money.*or change the goal balance/i),
      expect.any(Array),
    )
    handlers.unlink.mockResolvedValue(undefined)
    const buttons = alert.mock.calls[0][2]!
    handlers.pendingCheck.mockReturnValue(true)
    buttons[1]?.onPress?.()
    expect(handlers.unlink).not.toHaveBeenCalled()
    handlers.pendingCheck.mockReturnValue(false)
    buttons[1]?.onPress?.()
    expect(handlers.unlink).toHaveBeenCalledWith(42)
    alert.mockRestore()
  })

  it('retries the account choices independently after the list fails', async () => {
    const onRetryAccounts = jest.fn()
    const { view, handlers } = await renderScreen(
      { status: 'loaded', data, activityStatus: 'loaded', hasMore: false },
      'en', false, false, { accountContext: { status: 'error', accounts: [] }, onRetryAccounts },
    )
    await fireEvent.press(view.getByRole('button', { name: 'Retry' }))
    expect(onRetryAccounts).toHaveBeenCalledTimes(1)
    expect(handlers.refresh).not.toHaveBeenCalled()
  })

  it('requires a new selection when the selected account disappears during a refresh', async () => {
    const state = { status: 'loaded', data, activityStatus: 'loaded', hasMore: false } as const
    const { view, handlers, rerender } = await renderScreen(state)
    await fireEvent.press(view.getByRole('radio', { name: 'Savings account' }))
    await rerender(state, { accountContext: { status: 'loaded', accounts: [{ accountId: 56, name: 'Reserve account' }] } })

    expect(view.getByRole('button', { name: 'Link account context' })).toBeDisabled()
    await fireEvent.press(view.getByRole('radio', { name: 'Reserve account' }))
    await fireEvent.press(view.getByRole('button', { name: 'Link account context' }))
    expect(handlers.link.mock.calls).toEqual([[56]])
  })

  it('keeps every goal write control locked from authoritative pending state', async () => {
    const { view } = await renderScreen({ status: 'loaded', data, activityStatus: 'loaded', hasMore: false }, 'en', true)
    expect(view.getByRole('button', { name: 'Assign money' })).toBeDisabled()
    expect(view.getByRole('button', { name: 'Move money out' })).toBeDisabled()
    expect(view.getByRole('button', { name: 'Archiving…' })).toBeDisabled()
    expect(view.getByRole('button', { name: 'Unlink Current account' })).toBeDisabled()
    expect(view.getByRole('button', { name: 'Linking' })).toBeDisabled()
  })

  it.each(['archived', 'completed'] as const)('exposes no mutation controls, including archive, for %s goals', async (status) => {
    const lockedGoal = mapGoalDetail({ goal: { ...goal, status }, summary })
    const { view } = await renderScreen({ status: 'loaded', data: { ...data, goal: lockedGoal }, activityStatus: 'loaded', hasMore: false })
    expect(view.queryByRole('button', { name: /save|link|unlink|assign|move|archive|manage/i })).not.toBeOnTheScreen()
  })

  it('warns, in words and to screen readers, on a funding whose transaction the bank dropped', async () => {
    const activities = mapGoalActivities([
      { goalActivityKey: 7, type: 'spent_from_goal', amount: 20, occurredAt: '2026-07-19T10:00:00.000Z', currencyCode: 'EUR', transactionExpired: true },
      { goalActivityKey: 8, type: 'spent_from_goal', amount: 30, occurredAt: '2026-07-18T10:00:00.000Z', currencyCode: 'EUR' },
    ], 'EUR')
    const { view } = await renderScreen({ status: 'loaded', data: { ...data, activities }, activityStatus: 'loaded', hasMore: false })
    const warning = 'Transaction expired — dropped by the bank. This goal still covers it.'
    expect(view.getAllByText(warning)).toHaveLength(1)
    const [expired, standing] = view.getAllByTestId('goal-activity-row')
    expect(expired.props.accessibilityLabel).toContain(warning)
    expect(standing.props.accessibilityLabel).not.toContain(warning)
  })

  it('keeps paused goals editable', async () => {
    const pausedGoal = mapGoalDetail({ goal: { ...goal, status: 'paused' }, summary: { ...summary, status: 'paused' } })
    const { view } = await renderScreen({ status: 'loaded', data: { ...data, goal: pausedGoal }, activityStatus: 'loaded', hasMore: false })
    expect(view.getByText('Paused')).toBeOnTheScreen()
    await openEdit(view)
    expect(view.getByRole('button', { name: 'Save changes' })).toBeDisabled()
  })

  describe('archive', () => {
    it('redirects to move-out instead of confirming archive when a balance remains', async () => {
      const alert = jest.spyOn(Alert, 'alert').mockImplementation(jest.fn())
      const { view, handlers } = await renderScreen({ status: 'loaded', data, activityStatus: 'loaded', hasMore: false })
      await openSheet(view, 'Manage goal')
      await fireEvent.press(view.getByRole('button', { name: 'Archive goal' }))
      expect(alert).toHaveBeenCalledWith('Move money out first', expect.stringContaining('Move it out below'))
      expect(handlers.archive).not.toHaveBeenCalled()
      alert.mockRestore()
    })

    it('archives only after explicit confirmation once the balance is zero', async () => {
      const alert = jest.spyOn(Alert, 'alert').mockImplementation(jest.fn())
      const zeroBalanceGoal = mapGoalDetail({ goal, summary: { ...summary, availableAmount: 0 } })
      const { view, handlers } = await renderScreen({ status: 'loaded', data: { ...data, goal: zeroBalanceGoal }, activityStatus: 'loaded', hasMore: false })
      await openSheet(view, 'Manage goal')
      await fireEvent.press(view.getByRole('button', { name: 'Archive goal' }))
      const buttons = alert.mock.calls[0][2]!
      expect(handlers.archive).not.toHaveBeenCalled()
      await act(async () => { buttons[1]?.onPress?.(); await Promise.resolve() })
      expect(handlers.archive).toHaveBeenCalledTimes(1)
      alert.mockRestore()
    })

    it('does not archive when the confirmation is cancelled', async () => {
      const alert = jest.spyOn(Alert, 'alert').mockImplementation(jest.fn())
      const zeroBalanceGoal = mapGoalDetail({ goal, summary: { ...summary, availableAmount: 0 } })
      const { view, handlers } = await renderScreen({ status: 'loaded', data: { ...data, goal: zeroBalanceGoal }, activityStatus: 'loaded', hasMore: false })
      await openSheet(view, 'Manage goal')
      await fireEvent.press(view.getByRole('button', { name: 'Archive goal' }))
      const buttons = alert.mock.calls[0][2]!
      await act(() => buttons[0]?.onPress?.())
      expect(handlers.archive).not.toHaveBeenCalled()
      alert.mockRestore()
    })

    it('surfaces a classified failure without navigating away', async () => {
      const alert = jest.spyOn(Alert, 'alert').mockImplementation(jest.fn())
      const zeroBalanceGoal = mapGoalDetail({ goal, summary: { ...summary, availableAmount: 0 } })
      const { view, handlers } = await renderScreen({ status: 'loaded', data: { ...data, goal: zeroBalanceGoal }, activityStatus: 'loaded', hasMore: false })
      handlers.archive.mockRejectedValueOnce(new (jest.requireActual('@/lib/api/errors').ApiError)('demo-forbidden', 403))
      await openSheet(view, 'Manage goal')
      await fireEvent.press(view.getByRole('button', { name: 'Archive goal' }))
      const buttons = alert.mock.calls[0][2]!
      await act(async () => { buttons[1]?.onPress?.(); await Promise.resolve() })
      await waitFor(() => expect(view.getByText(/Demo mode is read-only/)).toBeOnTheScreen())
      alert.mockRestore()
    })

    it('locks the archive action from authoritative pending state', async () => {
      const zeroBalanceGoal = mapGoalDetail({ goal, summary: { ...summary, availableAmount: 0 } })
      const { view } = await renderScreen({ status: 'loaded', data: { ...data, goal: zeroBalanceGoal }, activityStatus: 'loaded', hasMore: false }, 'en', true)
      expect(view.getByRole('button', { name: 'Archiving…' })).toBeDisabled()
    })
  })
})
