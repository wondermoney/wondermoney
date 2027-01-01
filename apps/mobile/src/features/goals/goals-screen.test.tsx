import { fireEvent, render, within } from '@testing-library/react-native'
import { I18nextProvider } from 'react-i18next'
import { StyleSheet } from 'react-native'

import { initMobileI18n } from '@/lib/i18n'

import { goalsResponseSchema } from './goals-contract'
import { GoalsScreen, type GoalsData } from './goals-screen'
import { mapGoalListItem, mapGoals } from './goals-view-model'
import { goalFixture } from './test-fixtures'

jest.mock('@/features/accounts/use-accounts', () => ({ useAccounts: () => ({ data: { accounts: [], currencyCode: 'EUR' }, isPending: false }) }))

const data: GoalsData = {
  goals: [
    mapGoalListItem(goalFixture),
    mapGoalListItem({
      ...goalFixture,
      goalKey: 4,
      name: 'Japan reserve',
      currencyCode: 'JPY',
      targetAmount: 0,
      monthlyContributionTarget: null,
      targetDate: null,
      status: 'paused',
      summary: {
        ...goalFixture.summary,
        availableAmount: 0,
        progressPercentage: 100,
        remainingToTarget: 0,
        status: 'funded',
      },
    }),
    mapGoalListItem({
      ...goalFixture,
      goalKey: 5,
      name: 'Dollar reserve',
      currencyCode: 'USD',
      targetAmount: 200,
      monthlyContributionTarget: 0,
      targetDate: null,
      summary: { ...goalFixture.summary, availableAmount: 250, progressPercentage: 125, remainingToTarget: 0 },
    }),
  ],
}

async function renderScreen(
  state: React.ComponentProps<typeof GoalsScreen>['state'],
  locale = 'en',
  createBlocked = false,
  restorePending = jest.fn(() => false),
) {
  const i18n = await initMobileI18n(locale)
  const refresh = jest.fn()
  const logout = jest.fn()
  const viewGoal = jest.fn()
  const createGoal = jest.fn()
  const viewDebtStrategy = jest.fn()
  const restoreGoal = jest.fn()
  const view = await render(
    <I18nextProvider i18n={i18n}>
      <GoalsScreen
        state={state}
        onRefresh={refresh}
        onLogout={logout}
        onViewGoal={viewGoal}
        onCreateGoal={createGoal}
        onViewDebtStrategy={viewDebtStrategy}
        createBlocked={createBlocked}
        onRestoreGoal={restoreGoal}
        restorePending={restorePending}
      />
    </I18nextProvider>,
  )
  return { view, refresh, logout, viewGoal, createGoal, viewDebtStrategy, restoreGoal, restorePending }
}

describe('GoalsScreen', () => {
  it.each(['save_up', 'debt_paydown'] as const)('confirms a reached %s goal only at full progress', async (type) => {
    const goal = (progressPercentage: number) => mapGoalListItem({
      ...goalFixture, type, summary: { ...goalFixture.summary, progressPercentage },
    })
    const message = (await initMobileI18n('en')).t('milestones.goal_reached')
    const { view } = await renderScreen({ status: 'loaded', data: { goals: [
      goal(99.99), { ...goal(100), goalId: 8, lifecycleStatus: 'paused' },
      { ...goal(100), goalId: 9, lifecycleStatus: 'archived' },
    ] } })
    expect(view.queryByText(message)).toBeNull()
    await view.unmount()
    const reached = await renderScreen({ status: 'loaded', data: { goals: [goal(100)] } })
    expect(reached.view.getByText(message)).toBeOnTheScreen()
  })

  it('shows the goal ledger in order, each row with its type, figure, target and percentage', async () => {
    const { view } = await renderScreen({ status: 'loaded', data })
    const rows = view.getAllByTestId('goal-row')
    expect(rows).toHaveLength(3)
    expect(within(rows[0]).getByText('Emergency reserve')).toBeOnTheScreen()
    expect(within(rows[1]).getByText('Japan reserve')).toBeOnTheScreen()
    expect(within(rows[2]).getByText('Dollar reserve')).toBeOnTheScreen()
    expect(within(rows[0]).getByText('Save up')).toBeOnTheScreen()
    // Active goes without saying.
    expect(within(rows[0]).queryByText('Active')).not.toBeOnTheScreen()
    expect(within(rows[1]).getByText('Paused')).toBeOnTheScreen()
    expect(within(rows[0]).getByText('of €1,000.00')).toBeOnTheScreen()
    expect(within(rows[0]).getByText('60%')).toBeOnTheScreen()
    expect(view.getByLabelText(/Emergency reserve.*Save up.*Available, €600\.00.*of €1,000\.00.*60%/)).toBeOnTheScreen()
    // Web clamps the bar and the figure to 100%.
    expect(within(rows[2]).getByText('100%')).toBeOnTheScreen()
    expect(StyleSheet.flatten(view.getByTestId('goal-progress-fill-5').props.style).width).toBe('100%')
    expect(view.queryAllByRole('link')).toHaveLength(0)
  })

  it('leads with what is available against the targets, and sums nothing across currencies', async () => {
    const single = await renderScreen({ status: 'loaded', data: { goals: [data.goals[0]] } })
    const summary = within(single.view.getByTestId('goals-summary'))
    expect(summary.getAllByText(/^(Available|Assigned this month|Needed this month)$/).map((node) => node.props.children)).toEqual(['Available', 'Assigned this month', 'Needed this month'])
    expect(summary.getByText('€150.00')).toBeOnTheScreen()
    expect(summary.getByText('60%')).toBeOnTheScreen()
    expect(summary.getByText('€1,000.00')).toBeOnTheScreen()
    await single.view.unmount()

    const mixed = await renderScreen({ status: 'loaded', data })
    expect(mixed.view.queryByTestId('goals-summary')).not.toBeOnTheScreen()
  })

  it('shows a debt goal with its remaining balance, chip and payoff date', async () => {
    const debt = mapGoalListItem({
      ...goalFixture,
      type: 'debt_paydown',
      summary: { ...goalFixture.summary, debtProjection: { currentBalance: 9017.06, monthlyPayment: 250, months: 29, payoffDate: '2029-04-01T00:00:00.000Z', paysOff: true, progressPercentage: 0, totalInterest: 400 } },
    })
    const { view } = await renderScreen({ status: 'loaded', data: { goals: [debt] } })
    const row = view.getByTestId('goal-row')
    expect(within(row).getByText('Pay off debt')).toBeOnTheScreen()
    expect(within(row).getByText('Remaining')).toBeOnTheScreen()
    expect(within(row).getByText('Payoff by Apr 1, 2029')).toBeOnTheScreen()
  })

  it('does not aggregate goals or expose unrelated write, premium, or bank-transfer language', async () => {
    const { view } = await renderScreen({ status: 'loaded', data })
    expect(view.getByRole('button', { name: 'Create goal' })).toBeOnTheScreen()
    expect(view.queryByText(/add|edit|delete|premium|upgrade|bank transfer|transfer|transaction/i)).not.toBeOnTheScreen()
    expect(view.queryByRole('image')).not.toBeOnTheScreen()
  })

  it('keeps the on-track caveat off the card and, like web, has no help hint beside the title', async () => {
    const onTrack = mapGoalListItem({
      ...goalFixture,
      summary: { ...goalFixture.summary, status: 'on_track', monthlyShortfall: null },
    })
    const { view } = await renderScreen({ status: 'loaded', data: { goals: [onTrack] } })
    expect(view.queryByText(/not a guarantee/)).not.toBeOnTheScreen()
    expect(view.queryByRole('button', { name: /On track means no calculable shortfall/ })).not.toBeOnTheScreen()
    expect(view.queryByText('Help')).not.toBeOnTheScreen()
  })

  it('formats progress with the active locale', async () => {
    const localized = mapGoalListItem({
      ...goalFixture,
      summary: { ...goalFixture.summary, availableAmount: 125, progressPercentage: 99 },
    })
    const { view } = await renderScreen({ status: 'loaded', data: { goals: [localized] } }, 'pt-PT')

    expect(within(view.getByTestId('goal-row')).getByText('99%')).toBeOnTheScreen()
    expect(view.getAllByText('de 1000,00 €').length).toBeGreaterThan(0)
  })

  it('renders planning-reserve context, locale-aware preview data, and the deliberate create entry point when empty', async () => {
    const { view } = await renderScreen({ status: 'loaded', data: { goals: [] } })
    expect(view.getByText('Give your money a purpose')).toBeOnTheScreen()
    expect(view.getByText('Emergency fund')).toBeOnTheScreen()
    expect(view.getByText('€2,400.00')).toBeOnTheScreen()
    expect(view.getByText('€6,000.00')).toBeOnTheScreen()
    expect(view.getAllByText('40%')).toHaveLength(2)
    expect(view.getAllByRole('button', { name: 'Create goal' })).toHaveLength(1)
    expect(view.getByText('Vacation')).toBeOnTheScreen()
    expect(view.getByText('€850.00')).toBeOnTheScreen()
    expect(view.getByText('€2,000.00')).toBeOnTheScreen()
    expect(view.getByText('43%')).toBeOnTheScreen()
    expect(view.getByText('Taxes')).toBeOnTheScreen()
    expect(view.getByRole('button', { name: 'Create goal' })).toBeOnTheScreen()
  })

  it('shows the epoch unknown banner and disables another create', async () => {
    const { view, createGoal } = await renderScreen({ status: 'loaded', data }, 'en', true)
    expect(view.getByRole('alert', { name: /The goal may have been created/ })).toBeOnTheScreen()
    expect(view.getByRole('button', { name: 'Create goal' })).toBeDisabled()
    await fireEvent.press(view.getByRole('button', { name: 'Create goal' }))
    expect(createGoal).not.toHaveBeenCalled()
  })

  it('opens the goal from the whole row, as web does', async () => {
    const { view, viewGoal } = await renderScreen({ status: 'loaded', data: { goals: [data.goals[0]] } })
    const row = view.getByTestId('goal-row')
    expect(row.props.accessibilityRole).toBe('button')
    expect(within(row).queryAllByRole('button')).toHaveLength(0)
    await fireEvent.press(row)
    expect(viewGoal).toHaveBeenCalledWith(3)
  })

  it('handles loading, stale, errors, invalid response, and access transition safely', async () => {
    const loading = await renderScreen({ status: 'loading' })
    expect(loading.view.getByRole('progressbar', { name: 'Loading goals' })).toBeOnTheScreen()

    const stale = await renderScreen({ status: 'refresh-error', data })
    expect(stale.view.getByRole('alert', { name: 'Could not refresh. Showing previously loaded goals' })).toBeOnTheScreen()
    expect(stale.view.getByText('Emergency reserve')).toBeOnTheScreen()

    for (const status of ['error', 'invalid-response'] as const) {
      const failed = await renderScreen({ status })
      expect(failed.view.queryByText('Emergency reserve')).not.toBeOnTheScreen()
      await fireEvent.press(failed.view.getByRole('button', { name: 'Retry' }))
      await fireEvent.press(failed.view.getByRole('button', { name: 'Sign out' }))
      expect(failed.refresh).toHaveBeenCalledTimes(1)
      expect(failed.logout).toHaveBeenCalledTimes(1)
    }

    const access = await renderScreen({ status: 'access-transition' })
    expect(access.view.toJSON()).toBeNull()
  })

  it('keeps sign-out out of the primary dashboard, matching the web account menu', async () => {
    const { view } = await renderScreen({ status: 'loaded', data: { goals: [] } })
    expect(view.queryByRole('button', { name: 'Sign out' })).not.toBeOnTheScreen()
  })

  it('keeps pull-to-refresh available without a persistent refresh button', async () => {
    const { view } = await renderScreen({ status: 'loaded', data })
    expect(view.queryByRole('button', { name: 'Refresh' })).not.toBeOnTheScreen()
  })

  describe('filters', () => {
    const goal = (goalKey: number, name: string, status: 'active' | 'completed' | 'archived') => mapGoalListItem({ ...goalFixture, goalKey, name, status })
    const filter = async (view: Awaited<ReturnType<typeof renderScreen>>['view'], name: string) => {
      await fireEvent.press(view.getByRole('button', { name: 'Filters' }))
      await fireEvent(view.getByRole('switch', { name }), 'valueChange', true)
    }

    it('hides achieved and archived goals until asked, and never counts them in the total', async () => {
      const { view } = await renderScreen({ status: 'loaded', data: { goals: [goal(1, 'Car', 'active'), goal(2, 'Trip', 'completed'), goal(3, 'Boat', 'archived')] } })
      expect(view.getAllByTestId('goal-row')).toHaveLength(1)
      expect(view.queryByRole('button', { name: 'Restore' })).not.toBeOnTheScreen()
      const total = () => within(view.getByTestId('goals-summary')).getByText('€1,000.00')
      expect(total()).toBeOnTheScreen()
      await filter(view, 'Show achieved')
      expect(view.getByText('Trip')).toBeOnTheScreen()
      expect(view.getByText('Completed')).toBeOnTheScreen()
      expect(view.queryByText('Boat')).not.toBeOnTheScreen()
      expect(total()).toBeOnTheScreen()
    })

    it('says so when every goal is achieved or archived, with creating one still at hand', async () => {
      const { view } = await renderScreen({ status: 'loaded', data: { goals: [goal(2, 'Trip', 'completed')] } })
      expect(view.getByText(/^No active goals/)).toBeOnTheScreen()
      expect(view.getByRole('button', { name: 'Create goal' })).toBeOnTheScreen()
      await filter(view, 'Show archived')
      expect(view.getByText('No archived goals.')).toBeOnTheScreen()
    })

    it('dims each archived row and restores it inline without navigating away', async () => {
      const { view, restoreGoal, viewGoal } = await renderScreen({ status: 'loaded', data: { goals: [goal(3, 'Boat', 'archived')] } })
      await filter(view, 'Show archived')
      expect(StyleSheet.flatten(view.getByTestId('goal-row-dimmed').props.style).opacity).toBeLessThan(1)
      await fireEvent.press(view.getByRole('button', { name: 'Restore' }))
      expect(restoreGoal).toHaveBeenCalledWith(3)
      expect(viewGoal).not.toHaveBeenCalled()
    })

    it('locks the restore action for a goal while its restore is pending', async () => {
      const { view } = await renderScreen({ status: 'loaded', data: { goals: [goal(3, 'Boat', 'archived')] } }, 'en', false, jest.fn(() => true))
      await filter(view, 'Show archived')
      expect(view.getByRole('button', { name: 'Restoring…' }).props.accessibilityState.disabled).toBe(true)
    })
  })

  it('offers the debt payoff strategy only once there are two debts to compare, as web does', async () => {
    const debt = (goalKey: number) => mapGoalListItem({ ...goalFixture, goalKey, type: 'debt_paydown' })
    const none = await renderScreen({ status: 'loaded', data })
    expect(none.view.queryByRole('button', { name: 'Debt payoff strategy' })).not.toBeOnTheScreen()

    const { view, viewDebtStrategy } = await renderScreen({ status: 'loaded', data: { goals: [debt(1), debt(2)] } })
    fireEvent.press(view.getByRole('button', { name: 'Debt payoff strategy' }))
    expect(viewDebtStrategy).toHaveBeenCalled()
  })
})

describe('GoalsScreen with values this build does not know', () => {
  it('renders a goal whose status is new to this build alongside known goals', async () => {
    const response = goalsResponseSchema.parse({ goals: [{ ...goalFixture, goalKey: 9, name: 'Frozen goal', status: 'frozen', extra: true }, goalFixture] })
    const { view } = await renderScreen({ status: 'loaded', data: { goals: mapGoals(response) } })
    expect(view.getByText('Frozen goal')).toBeOnTheScreen()
    expect(view.getByText('Status unavailable')).toBeOnTheScreen()
    expect(view.getByText(goalFixture.name)).toBeOnTheScreen()
  })
})
