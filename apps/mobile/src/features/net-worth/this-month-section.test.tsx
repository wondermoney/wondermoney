import { render, within } from '@testing-library/react-native'
import { I18nextProvider } from 'react-i18next'

import { initMobileI18n } from '@/lib/i18n'

import { ThisMonthSection, type BudgetMonthRow } from './home-sections'

const row = (id: number, name: string, month: Pick<BudgetMonthRow, 'year' | 'month' | 'period'>): BudgetMonthRow => ({
  id,
  name,
  href: `/budgets/${id}/${month.year}/${month.month}`,
  onRetry: jest.fn(),
  state: { status: 'loaded', data: { currency: 'EUR', summary: { planned: 500, spent: 20, left: 480, isOverspent: false, overPlanCount: 0 } } },
  ...month,
})
const december25 = { year: 2026, month: 12, period: { firstDay: '2026-11-25', lastDay: '2026-12-24' } }
const january25 = { year: 2027, month: 1, period: { firstDay: '2026-12-25', lastDay: '2027-01-24' } }

const renderSection = async (rows: BudgetMonthRow[], today: string) => {
  const i18n = await initMobileI18n('en')
  return render(
    <I18nextProvider i18n={i18n}>
      <ThisMonthSection locale="en" onNavigate={jest.fn()} onRetry={jest.fn()} state={{ status: 'loaded', data: rows }} today={new Date(today)} />
    </I18nextProvider>,
  )
}

describe('ThisMonthSection', () => {
  it.each([
    ['the day before it ends', '2026-12-23T12:00:00Z', december25, '1 day of December to go'],
    ['on its last day', '2026-12-24T12:00:00Z', december25, 'Last day of December'],
    ['on its first day', '2026-12-25T12:00:00Z', january25, '30 days of January to go'],
  ])('counts the days of a payday budget’s own month %s', async (_label, today, month, expected) => {
    const view = await renderSection([row(5, 'Payday', month)], today)
    expect(view.getAllByText(/to go|Last day/)).toHaveLength(1)
    expect(view.getByText(expected)).toBeOnTheScreen()
  })

  it('says each budget’s own days left when their months differ', async () => {
    const calendar = { year: 2026, month: 12, period: { firstDay: '2026-12-01', lastDay: '2026-12-31' } }
    const view = await renderSection([row(2, 'Household', calendar), row(5, 'Payday', january25)], '2026-12-26T12:00:00Z')
    expect(within(view.getByTestId('home-budget-2')).getByText('5 days of December to go')).toBeOnTheScreen()
    expect(within(view.getByTestId('home-budget-5')).getByText('29 days of January to go')).toBeOnTheScreen()
    expect(view.getAllByText(/to go/)).toHaveLength(2)
  })

  it('counts the calendar month for a server that sends no days', async () => {
    const view = await renderSection([row(2, 'Household', { year: 2028, month: 2, period: null })], '2028-02-27T12:00:00Z')
    expect(view.getByText('2 days of February to go')).toBeOnTheScreen()
  })
})
