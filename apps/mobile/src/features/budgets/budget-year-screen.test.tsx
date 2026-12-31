import { fireEvent, render, within } from '@testing-library/react-native'
import { I18nextProvider } from 'react-i18next'

import { initMobileI18n } from '@/lib/i18n'

import { BudgetYearScreen, type BudgetYearViewState } from './budget-year-screen'
import { mapBudgetYear } from './budgets-view-model'
import { budgetYearFixture, fixtureT } from './test-fixtures'

const full = mapBudgetYear(budgetYearFixture, fixtureT)
const toDate = mapBudgetYear({ ...budgetYearFixture, categories: [
  { ...budgetYearFixture.categories[0], category_amount: 600 },
  { ...budgetYearFixture.categories[1], category_amount: 600, category_budgeted_amount: 600 },
] }, fixtureT)

const renderScreen = async (state: BudgetYearViewState) => {
  const i18n = await initMobileI18n('en')
  const onRetry = jest.fn()
  const onBack = jest.fn()
  const view = await render(<I18nextProvider i18n={i18n}><BudgetYearScreen state={state} onBack={onBack} onRetry={onRetry} /></I18nextProvider>)
  return { view, onRetry, onBack }
}

describe('BudgetYearScreen', () => {
  it('leads with what is left of the year, with the planned income and result beside it', async () => {
    const { view } = await renderScreen({ status: 'loaded', year: full, toDate })
    expect(view.getByLabelText(/^€0\.00 left to spend in 2026$/)).toBeOnTheScreen()
    const lead = within(view.getByTestId('budget-lead'))
    expect(lead.getByText('Total income planned')).toBeOnTheScreen()
    expect(lead.getByText('€24,000.00')).toBeOnTheScreen()
    expect(lead.getByText('Yearly result planned')).toBeOnTheScreen()
    expect(lead.getByText('€22,800.00')).toBeOnTheScreen()
  })

  it('shows a distinct year-to-date row alongside the full-year row', async () => {
    const { view } = await renderScreen({ status: 'loaded', year: full, toDate })
    expect(view.getByText('Year to date')).toBeOnTheScreen()
    expect(view.getByText('Full year')).toBeOnTheScreen()
  })

  it('retries the year-to-date read without interrupting the full-year figures', async () => {
    const i18n = await initMobileI18n('en')
    const onRetry = jest.fn()
    const onRetryToDate = jest.fn()
    const view = await render(
      <I18nextProvider i18n={i18n}>
        <BudgetYearScreen state={{ status: 'loaded', year: full, toDate: null, toDateStatus: 'error' }} onBack={jest.fn()} onRetry={onRetry} onRetryToDate={onRetryToDate} />
      </I18nextProvider>,
    )
    expect(view.getByText('Full year')).toBeOnTheScreen()
    expect(view.getByText('Could not load year-to-date figures.')).toBeOnTheScreen()
    await fireEvent.press(view.getByRole('button', { name: 'Retry' }))
    expect(onRetryToDate).toHaveBeenCalledTimes(1)
    expect(onRetry).not.toHaveBeenCalled()
  })

  it('lists each category with its subcategories and annual figures, as web does', async () => {
    const { view } = await renderScreen({ status: 'loaded', year: full, toDate })
    expect(view.getByText('Home')).toBeOnTheScreen()
    expect(view.getByText('Rent')).toBeOnTheScreen()
    expect(view.getAllByLabelText(/^Annual remaining, /).length).toBeGreaterThan(0)
  })

  it('sets the categories with no plan and no spending aside, until they are asked for', async () => {
    const idle = { ...full.categories[0]!, id: 99, name: 'Gifts', budgeted: 0, rolledOver: 0, spent: 0, children: [] }
    const { view } = await renderScreen({ status: 'loaded', year: { ...full, categories: [idle, ...full.categories] }, toDate })
    const aside = within(view.getByTestId('budget-unplanned'))
    expect(aside.getByText('Gifts')).toBeOnTheScreen()
    expect(view.getAllByText('Gifts')).toHaveLength(1)
    await fireEvent.press(aside.getByRole('button'))
    expect(aside.queryByText('Gifts')).toBeNull()
    expect(view.getByText('Gifts')).toBeOnTheScreen()
  })

  it('shows every category when none has a plan', async () => {
    const idle = { ...full.categories[0]!, id: 99, name: 'Gifts', budgeted: 0, rolledOver: 0, spent: 0, children: [] }
    const { view } = await renderScreen({ status: 'loaded', year: { ...full, categories: [idle] }, toDate })
    expect(view.getByText('Gifts')).toBeOnTheScreen()
    expect(view.queryByTestId('budget-unplanned')).toBeNull()
  })

  it('switches to the month view from the View by control and links accounts', async () => {
    const i18n = await initMobileI18n('en')
    const onViewMonth = jest.fn()
    const onManageAccounts = jest.fn()
    const view = await render(<I18nextProvider i18n={i18n}><BudgetYearScreen state={{ status: 'loaded', year: full, toDate }} onBack={jest.fn()} onRetry={jest.fn()} onViewMonth={onViewMonth} onManageAccounts={onManageAccounts} /></I18nextProvider>)
    expect(view.getByRole('tab', { name: 'Year' }).props.accessibilityState.selected).toBe(true)
    await fireEvent.press(view.getByRole('tab', { name: 'Month' }))
    expect(onViewMonth).toHaveBeenCalledTimes(1)
    await fireEvent.press(view.getByRole('button', { name: 'Account linked' }))
    expect(onManageAccounts).toHaveBeenCalledTimes(1)
  })

  it('shows a stale banner after a refresh failure while keeping data visible', async () => {
    const { view } = await renderScreen({ status: 'refresh-error', year: full, toDate })
    expect(view.getByRole('alert')).toHaveTextContent(/previously loaded year/i)
    expect(view.getByText('Year to date')).toBeOnTheScreen()
  })

  it('never renders anything during an access transition', async () => {
    const { view } = await renderScreen({ status: 'access-transition' })
    expect(view.toJSON()).toBeNull()
  })

  it.each(['loading', 'error', 'invalid-response', 'not-found', 'invalid-route'] as const)('handles the %s state', async (status) => {
    const { view } = await renderScreen({ status })
    expect(view.toJSON()).not.toBeNull()
  })

  it('does not offer a dead retry for an invalid route', async () => {
    const { view } = await renderScreen({ status: 'invalid-route' })
    expect(view.queryByRole('button', { name: 'Retry' })).not.toBeOnTheScreen()
    expect(view.getByRole('button', { name: 'Back to budget' })).toBeOnTheScreen()
  })

  it('explains an empty category list without inventing categories', async () => {
    const empty = mapBudgetYear({ ...budgetYearFixture, categories: [] }, fixtureT)
    const { view } = await renderScreen({ status: 'loaded', year: empty, toDate: empty })
    expect(view.getByText('No categories are available for this year')).toBeOnTheScreen()
  })
})
