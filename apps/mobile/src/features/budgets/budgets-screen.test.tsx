import { fireEvent, render, within } from '@testing-library/react-native'
import { I18nextProvider } from 'react-i18next'
import { Alert, StyleSheet } from 'react-native'

import type { GoalListItemViewModel } from '@/features/goals/goals-view-model'
import { initMobileI18n } from '@/lib/i18n'

import { BudgetMonthScreen } from './budget-month-screen'
import { BudgetYearScreen } from './budget-year-screen'
import { BudgetsScreen } from './budgets-screen'
import { mapBudget, mapBudgetYear } from './budgets-view-model'
import { budgetFixture, budgetYearFixture, childRow, fixtureT, parentRow, rolloverChildRow } from './test-fixtures'

jest.mock('@/features/accounts/use-accounts', () => ({ useAccounts: () => ({ data: { accounts: [], currencyCode: 'EUR' }, isPending: false }) }))

const renderWithI18n = async (node: React.ReactElement, locale = 'en') => {
  const i18n = await initMobileI18n(locale)
  return render(<I18nextProvider i18n={i18n}>{node}</I18nextProvider>)
}

/** Chooses the Alert button at `index` — the row's "…" menu, then the removal scope. */
const pressAlertButtons = (...indexes: number[]) => {
  const spy = jest.spyOn(Alert, 'alert')
  indexes.forEach((index) => spy.mockImplementationOnce((_title, _message, buttons) => { buttons?.[index]?.onPress?.() }))
  return spy
}

describe('budget screens', () => {
  afterEach(() => jest.restoreAllMocks())

  it('titles the month as the locale writes it and shows system categories in its language', async () => {
    const { t } = await initMobileI18n('pt-PT')
    const categories = [{ ...parentRow, parent_category_name: 'DEPENDENTS' }, { ...childRow, parent_category_name: 'DEPENDENTS', child_category_name: 'STREAMING_SERVICES' }]
    const budget = mapBudget({ ...budgetFixture, categories }, t, { year: 2026, month: 11 })
    const view = await renderWithI18n(<BudgetMonthScreen state={{ status: 'loaded', budget, hasPrevious: false, hasNext: false }} onBack={jest.fn()} onRetry={jest.fn()} onPrevious={jest.fn()} onNext={jest.fn()} />, 'pt-PT')
    // No capitalising style on top: "Novembro De 2026" is not how Portuguese writes it.
    expect(StyleSheet.flatten(view.getByText('novembro de 2026').props.style).textTransform).toBeUndefined()
    expect(view.getByText('Dependentes')).toBeTruthy()
    expect(view.getByText('Serviços de streaming')).toBeTruthy()
  })

  it('names the one account of a budget as unnamed when the account has no name', async () => {
    const budget = mapBudget({ ...budgetFixture, accounts: [{ accountKey: 4, accountName: null }] }, fixtureT)
    const view = await renderWithI18n(<BudgetsScreen state={{ status: 'loaded', budgets: [budget] }} onOpenBudget={jest.fn()} onRefresh={jest.fn()} onBack={jest.fn()} onCreateBudget={jest.fn()} />)
    const unnamed = (await initMobileI18n('en')).t('budgetMonth.unnamedAccount')
    expect(view.getByText(new RegExp(unnamed))).toBeOnTheScreen()
  })

  it('lists budgets as flat rows: name, progress and the facts that tell them apart; opens the month', async () => {
    const onOpenBudget = jest.fn()
    const view = await renderWithI18n(<BudgetsScreen state={{ status: 'loaded', budgets: [mapBudget(budgetFixture, fixtureT)] }} onOpenBudget={onOpenBudget} onRefresh={jest.fn()} onBack={jest.fn()} onCreateBudget={jest.fn()} />)
    expect(view.getByRole('header', { name: 'Budgets' })).toBeOnTheScreen()
    expect(view.getByRole('button', { name: 'Create budget' })).toBeOnTheScreen()
    expect(view.queryByText('Name')).not.toBeOnTheScreen()
    expect(view.getByText(/€2,000\.00 a month from Salary/)).toBeOnTheScreen()
    expect(view.getAllByText('120%').length).toBeGreaterThan(0)
    expect(StyleSheet.flatten(view.getByTestId('budget-progress-7').props.style).width).toBe('100%')
    const row = view.getByRole('button', { name: /Household plan.*Planned.*Spent.*Over budget/ })
    expect(view.getByTestId('budget-row')).toBe(row)
    await fireEvent.press(row)
    expect(onOpenBudget).toHaveBeenCalledWith(7, 2026, 7)
  })

  describe('a budget with nothing available this month', () => {
    const show = (spent: number, planned: number, rolledOver: number) => renderWithI18n(<BudgetsScreen state={{ status: 'loaded', budgets: [mapBudget({ ...budgetFixture, categories: [{ ...parentRow, category_amount: spent }, rolloverChildRow(rolledOver, { category_amount: spent, category_budgeted_amount: planned })] }, fixtureT)] }} onOpenBudget={jest.fn()} onRefresh={jest.fn()} onBack={jest.fn()} />)
    type View = Awaited<ReturnType<typeof show>>
    const width = (view: View) => StyleSheet.flatten(view.getByTestId('budget-progress-7').props.style).width

    it.each([40, 0])('says over budget with a full bar when a carried overspend used up the plan (%i spent)', async (spent) => {
      const view = await show(spent, 100, -150)
      expect(view.getByText('Over budget')).toBeOnTheScreen()
      expect(view.queryByText(/Nothing budgeted/)).toBeNull()
      expect(width(view)).toBe('100%')
      expect(view.getByRole('button', { name: /Progress, Over budget, €\d+\.00 over$/ })).toBeOnTheScreen()
    })

    it('leaves the bar empty when a net refund keeps it within the limit', async () => {
      const view = await show(-60, 100, -150)
      expect(view.queryByText(/Over budget|Nothing budgeted/)).toBeNull()
      expect(view.getByText('—')).toBeOnTheScreen()
      expect(width(view)).toBe('0%')
    })

    it('still says nothing is budgeted when there is no plan', async () => {
      const view = await show(20, 0, 0)
      expect(view.getByText(/Nothing budgeted yet/)).toBeOnTheScreen()
      expect(view.queryByTestId('budget-progress-7')).toBeNull()
    })
  })

  it('labels a personal budget and groups the list into household and personal only when both kinds exist', async () => {
    const i18n = await initMobileI18n('en')
    const household = mapBudget(budgetFixture, fixtureT)
    const personal = mapBudget({ ...budgetFixture, budgetKey: 8, name: 'My plan', visibility: 'personal' }, fixtureT)
    const props = { onOpenBudget: jest.fn(), onRefresh: jest.fn(), onBack: jest.fn() }
    const mixed = await renderWithI18n(<BudgetsScreen state={{ status: 'loaded', budgets: [personal, household] }} {...props} />)
    const headings = mixed.getAllByRole('header').map((node) => node.props.children)
    expect(headings).toEqual(expect.arrayContaining([i18n.t('budgetPage.householdBudgets'), i18n.t('budgetPage.personalBudgets')]))
    expect(headings.indexOf(i18n.t('budgetPage.householdBudgets'))).toBeLessThan(headings.indexOf(i18n.t('budgetPage.personalBudgets')))
    // The heading labels the group; each personal row still says so to a screen reader.
    expect(mixed.queryByTestId('budget-personal-8')).not.toBeOnTheScreen()
    expect(mixed.getByRole('button', { name: new RegExp(`^My plan, ${i18n.t('budgets.personal')},`) })).toBeOnTheScreen()
    expect(mixed.getByRole('button', { name: /^Household plan/ }).props.accessibilityLabel).not.toContain(i18n.t('budgets.personal'))
    mixed.unmount()

    const onlyPersonal = await renderWithI18n(<BudgetsScreen state={{ status: 'loaded', budgets: [personal] }} {...props} />)
    expect(onlyPersonal.queryByRole('header', { name: i18n.t('budgetPage.personalBudgets') })).not.toBeOnTheScreen()
    expect(onlyPersonal.getByTestId('budget-personal-8')).toHaveTextContent(i18n.t('budgets.personal'))
    onlyPersonal.unmount()

    const onlyHousehold = await renderWithI18n(<BudgetsScreen state={{ status: 'loaded', budgets: [household] }} {...props} />)
    expect(onlyHousehold.queryByRole('header', { name: i18n.t('budgetPage.householdBudgets') })).not.toBeOnTheScreen()
    expect(onlyHousehold.queryByTestId('budget-personal-7')).not.toBeOnTheScreen()
  })

  it('marks a personal budget in the month and year heads', async () => {
    const i18n = await initMobileI18n('en')
    const personal = await renderWithI18n(<BudgetMonthScreen state={{ status: 'loaded', budget: mapBudget({ ...budgetFixture, visibility: 'personal' }, fixtureT), hasPrevious: false, hasNext: false }} onBack={jest.fn()} onRetry={jest.fn()} onPrevious={jest.fn()} onNext={jest.fn()} />)
    expect(personal.getByText(i18n.t('budgets.personal'))).toBeOnTheScreen()
    personal.unmount()
    const household = await renderWithI18n(<BudgetMonthScreen state={{ status: 'loaded', budget: mapBudget(budgetFixture, fixtureT), hasPrevious: false, hasNext: false }} onBack={jest.fn()} onRetry={jest.fn()} onPrevious={jest.fn()} onNext={jest.fn()} />)
    expect(household.queryByText(i18n.t('budgets.personal'))).not.toBeOnTheScreen()
    household.unmount()
    const year = mapBudgetYear({ ...budgetYearFixture, visibility: 'personal' }, fixtureT)
    const personalYear = await renderWithI18n(<BudgetYearScreen state={{ status: 'loaded', year, toDate: year }} onBack={jest.fn()} onRetry={jest.fn()} />)
    expect(personalYear.getByText(i18n.t('budgets.personal'))).toBeOnTheScreen()
  })

  it('exposes the editor from the list row menu and from month detail with named buttons', async () => {
    const editList = jest.fn()
    pressAlertButtons(0)
    const list = await renderWithI18n(<BudgetsScreen state={{ status: 'loaded', budgets: [mapBudget(budgetFixture, fixtureT)] }} onOpenBudget={jest.fn()} onEditBudget={editList} onRefresh={jest.fn()} onBack={jest.fn()} />)
    await fireEvent.press(list.getByRole('button', { name: 'Actions for Household plan' }))
    expect(editList).toHaveBeenCalledWith(7)
    list.unmount()
    const editMonth = jest.fn()
    const month = await renderWithI18n(<BudgetMonthScreen state={{ status: 'loaded', budget: mapBudget(budgetFixture, fixtureT), hasPrevious: false, hasNext: false }} onBack={jest.fn()} onRetry={jest.fn()} onPrevious={jest.fn()} onNext={jest.fn()} onEdit={editMonth} />)
    await fireEvent.press(month.getByRole('button', { name: 'Edit budget details' }))
    expect(editMonth).toHaveBeenCalled()
  })

  it('provides a guarded creation action in the empty state', async () => {
    const create = jest.fn()
    const view = await renderWithI18n(<BudgetsScreen state={{ status: 'loaded', budgets: [] }} onOpenBudget={jest.fn()} onRefresh={jest.fn()} onBack={jest.fn()} onCreateBudget={create} />)
    expect(view.getByText('Budget with the envelope method')).toBeOnTheScreen()
    await fireEvent.press(view.getByRole('button', { name: 'Create your first budget' }))
    expect(create).toHaveBeenCalledTimes(1)
  })

  it('shows stale data as an alert and exposes a retryable invalid response', async () => {
    const stale = await renderWithI18n(<BudgetsScreen state={{ status: 'refresh-error', budgets: [mapBudget(budgetFixture, fixtureT)] }} onOpenBudget={jest.fn()} onRefresh={jest.fn()} onBack={jest.fn()} />)
    expect(stale.getByRole('alert', { name: /previously loaded budgets/ })).toBeOnTheScreen()
    stale.unmount()
    const invalid = await renderWithI18n(<BudgetsScreen state={{ status: 'invalid-response' }} onOpenBudget={jest.fn()} onRefresh={jest.fn()} onBack={jest.fn()} />)
    expect(invalid.getByRole('header', { name: 'Could not verify budget data' })).toBeOnTheScreen()
    expect(invalid.getByRole('button', { name: 'Retry' })).toBeOnTheScreen()
  })

  it('leads the month with what is left (or over), then spent, planned and over-plan lines', async () => {
    const value = mapBudget(budgetFixture, fixtureT, { year: 2026, month: 7 })
    const view = await renderWithI18n(<BudgetMonthScreen state={{ status: 'loaded', budget: value, hasPrevious: false, hasNext: true }} yearTotals={{ planned: 1200, budgeted: 1200, rolledOver: 0, adjustment: 0, spent: 600 }} onBack={jest.fn()} onRetry={jest.fn()} onPrevious={jest.fn()} onNext={jest.fn()} />)
    expect(view.getByLabelText(/^€20\.00 over plan in July/)).toBeOnTheScreen()
    expect(view.getByTestId('budget-over-plan')).toHaveTextContent('Over plan1 line')
    expect(view.getByRole('button', { name: 'Previous month' }).props.accessibilityState.disabled).toBe(true)
    expect(view.getByRole('button', { name: 'Next month' }).props.accessibilityState.disabled).toBe(false)
    const year = within(view.getByTestId('budget-year-summary'))
    expect(year.getByRole('header', { name: 'All of 2026' })).toBeOnTheScreen()
    expect(year.getByText('50% left')).toBeOnTheScreen()
    expect(year.queryByText(/Carried in|Adjustments/)).toBeNull()
  })

  it('measures the year beside the month with what it carried in and its adjustments', async () => {
    const value = mapBudget(budgetFixture, fixtureT, { year: 2026, month: 7 })
    const view = await renderWithI18n(<BudgetMonthScreen state={{ status: 'loaded', budget: value, hasPrevious: false, hasNext: true }} yearRolloverIncomplete yearTotals={{ planned: 700, budgeted: 600, rolledOver: 400, adjustment: -300, spent: 560 }} onBack={jest.fn()} onRetry={jest.fn()} onPrevious={jest.fn()} onNext={jest.fn()} />)
    const year = within(view.getByTestId('budget-year-summary'))
    expect(year.getByText('20% left')).toBeOnTheScreen()
    expect(year.getByText('€600.00')).toBeOnTheScreen()
    expect(year.getByText('Carried in')).toBeOnTheScreen()
    expect(year.getByText('€400.00')).toBeOnTheScreen()
    expect(year.getByText('Adjustments')).toBeOnTheScreen()
    expect(year.getByText('€140.00')).toBeOnTheScreen()
    expect(year.getByText("Some earlier spending couldn't be converted, so a carried amount may be too high.")).toBeOnTheScreen()
  })

  it('shows every subcategory directly with its figures, recurrence and measure', async () => {
    const value = mapBudget(budgetFixture, fixtureT, { year: 2026, month: 7 })
    const view = await renderWithI18n(<BudgetMonthScreen state={{ status: 'loaded', budget: value, hasPrevious: false, hasNext: true }} onBack={jest.fn()} onRetry={jest.fn()} onPrevious={jest.fn()} onNext={jest.fn()} />)
    expect(view.getByText('Rent')).toBeOnTheScreen()
    expect(view.getAllByText('€120.00 of €100.00')).toHaveLength(2)
    // Monthly is the rule, so it is not said.
    expect(view.queryByText(/12x per year/)).toBeNull()
    expect(view.getAllByText('120%').length).toBeGreaterThan(0)
    expect(view.getAllByText(/-€20\.00/).length).toBeGreaterThan(0)
    expect(view.getByTestId('budget-child-progress-11-over')).toBeOnTheScreen()
  })

  it('shows normalized child planned, remaining, and progress values', async () => {
    const quarterly = {
      ...budgetFixture,
      categories: [
        { ...parentRow, category_amount: 50 },
        { ...childRow, category_budgeted_amount: 120, category_amount: 50, category_recurrency: 'QUARTERLY' as const },
      ],
    }
    const view = await renderWithI18n(<BudgetMonthScreen state={{ status: 'loaded', budget: mapBudget(quarterly, fixtureT), hasPrevious: false, hasNext: false }} onBack={jest.fn()} onRetry={jest.fn()} onPrevious={jest.fn()} onNext={jest.fn()} />)
    expect(view.getByText(/4x per year/)).toBeOnTheScreen()
    expect(view.getAllByText(/€40\.00/).length).toBeGreaterThan(0)
    expect(view.getAllByText(/-€10\.00/).length).toBeGreaterThan(0)
    expect(view.getAllByText('125%').length).toBeGreaterThan(0)
  })

  it('shows what last month carried under each line and measures against it', async () => {
    const carried = { ...budgetFixture, categories: [{ ...parentRow, category_amount: 120 }, rolloverChildRow(40, { category_amount: 120 })] }
    const view = await renderWithI18n(<BudgetMonthScreen state={{ status: 'loaded', budget: mapBudget(carried, fixtureT), hasPrevious: true, hasNext: false }} onBack={jest.fn()} onRetry={jest.fn()} onPrevious={jest.fn()} onNext={jest.fn()} />)
    expect(view.getByTestId('budget-rollover-11')).toHaveTextContent('+€40.00 from last month')
    expect(view.getByTestId('budget-rollover-10')).toHaveTextContent('+€40.00 from last month')
    // The plan is the month's own; what carried in is said beside it and counts in what is left.
    expect(view.getAllByText('€120.00 of €100.00')).toHaveLength(2)
    expect(view.getByLabelText(/^€20\.00 left to spend in July/)).toBeOnTheScreen()

    const overspent = { ...budgetFixture, categories: [{ ...parentRow, category_amount: 0 }, { ...rolloverChildRow(-25, { category_amount: 0 }), category_rollover_incomplete: true }] }
    const second = await renderWithI18n(<BudgetMonthScreen state={{ status: 'loaded', budget: mapBudget(overspent, fixtureT), hasPrevious: true, hasNext: false }} onBack={jest.fn()} onRetry={jest.fn()} onPrevious={jest.fn()} onNext={jest.fn()} />)
    const line = second.getByTestId('budget-rollover-11')
    expect(line).toHaveTextContent(/−€25\.00 overspent last month/)
    expect(line.props.accessibilityLabel).toMatch(/^−€25\.00 overspent last month\. May be too high/)
  })

  it('prints no carried line when nothing rolled over', async () => {
    const view = await renderWithI18n(<BudgetMonthScreen state={{ status: 'loaded', budget: mapBudget(budgetFixture, fixtureT), hasPrevious: false, hasNext: false }} onBack={jest.fn()} onRetry={jest.fn()} onPrevious={jest.fn()} onNext={jest.fn()} />)
    expect(view.queryByTestId('budget-rollover-11')).toBeNull()
    expect(view.queryByText(/from last month/)).toBeNull()
  })

  it('shows the days under the month name when the budget month starts on a later day', async () => {
    const payday = mapBudget({ ...budgetFixture, period: { firstDay: '2026-06-25', lastDay: '2026-07-24' }, periodStartDay: 25 }, fixtureT)
    const view = await renderWithI18n(<BudgetMonthScreen state={{ status: 'loaded', budget: payday, hasPrevious: false, hasNext: false }} onBack={jest.fn()} onRetry={jest.fn()} onPrevious={jest.fn()} onNext={jest.fn()} />)
    expect(view.getByText(/^Jun 25\s–\sJul 24$/u)).toBeOnTheScreen()
    expect(view.getByRole('header', { name: /^Budget period, July 2026, Jun 25\s–\sJul 24$/u })).toBeOnTheScreen()
  })

  it('shows only the month name for a calendar month', async () => {
    const view = await renderWithI18n(<BudgetMonthScreen state={{ status: 'loaded', budget: mapBudget(budgetFixture, fixtureT), hasPrevious: false, hasNext: false }} onBack={jest.fn()} onRetry={jest.fn()} onPrevious={jest.fn()} onNext={jest.fn()} />)
    expect(view.queryByText(/Jul 1\s–\sJul 31/u)).toBeNull()
    expect(view.getByRole('header', { name: 'Budget period, July 2026' })).toBeOnTheScreen()
  })

  it('offers category editing only on child rows, never parent aggregate ids', async () => {
    const save = jest.fn().mockResolvedValue(undefined)
    const value = mapBudget(budgetFixture, fixtureT, { year: 2028, month: 4 })
    const view = await renderWithI18n(<BudgetMonthScreen state={{ status: 'loaded', budget: value, hasPrevious: true, hasNext: true }} categoryPending={false} onSaveCategory={save} onBack={jest.fn()} onRetry={jest.fn()} onPrevious={jest.fn()} onNext={jest.fn()} />)
    expect(view.queryByRole('button', { name: 'Actions for Home' })).not.toBeOnTheScreen()
    const alert = pressAlertButtons(0)
    await fireEvent.press(view.getByRole('button', { name: 'Actions for Rent' }))
    expect(alert.mock.calls[0]?.[2]?.[0]?.text).toBe('Edit Rent budget')
    expect(view.getByLabelText('Amount per occurrence').props.value).toBe('100')
    expect(view.getByText(/raw amount for one occurrence/i)).toBeOnTheScreen()
  })

  it('locks month navigation, back, view switching, metadata editing, and category rows during category save', async () => {
    const view = await renderWithI18n(<BudgetMonthScreen state={{ status: 'loaded', budget: mapBudget(budgetFixture, fixtureT), hasPrevious: true, hasNext: true }} categoryPending onSaveCategory={jest.fn()} onBack={jest.fn()} onRetry={jest.fn()} onPrevious={jest.fn()} onNext={jest.fn()} onEdit={jest.fn()} onManageAccounts={jest.fn()} onAddCategory={jest.fn()} />)
    expect(view.getByRole('button', { name: 'Back' }).props.accessibilityState.disabled).toBe(true)
    expect(view.getByRole('button', { name: 'Previous month' }).props.accessibilityState.disabled).toBe(true)
    expect(view.getByRole('button', { name: 'Next month' }).props.accessibilityState.disabled).toBe(true)
    // Edit and the linked accounts share the title row's overflow menu, locked as a whole.
    expect(view.getByRole('button', { name: 'More actions' }).props.accessibilityState.disabled).toBe(true)
    expect(view.getByTestId('budget-add-category').props.accessibilityState.disabled).toBe(true)
    expect(view.getByRole('button', { name: 'Actions for Rent' }).props.accessibilityState.disabled).toBe(true)
  })

  it('offers linked-account management only when a handler is provided', async () => {
    const value = mapBudget(budgetFixture, fixtureT, { year: 2028, month: 4 })
    const readOnly = await renderWithI18n(<BudgetMonthScreen state={{ status: 'loaded', budget: value, hasPrevious: true, hasNext: true }} onBack={jest.fn()} onRetry={jest.fn()} onPrevious={jest.fn()} onNext={jest.fn()} />)
    expect(readOnly.queryByRole('button', { name: 'Account linked' })).not.toBeOnTheScreen()
    readOnly.unmount()

    const manage = jest.fn()
    const editable = await renderWithI18n(<BudgetMonthScreen state={{ status: 'loaded', budget: value, hasPrevious: true, hasNext: true }} onManageAccounts={manage} onBack={jest.fn()} onRetry={jest.fn()} onPrevious={jest.fn()} onNext={jest.fn()} />)
    await fireEvent.press(editable.getByRole('button', { name: 'Account linked' }))
    expect(manage).toHaveBeenCalledTimes(1)
  })

  it('lists editing and the linked accounts behind one overflow menu when both are offered, and adds a category from the title row', async () => {
    const edit = jest.fn()
    const manage = jest.fn()
    const add = jest.fn()
    const value = mapBudget(budgetFixture, fixtureT, { year: 2028, month: 4 })
    const view = await renderWithI18n(<BudgetMonthScreen state={{ status: 'loaded', budget: value, hasPrevious: true, hasNext: true }} onEdit={edit} onManageAccounts={manage} onAddCategory={add} onBack={jest.fn()} onRetry={jest.fn()} onPrevious={jest.fn()} onNext={jest.fn()} />)
    expect(view.queryByRole('button', { name: 'Edit budget details' })).not.toBeOnTheScreen()
    await fireEvent.press(view.getByRole('button', { name: 'More actions' }))
    await fireEvent.press(view.getByRole('menuitem', { name: 'Edit budget details' }))
    expect(edit).toHaveBeenCalledTimes(1)
    await fireEvent.press(view.getByRole('button', { name: 'More actions' }))
    await fireEvent.press(view.getByRole('menuitem', { name: 'Account linked' }))
    expect(manage).toHaveBeenCalledTimes(1)
    await fireEvent.press(view.getByRole('button', { name: 'Add existing category' }))
    expect(add).toHaveBeenCalledTimes(1)
  })

  it('offers a viewer the current linked accounts without a prompt to link on an empty month', async () => {
    const value = mapBudget({ ...budgetFixture, accounts: [] }, fixtureT, { year: 2028, month: 4 })
    const view = await renderWithI18n(<BudgetMonthScreen state={{ status: 'loaded', budget: value, hasPrevious: true, hasNext: true }} accountsReadOnly onManageAccounts={jest.fn()} onBack={jest.fn()} onRetry={jest.fn()} onPrevious={jest.fn()} onNext={jest.fn()} />)
    expect(view.getByRole('button', { name: 'Linked accounts' })).toBeOnTheScreen()
    expect(view.queryByRole('button', { name: 'Link account' })).toBeNull()
  })

  it('says "Link account" when no account feeds the budget', async () => {
    const value = mapBudget({ ...budgetFixture, accounts: [] }, fixtureT, { year: 2028, month: 4 })
    const view = await renderWithI18n(<BudgetMonthScreen state={{ status: 'loaded', budget: value, hasPrevious: true, hasNext: true }} onManageAccounts={jest.fn()} onBack={jest.fn()} onRetry={jest.fn()} onPrevious={jest.fn()} onNext={jest.fn()} />)
    expect(view.getByRole('button', { name: 'Link account' })).toBeOnTheScreen()
  })

  it('offers the Month | Year control only when a year handler is provided', async () => {
    const value = mapBudget(budgetFixture, fixtureT, { year: 2028, month: 4 })
    const readOnly = await renderWithI18n(<BudgetMonthScreen state={{ status: 'loaded', budget: value, hasPrevious: true, hasNext: true }} onBack={jest.fn()} onRetry={jest.fn()} onPrevious={jest.fn()} onNext={jest.fn()} />)
    expect(readOnly.queryByRole('tab', { name: 'Year' })).not.toBeOnTheScreen()
    readOnly.unmount()

    const viewYear = jest.fn()
    const withYear = await renderWithI18n(<BudgetMonthScreen state={{ status: 'loaded', budget: value, hasPrevious: true, hasNext: true }} onViewYear={viewYear} onBack={jest.fn()} onRetry={jest.fn()} onPrevious={jest.fn()} onNext={jest.fn()} />)
    expect(withYear.getByRole('tab', { name: 'Month' }).props.accessibilityState.selected).toBe(true)
    await fireEvent.press(withYear.getByRole('tab', { name: 'Month' }))
    expect(viewYear).not.toHaveBeenCalled()
    await fireEvent.press(withYear.getByRole('tab', { name: 'Year' }))
    expect(viewYear).toHaveBeenCalledTimes(1)
  })

  it('sets categories with no plan aside, and puts them back in the list on request', async () => {
    const empty = { ...parentRow, category_key: 20, parent_category_name: 'Travel', category_amount: 0, category_budgeted_amount: 0 }
    const value = mapBudget({ ...budgetFixture, categories: [...budgetFixture.categories, empty] }, fixtureT)
    const view = await renderWithI18n(<BudgetMonthScreen state={{ status: 'loaded', budget: value, hasPrevious: false, hasNext: false }} onBack={jest.fn()} onRetry={jest.fn()} onPrevious={jest.fn()} onNext={jest.fn()} />)
    expect(view.getByText('1 category, nothing spent')).toBeOnTheScreen()
    expect(view.queryByText('€0.00 of €0.00')).toBeNull()
    await fireEvent.press(view.getByRole('button', { name: 'Show in the table' }))
    expect(view.getByText('€0.00 of €0.00')).toBeOnTheScreen()
    expect(view.getByRole('button', { name: 'Hide from the table' })).toBeOnTheScreen()
  })

  it('leads the overview with the month of every budget, the lines to watch and the goals', async () => {
    const onOpenBudget = jest.fn()
    const onOpenGoal = jest.fn()
    const goal = { goalId: 3, name: 'Emergency fund', currencyCode: 'EUR', effectiveStatus: 'behind', monthlyShortfall: 50, availableAmount: 200, targetAmount: 1000, meterPercentage: 20 } as GoalListItemViewModel
    const second = mapBudget({ ...budgetFixture, budgetKey: 8, name: 'Holidays', accounts: [{ accountKey: 5, accountName: null }], categories: [{ ...parentRow, category_amount: 10 }, { ...childRow, category_amount: 10 }] }, fixtureT)
    const props = { onOpenBudget, onRefresh: jest.fn(), onBack: jest.fn(), goals: [goal], onOpenGoal, onOpenGoals: jest.fn() }
    const view = await renderWithI18n(<BudgetsScreen state={{ status: 'loaded', budgets: [mapBudget(budgetFixture, fixtureT), second] }} {...props} />)
    // 200 planned, 130 spent.
    expect(view.getByLabelText(/^€70\.00 left to spend in July/)).toBeOnTheScreen()
    await fireEvent.press(within(view.getByTestId('budgets-near-limit')).getByRole('button', { name: 'Rent, Household plan, €20.00 over, 120%' }))
    expect(onOpenBudget).toHaveBeenCalledWith(7, 2026, 7)
    await fireEvent.press(view.getByRole('button', { name: 'Emergency fund, Behind, €50.00 short this month, €200.00 of €1,000.00' }))
    expect(onOpenGoal).toHaveBeenCalledWith(3)
    view.unmount()

    // Two budgets on one account would count its spending twice: no total.
    const shared = await renderWithI18n(<BudgetsScreen state={{ status: 'loaded', budgets: [mapBudget(budgetFixture, fixtureT), { ...second, accounts: [{ id: 4, name: null }] }] }} {...props} goals={[]} />)
    expect(shared.queryByTestId('budget-lead')).toBeNull()
    expect(shared.queryByTestId('budget-goals')).toBeNull()
  })

  it('says the payment of a debt that never ends is too low, and an amount only when one is missing', async () => {
    const goal = { goalId: 3, name: 'Card', currencyCode: 'EUR', effectiveStatus: 'behind', isDebt: true, payoff: { paysOff: false, payoffDate: null }, monthlyShortfall: null, availableAmount: 0, targetAmount: 1000, meterPercentage: 0 } as unknown as GoalListItemViewModel
    const props = { state: { status: 'loaded' as const, budgets: [mapBudget(budgetFixture, fixtureT)] }, onOpenBudget: jest.fn(), onRefresh: jest.fn(), onBack: jest.fn(), onOpenGoal: jest.fn(), onOpenGoals: jest.fn() }
    const view = await renderWithI18n(<BudgetsScreen {...props} goals={[goal, { ...goal, goalId: 4, name: 'Loan', monthlyShortfall: 50 }]} />)
    expect(view.getByRole('button', { name: 'Card, Payment too low, €0.00 of €1,000.00' })).toBeOnTheScreen()
    expect(view.getByRole('button', { name: 'Loan, Payment too low, €50.00 short this month, €0.00 of €1,000.00' })).toBeOnTheScreen()
  })

  it('does not show a dead retry for an invalid route', async () => {
    const view = await renderWithI18n(<BudgetMonthScreen state={{ status: 'invalid-route' }} onBack={jest.fn()} onRetry={jest.fn()} onPrevious={jest.fn()} onNext={jest.fn()} />)
    expect(view.queryByRole('button', { name: 'Retry' })).not.toBeOnTheScreen()
    expect(view.getByRole('button', { name: 'Back to Budgets' })).toBeOnTheScreen()
  })

  describe('category removal', () => {
    it('does not offer removal when no handler is provided', async () => {
      const value = mapBudget(budgetFixture, fixtureT, { year: 2028, month: 4 })
      const view = await renderWithI18n(<BudgetMonthScreen state={{ status: 'loaded', budget: value, hasPrevious: true, hasNext: true }} onBack={jest.fn()} onRetry={jest.fn()} onPrevious={jest.fn()} onNext={jest.fn()} />)
      expect(view.queryByRole('button', { name: 'Actions for Rent' })).not.toBeOnTheScreen()
    })

    it('removes for this month only when that scope is chosen', async () => {
      const remove = jest.fn().mockResolvedValue(undefined)
      const value = mapBudget(budgetFixture, fixtureT, { year: 2028, month: 4 })
      const view = await renderWithI18n(<BudgetMonthScreen state={{ status: 'loaded', budget: value, hasPrevious: true, hasNext: true }} onRemoveCategory={remove} onBack={jest.fn()} onRetry={jest.fn()} onPrevious={jest.fn()} onNext={jest.fn()} />)
      const alert = pressAlertButtons(0, 1)
      await fireEvent.press(view.getByRole('button', { name: 'Actions for Rent' }))
      expect(alert.mock.calls[0]?.[2]?.[0]?.text).toBe('Remove Rent')
      expect(remove).toHaveBeenCalledWith(11, 'month')
    })

    it('removes going forward when that scope is chosen', async () => {
      const remove = jest.fn().mockResolvedValue(undefined)
      const value = mapBudget(budgetFixture, fixtureT, { year: 2028, month: 4 })
      const view = await renderWithI18n(<BudgetMonthScreen state={{ status: 'loaded', budget: value, hasPrevious: true, hasNext: true }} onRemoveCategory={remove} onBack={jest.fn()} onRetry={jest.fn()} onPrevious={jest.fn()} onNext={jest.fn()} />)
      pressAlertButtons(0, 2)
      await fireEvent.press(view.getByRole('button', { name: 'Actions for Rent' }))
      expect(remove).toHaveBeenCalledWith(11, 'forward')
    })

    it('does not remove when the confirmation is cancelled', async () => {
      const remove = jest.fn().mockResolvedValue(undefined)
      const value = mapBudget(budgetFixture, fixtureT, { year: 2028, month: 4 })
      const view = await renderWithI18n(<BudgetMonthScreen state={{ status: 'loaded', budget: value, hasPrevious: true, hasNext: true }} onRemoveCategory={remove} onBack={jest.fn()} onRetry={jest.fn()} onPrevious={jest.fn()} onNext={jest.fn()} />)
      pressAlertButtons(0, 0)
      await fireEvent.press(view.getByRole('button', { name: 'Actions for Rent' }))
      expect(remove).not.toHaveBeenCalled()
    })

    it('shows a scoped failure message for a rejected removal, without disturbing edit', async () => {
      const remove = jest.fn().mockRejectedValue(new Error('boom'))
      const value = mapBudget(budgetFixture, fixtureT, { year: 2028, month: 4 })
      const view = await renderWithI18n(<BudgetMonthScreen state={{ status: 'loaded', budget: value, hasPrevious: true, hasNext: true }} onRemoveCategory={remove} onSaveCategory={jest.fn()} onBack={jest.fn()} onRetry={jest.fn()} onPrevious={jest.fn()} onNext={jest.fn()} />)
      pressAlertButtons(1, 1)
      await fireEvent.press(view.getByRole('button', { name: 'Actions for Rent' }))
      expect(await view.findByRole('alert')).toHaveTextContent(/could not be removed/i)
      expect(view.getByRole('button', { name: 'Actions for Rent' })).toBeOnTheScreen()
    })
  })
})
