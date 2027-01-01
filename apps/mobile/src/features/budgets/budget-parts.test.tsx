import { render } from '@testing-library/react-native'
import { I18nextProvider } from 'react-i18next'

import { foundationResources, initMobileI18n } from '@/lib/i18n'

import { BudgetLine, BudgetOverviewTable, MonthNavigator } from './budget-parts'

const line = (planned: number, spent: number) => ({
  id: 1, name: 'Food', icon: '', bgColor: null, textColor: null,
  planned, budgeted: planned, spent, remaining: planned - spent, overspent: spent > planned,
  rolledOver: 0, adjustment: 0, rolloverIncomplete: false,
}) as unknown as Parameters<typeof BudgetLine>[0]['category']

const renderLine = async (planned: number, spent: number) => {
  const i18n = await initMobileI18n('en')
  return render(<I18nextProvider i18n={i18n}><BudgetLine category={line(planned, spent)} currency="EUR" locale="en" view="month" /></I18nextProvider>)
}
const renderOverview = async (budgeted: number, spent: number) => {
  const i18n = await initMobileI18n('en')
  const totals = { ...line(budgeted, spent), progressPercentage: null, meterPercentage: 0 }
  return render(<I18nextProvider i18n={i18n}><BudgetOverviewTable carriedFrom={2025} currency="EUR" locale="en" rows={[{ name: 'Month', totals }]} /></I18nextProvider>)
}

describe('a line\'s adjustment', () => {
  it.each([[400, '+€400.00 adjustment'], [-30, '−€30.00 adjustment']])('says %s on a line of its own beside the carry', async (adjustment, text) => {
    const i18n = await initMobileI18n('en')
    const category = { ...line(100, 40), adjustment, rolledOver: 40 }
    const view = await render(<I18nextProvider i18n={i18n}><BudgetLine category={category} currency="EUR" locale="en" view="month" /></I18nextProvider>)
    expect(view.getByText(text)).toBeOnTheScreen()
    expect(view.getByText('+€40.00 from last month')).toBeOnTheScreen()
  })

  it('has no line without one', async () => {
    expect((await renderLine(100, 40)).queryByText(/adjustment/)).toBeNull()
  })
})

describe('budget percentages', () => {
  it('shows a line’s spending as a share of its plan, a real 0% included', async () => {
    expect((await renderLine(100, 40)).getByText('40%')).toBeOnTheScreen()
    expect((await renderLine(100, 0)).getByText('0%')).toBeOnTheScreen()
  })

  it.each([[0, 0], [0, 40], [-50, 40], [0.1 + 0.2 - 0.3, 40]])('shows no share of a plan of %s', async (planned, spent) => {
    const view = await renderLine(planned, spent)
    expect(view.queryByText(/%/)).toBeNull()
    expect(view.getByText('—')).toBeOnTheScreen()
  })

  it('shows what is left with its share, or alone when the plan is zero or less', async () => {
    expect((await renderOverview(100, 40)).getByText('(60%)')).toBeOnTheScreen()
    for (const budgeted of [0, -50]) {
      expect((await renderOverview(budgeted, 40)).queryByText(/\d%\)/)).toBeNull()
    }
  })
})

describe('BudgetOverviewTable', () => {
  it.each(Object.keys(foundationResources))('heads its amounts with words that fit a narrow column (%s)', async (language) => {
    const i18n = await initMobileI18n(language)
    // About 74pt on a 360pt phone: ten letters of the table's size run past it and break inside the word.
    const words = ['spent', 'budgeted', 'remaining'].flatMap((heading) => i18n.t(`budgetMonth.${heading}`).split(' '))
    expect(words.filter((word) => word.length > 9)).toEqual([])
  })
})

describe('MonthNavigator', () => {
  it('shows every day of a month that starts late, on a second line where one is too narrow', async () => {
    const i18n = await initMobileI18n('en')
    const view = await render(<I18nextProvider i18n={i18n}><MonthNavigator nextDisabled={false} onNext={jest.fn()} onPrevious={jest.fn()} period="January 2027" previousDisabled={false} range="Dec 25, 2026 – Jan 24, 2027" /></I18nextProvider>)
    expect(view.getByText('Dec 25, 2026 – Jan 24, 2027').props.numberOfLines).toBeUndefined()
  })
})
