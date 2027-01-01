import { act, fireEvent, render, waitFor } from '@testing-library/react-native'
import { I18nextProvider } from 'react-i18next'

import { initMobileI18n } from '@/lib/i18n'

import { BudgetAddCategoryScreen } from './budget-add-category-screen'
import { BudgetCreateScreen } from './budget-create-screen'

const renderI18n = async (node: React.ReactElement, language = 'en') => {
  const i18n = await initMobileI18n(language)
  return render(<I18nextProvider i18n={i18n}>{node}</I18nextProvider>)
}

describe('budget creation screens', () => {
  it('enforces household bounds and reviews adults, dependents, and monthly total before submit', async () => {
    const submit = jest.fn().mockResolvedValue(undefined)
    const view = await renderI18n(<BudgetCreateScreen currency="EUR" pending={false} failure={null} candidates={null} reconciliationFailed={false} onBack={jest.fn()} onSubmit={submit} onCheckAgain={jest.fn()} onCreateAnother={jest.fn()} />)
    expect(view.getByLabelText('Household size: 1')).toBeOnTheScreen()
    expect(view.getByRole('button', { name: '− Household size' }).props.accessibilityState.disabled).toBe(true)
    await act(async () => { fireEvent.press(view.getByRole('button', { name: 'Continue' })) })
    expect(view.getByRole('header', { name: 'From your household, how many dependents do you have?' })).toBeOnTheScreen()
    expect(view.getByRole('button', { name: '+ Dependents' }).props.accessibilityState.disabled).toBe(true)
    await act(async () => { fireEvent.press(view.getByRole('button', { name: 'Continue' })) })
    expect(view.getByRole('header', { name: 'What is your total household income?' })).toBeOnTheScreen()
    await act(async () => { fireEvent.press(view.getByRole('button', { name: 'Continue' })) })
    expect(view.getByRole('header', { name: 'Review budget' })).toBeOnTheScreen()
    await act(async () => { fireEvent.press(view.getByRole('button', { name: 'Previous' })) })
    expect(view.getByRole('header', { name: 'What is your total household income?' })).toBeOnTheScreen()
    await act(async () => { fireEvent.press(view.getByRole('button', { name: 'Continue' })) })
    expect(view.getByText('Adults')).toBeOnTheScreen()
    expect(view.getByText('No income rows will be submitted')).toBeOnTheScreen()
    expect(view.getByLabelText(/Total monthly-equivalent income/)).toBeOnTheScreen()
    await act(async () => { fireEvent.press(view.getByRole('button', { name: 'Create budget' })) })
    expect(submit).toHaveBeenCalledWith({ houseHoldSize: 1, dependentsNum: 0, incomes: [], visibility: 'household' }, expect.anything())
  })

  it('asks who sees the budget on the review, household by default, and creates a personal one when chosen', async () => {
    const i18n = await initMobileI18n('en')
    const submit = jest.fn().mockResolvedValue(undefined)
    const view = await renderI18n(<BudgetCreateScreen currency="EUR" pending={false} failure={null} candidates={null} reconciliationFailed={false} onBack={jest.fn()} onSubmit={submit} onCheckAgain={jest.fn()} onCreateAnother={jest.fn()} />)
    for (let step = 0; step < 3; step += 1) await act(async () => { fireEvent.press(view.getByRole('button', { name: i18n.t('budgetCreate.continue') })) })
    const household = view.getByRole('tab', { name: i18n.t('budgetCreate.visibility.household') })
    const personal = view.getByRole('tab', { name: i18n.t('budgetCreate.visibility.personal') })
    expect(household.props.accessibilityState.selected).toBe(true)
    expect(view.getByText(i18n.t('budgetCreate.visibility.householdDescription'))).toBeOnTheScreen()
    // Chosen once: said before the budget exists, whichever is selected.
    expect(view.getByText("You choose this once: a budget can't switch between household and personal later.")).toBeOnTheScreen()
    await act(async () => { fireEvent.press(personal) })
    expect(view.getByText(i18n.t('budgetCreate.visibility.onceHint'))).toBeOnTheScreen()
    expect(view.getByRole('tab', { name: i18n.t('budgetCreate.visibility.personal') }).props.accessibilityState.selected).toBe(true)
    // The personal explanation names who is left out: everyone else, the household's owner and admins too.
    expect(view.getByText(i18n.t('budgetCreate.visibility.personalDescription'))).toBeOnTheScreen()
    expect(view.queryByText(i18n.t('budgetCreate.visibility.householdDescription'))).not.toBeOnTheScreen()
    await act(async () => { fireEvent.press(view.getByRole('button', { name: i18n.t('budgetCreate.create') })) })
    expect(submit).toHaveBeenCalledWith({ houseHoldSize: 1, dependentsNum: 0, incomes: [], visibility: 'personal' }, expect.anything())
  })

  it('shows which step this is', async () => {
    const view = await renderI18n(<BudgetCreateScreen currency="EUR" pending={false} failure={null} candidates={null} reconciliationFailed={false} onBack={jest.fn()} onSubmit={jest.fn()} onCheckAgain={jest.fn()} onCreateAnother={jest.fn()} />)
    expect(view.getByText('Step 1 of 4')).toBeVisible()
    await act(async () => { fireEvent.press(view.getByRole('button', { name: 'Continue' })) })
    expect(view.getByText('Step 2 of 4')).toBeVisible()
  })

  it('keeps Continue disabled while an income row is invalid and shows the error under its field', async () => {
    const view = await renderI18n(<BudgetCreateScreen currency="EUR" pending={false} failure={null} candidates={null} reconciliationFailed={false} onBack={jest.fn()} onSubmit={jest.fn()} onCheckAgain={jest.fn()} onCreateAnother={jest.fn()} />)
    await act(async () => { fireEvent.press(view.getByRole('button', { name: 'Continue' })) })
    await act(async () => { fireEvent.press(view.getByRole('button', { name: 'Continue' })) })
    await act(async () => { fireEvent.press(view.getByRole('button', { name: 'Add income' })) })
    expect(view.queryByText('Enter a name up to 100 characters.')).not.toBeOnTheScreen()
    expect(view.getByRole('button', { name: 'Continue' })).toBeDisabled()
    await act(async () => { fireEvent.changeText(view.getByLabelText('Amount per occurrence'), '1000') })
    expect(view.getByText('Enter a name up to 100 characters.')).toBeOnTheScreen()
    expect(view.getByRole('button', { name: 'Continue' })).toBeDisabled()
    await act(async () => { fireEvent.press(view.getByRole('button', { name: 'Continue' })) })
    expect(view.getByRole('header', { name: 'What is your total household income?' })).toBeOnTheScreen()
    await act(async () => { fireEvent.changeText(view.getByLabelText('Income name'), 'Salary') })
    expect(view.queryByText('Enter a name up to 100 characters.')).not.toBeOnTheScreen()
    expect(view.getByRole('button', { name: 'Continue' })).toBeEnabled()
  })

  it.each([
    ['en', '1,200', 1200],
    ['pt-PT', '1.200,50', 1200.5],
    ['es', '1.200', 1200],
  ])('reads an income amount in %s: %s is %s', async (language, typed, expected) => {
    const submit = jest.fn().mockResolvedValue(undefined)
    const i18n = await initMobileI18n(language)
    const view = await renderI18n(<BudgetCreateScreen currency="EUR" pending={false} failure={null} candidates={null} reconciliationFailed={false} onBack={jest.fn()} onSubmit={submit} onCheckAgain={jest.fn()} onCreateAnother={jest.fn()} />, language)
    const next = () => view.getByRole('button', { name: i18n.t('budgetCreate.continue') })
    await act(async () => { fireEvent.press(next()) })
    await act(async () => { fireEvent.press(next()) })
    await act(async () => { fireEvent.press(view.getByRole('button', { name: i18n.t('budgetCreate.income.add') })) })
    await act(async () => { fireEvent.changeText(view.getByLabelText(i18n.t('budgetCreate.income.name')), 'Salary') })
    await act(async () => { fireEvent.changeText(view.getByLabelText(i18n.t('budgetCreate.income.amount')), typed) })
    expect(next()).toBeEnabled()
    await act(async () => { fireEvent.press(next()) })
    await act(async () => { fireEvent.press(view.getByRole('button', { name: i18n.t('budgetCreate.create') })) })
    expect(submit).toHaveBeenCalledWith({ houseHoldSize: 1, dependentsNum: 0, incomes: [{ name: 'Salary', amount: expected, isRecurrent: true, recurrency: 'MONTHLY' }], visibility: 'household' }, expect.anything())
  })

  it('keeps Continue disabled for an income amount it cannot read', async () => {
    const view = await renderI18n(<BudgetCreateScreen currency="EUR" pending={false} failure={null} candidates={null} reconciliationFailed={false} onBack={jest.fn()} onSubmit={jest.fn()} onCheckAgain={jest.fn()} onCreateAnother={jest.fn()} />)
    await act(async () => { fireEvent.press(view.getByRole('button', { name: 'Continue' })) })
    await act(async () => { fireEvent.press(view.getByRole('button', { name: 'Continue' })) })
    await act(async () => { fireEvent.press(view.getByRole('button', { name: 'Add income' })) })
    await act(async () => { fireEvent.changeText(view.getByLabelText('Income name'), 'Salary') })
    await act(async () => { fireEvent.changeText(view.getByLabelText('Amount per occurrence'), '1.2.3') })
    expect(view.getByRole('button', { name: 'Continue' })).toBeDisabled()
  })

  it('locks navigation and submit while pending and offers no retry on unknown outcomes', async () => {
    const pending = await renderI18n(<BudgetCreateScreen currency="EUR" pending failure={null} candidates={null} reconciliationFailed={false} onBack={jest.fn()} onSubmit={jest.fn()} onCheckAgain={jest.fn()} onCreateAnother={jest.fn()} />)
    expect(pending.getByRole('button', { name: 'Close' }).props.accessibilityState.disabled).toBe(true)
    pending.unmount()
    const createAnother = jest.fn()
    const unknown = await renderI18n(<BudgetCreateScreen currency="EUR" pending={false} failure="unknown" candidates={[{ id: 9, name: 'Budget' }]} reconciliationFailed={false} onBack={jest.fn()} onSubmit={jest.fn()} onCheckAgain={jest.fn()} onCreateAnother={createAnother} />)
    expect(unknown.getByRole('alert')).toHaveTextContent(/One new budget was found/)
    expect(unknown.queryByRole('button', { name: 'Retry' })).not.toBeOnTheScreen()
    await act(async () => { fireEvent.press(unknown.getByRole('button', { name: 'Create another budget' })) })
    expect(createAnother).toHaveBeenCalled()
  })

  it('retains the reviewed create payload and blocks resubmit while reconciliation is pending', async () => {
    const Harness = () => {
      const React = jest.requireActual<typeof import('react')>('react')
      const Native = jest.requireActual<typeof import('react-native')>('react-native')
      const [unknown, setUnknown] = React.useState(false)
      return <><BudgetCreateScreen currency="EUR" pending={false} failure={unknown ? 'unknown' : null} candidates={null} reconciliationFailed={false} onBack={jest.fn()} onSubmit={jest.fn()} onCheckAgain={jest.fn()} onCreateAnother={jest.fn()} /><Native.Pressable accessibilityRole="button" accessibilityLabel="Set unknown" onPress={() => setUnknown(true)} /></>
    }
    const view = await renderI18n(<Harness />)
    await act(async () => { fireEvent.press(view.getByRole('button', { name: 'Continue' })) })
    await act(async () => { fireEvent.press(view.getByRole('button', { name: 'Continue' })) })
    await waitFor(() => expect(view.getByRole('button', { name: 'Add income' })).toBeOnTheScreen())
    await act(async () => { fireEvent.press(view.getByRole('button', { name: 'Add income' })) })
    await act(async () => { fireEvent.changeText(view.getByLabelText('Income name'), 'Salary') })
    await act(async () => { fireEvent.changeText(view.getByLabelText('Amount per occurrence'), '1200') })
    await act(async () => { fireEvent.press(view.getByRole('button', { name: 'Continue' })) })
    await waitFor(() => expect(view.getByText('Salary')).toBeOnTheScreen())
    await act(async () => { fireEvent.press(view.getByRole('button', { name: 'Set unknown' })) })
    expect(view.getByText('Salary')).toBeOnTheScreen()
    expect(view.getAllByText('€1,200.00')).toHaveLength(2)
    expect(view.getByRole('button', { name: 'Create budget' }).props.accessibilityState.disabled).toBe(true)
  })
})

describe('the currency of the incomes', () => {
  const reviewOf = async (currency: string | null, amount: string, language = 'en') => {
    const i18n = await initMobileI18n(language)
    const view = await renderI18n(<BudgetCreateScreen currency={currency} pending={false} failure={null} candidates={null} reconciliationFailed={false} onBack={jest.fn()} onSubmit={jest.fn()} onCheckAgain={jest.fn()} onCreateAnother={jest.fn()} />, language)
    const press = (key: string) => act(async () => { fireEvent.press(view.getByRole('button', { name: i18n.t(key) })) })
    await press('budgetCreate.continue')
    await press('budgetCreate.continue')
    await press('budgetCreate.income.add')
    const field = view.getByLabelText(i18n.t('budgetCreate.income.amount'))
    const placeholder = String(field.props.placeholder).replaceAll('\u00A0', ' ')
    await act(async () => { fireEvent.changeText(view.getByLabelText(i18n.t('budgetCreate.income.name')), 'Salary') })
    await act(async () => { fireEvent.changeText(field, amount) })
    await press('budgetCreate.continue')
    return { placeholder, view }
  }

  it.each([
    ['JPY', '300,000', '¥0', '¥300,000'],
    ['EUR', '2,500.5', '€0.00', '€2,500.50'],
    ['KWD', '1,250.125', 'KWD 0.000', 'KWD 1,250.125'],
  ])('is %s from the field to the review', async (currency, typed, zero, shown) => {
    const { placeholder, view } = await reviewOf(currency, typed)
    expect(placeholder).toBe(zero)
    // The income itself and the total.
    expect(view.getAllByText(shown)).toHaveLength(2)
    expect(view.getByText(`Monthly · ${shown} monthly equivalent`)).toBeOnTheScreen()
    expect(view.getByLabelText(`Total monthly-equivalent income: ${shown}`)).toBeOnTheScreen()
    if (currency !== 'EUR') expect(view.queryByText(/€/)).toBeNull()
  })

  it('is written as the language writes it', async () => {
    const { placeholder } = await reviewOf('EUR', '100', 'pt-PT')
    expect(placeholder).toBe('0,00 €')
  })

  it('names no currency while it is not known', async () => {
    const { placeholder, view } = await reviewOf(null, '1,250.125')
    expect(placeholder).toBe('0.00')
    expect(view.getAllByText('1,250.125')).toHaveLength(2)
    expect(view.queryByText(/€/)).toBeNull()
  })
})

describe('existing category add screen', () => {
  it.each([
    ['pt-PT', '1.234,56', 1234.56],
    ['es', '1.000', 1000],
    ['en', '1,000', 1000],
  ])('reads the amount in %s: %s is %s', async (language, typed, expected) => {
    const submit = jest.fn().mockResolvedValue(undefined)
    const i18n = await initMobileI18n(language)
    const view = await renderI18n(<BudgetAddCategoryScreen status="ready" categories={[{ id: 12, name: 'Power' }]} currency="EUR" year={2026} pending={false} failure={null} reconciliation={null} onBack={jest.fn()} onRefresh={jest.fn()} onSubmit={submit} onNewAttempt={jest.fn()} />, language)
    await act(async () => { fireEvent.press(view.getByRole('button', { name: new RegExp(`^${i18n.t('transactionCreate.category')},`) })) })
    await act(async () => { fireEvent.press(view.getByRole('radio', { name: 'Power' })) })
    await act(async () => { fireEvent.changeText(view.getByLabelText(i18n.t('budgetAddCategory.amount')), typed) })
    await act(async () => { fireEvent.press(view.getByRole('button', { name: i18n.t('budgetAddCategory.review') })) })
    await act(async () => { fireEvent.press(view.getByRole('button', { name: i18n.t('budgetAddCategory.add') })) })
    expect(submit).toHaveBeenCalledWith({ categoryKey: 12, amountBudgeted: expected, recurrency: 'MONTHLY' })
  })

  it('shows an error instead of reviewing an amount it cannot read', async () => {
    const view = await renderI18n(<BudgetAddCategoryScreen status="ready" categories={[{ id: 12, name: 'Power' }]} currency="EUR" year={2026} pending={false} failure={null} reconciliation={null} onBack={jest.fn()} onRefresh={jest.fn()} onSubmit={jest.fn()} onNewAttempt={jest.fn()} />)
    await act(async () => { fireEvent.press(view.getByRole('button', { name: 'Category, Choose' })) })
    await act(async () => { fireEvent.press(view.getByRole('radio', { name: 'Power' })) })
    await act(async () => { fireEvent.changeText(view.getByLabelText('Amount per occurrence'), '1.2.3') })
    expect(view.getByRole('button', { name: 'Review category' }).props.accessibilityState.disabled).toBe(true)
  })

  it('reviews leaf category, amount, recurrence, and the server current-year 12-month scope', async () => {
    const submit = jest.fn().mockResolvedValue(undefined)
    const view = await renderI18n(<BudgetAddCategoryScreen status="ready" categories={[{ id: 12, name: 'Power' }]} currency="EUR" year={2026} pending={false} failure={null} reconciliation={null} onBack={jest.fn()} onRefresh={jest.fn()} onSubmit={submit} onNewAttempt={jest.fn()} />)
    await act(async () => { fireEvent.press(view.getByRole('button', { name: 'Category, Choose' })) })
    await act(async () => { fireEvent.press(view.getByRole('radio', { name: 'Power' })) })
    await act(async () => { fireEvent.changeText(view.getByLabelText('Amount per occurrence'), '80') })
    await act(async () => { fireEvent.press(view.getByRole('button', { name: 'Review category' })) })
    await waitFor(() => expect(view.getByText(/all 12 months of 2026/)).toBeOnTheScreen())
    expect(view.getByText('€80.00')).toBeOnTheScreen()
    await act(async () => { fireEvent.press(view.getByRole('button', { name: 'Add category' })) })
    expect(submit).toHaveBeenCalledWith({ categoryKey: 12, amountBudgeted: 80, recurrency: 'MONTHLY' })
  })

  it('blocks adding a category that stopped being offered during review', async () => {
    const submit = jest.fn()
    const i18n = await initMobileI18n('en')
    const form = (categories: { id: number; name: string }[]) => (
      <I18nextProvider i18n={i18n}><BudgetAddCategoryScreen status="ready" categories={categories} currency="EUR" year={2026} pending={false} failure={null} reconciliation={null} onBack={jest.fn()} onRefresh={jest.fn()} onSubmit={submit} onNewAttempt={jest.fn()} /></I18nextProvider>
    )
    const view = await render(form([{ id: 12, name: 'Power' }]))
    await fireEvent.press(view.getByRole('button', { name: 'Category, Choose' }))
    await fireEvent.press(view.getByRole('radio', { name: 'Power' }))
    await fireEvent.changeText(view.getByLabelText('Amount per occurrence'), '80')
    await fireEvent.press(view.getByRole('button', { name: 'Review category' }))

    await view.rerender(form([{ id: 14, name: 'Water' }]))
    const add = view.getByRole('button', { name: 'Add category' })
    expect(add).toBeDisabled()
    await fireEvent.press(add)
    expect(submit).not.toHaveBeenCalled()
  })

  it('keeps duplicate-unknown locked with retained review values and outcome-neutral accessible copy', async () => {
    const next = jest.fn()
    const Harness = () => {
      const React = jest.requireActual<typeof import('react')>('react')
      const Native = jest.requireActual<typeof import('react-native')>('react-native')
      const [reconciliation, setReconciliation] = React.useState<'duplicate-unknown' | null>(null)
      return <><BudgetAddCategoryScreen status="ready" categories={[{ id: 12, name: 'Power' }]} currency="EUR" year={2026} pending={false} failure={reconciliation ? 'duplicate' : null} reconciliation={reconciliation} onBack={jest.fn()} onRefresh={jest.fn()} onSubmit={async () => setReconciliation('duplicate-unknown')} onNewAttempt={next} /><Native.Pressable accessibilityRole="button" accessibilityLabel="Inspect retained review" onPress={() => setReconciliation(null)} /></>
    }
    const view = await renderI18n(<Harness />)
    await act(async () => { fireEvent.press(view.getByRole('button', { name: 'Category, Choose' })) })
    await act(async () => { fireEvent.press(view.getByRole('radio', { name: 'Power' })) })
    await act(async () => { fireEvent.changeText(view.getByLabelText('Amount per occurrence'), '80') })
    await act(async () => { fireEvent.press(view.getByRole('button', { name: 'Review category' })) })
    await act(async () => { fireEvent.press(view.getByRole('button', { name: 'Add category' })) })
    const alert = view.getByRole('alert')
    expect(alert).toHaveTextContent("It isn't known whether the category is in the budget. Refresh the month before you try again")
    expect(alert.props.accessibilityLiveRegion).toBe('assertive')
    expect(view.queryByRole('button', { name: 'Retry' })).not.toBeOnTheScreen()
    expect(view.queryByRole('button', { name: 'Start a new attempt' })).not.toBeOnTheScreen()
    expect(view.queryByRole('button', { name: 'Add category' })).not.toBeOnTheScreen()
    expect(view.queryByRole('button', { name: 'Edit' })).not.toBeOnTheScreen()
    expect(next).not.toHaveBeenCalled()
    await act(async () => { fireEvent.press(view.getByRole('button', { name: 'Inspect retained review' })) })
    expect(view.getByText('Power')).toBeOnTheScreen()
    expect(view.getByText('€80.00')).toBeOnTheScreen()
  })

  it('retains the reviewed category payload until absence permits an explicit new attempt', async () => {
    const submit = jest.fn().mockResolvedValue(undefined)
    const Harness = () => {
      const React = jest.requireActual<typeof import('react')>('react')
      const [reconciliation, setReconciliation] = React.useState<'absent' | null>(null)
      return <BudgetAddCategoryScreen status="ready" categories={[{ id: 12, name: 'Power' }]} currency="EUR" year={2026} pending={false} failure={reconciliation ? 'unknown' : null} reconciliation={reconciliation} onBack={jest.fn()} onRefresh={jest.fn()} onSubmit={async (value) => { await submit(value); setReconciliation('absent') }} onNewAttempt={() => setReconciliation(null)} />
    }
    const view = await renderI18n(<Harness />)
    await act(async () => { fireEvent.press(view.getByRole('button', { name: 'Category, Choose' })) })
    await act(async () => { fireEvent.press(view.getByRole('radio', { name: 'Power' })) })
    await act(async () => { fireEvent.changeText(view.getByLabelText('Amount per occurrence'), '80') })
    await act(async () => { fireEvent.press(view.getByRole('button', { name: 'Review category' })) })
    await waitFor(() => expect(view.getByRole('button', { name: 'Add category' })).toBeOnTheScreen())
    await act(async () => { fireEvent.press(view.getByRole('button', { name: 'Add category' })) })
    expect(view.getByRole('alert')).toHaveTextContent(/is not in this month's budget/)
    expect(view.queryByRole('button', { name: 'Add category' })).not.toBeOnTheScreen()
    await act(async () => { fireEvent.press(view.getByRole('button', { name: 'Start a new attempt' })) })
    await waitFor(() => expect(view.getByText('€80.00')).toBeOnTheScreen())
    await act(async () => { fireEvent.press(view.getByRole('button', { name: 'Add category' })) })
    expect(submit).toHaveBeenNthCalledWith(2, { categoryKey: 12, amountBudgeted: 80, recurrency: 'MONTHLY' })
  })

  it('keeps a failed category refresh locked with no new-attempt action', async () => {
    const view = await renderI18n(<BudgetAddCategoryScreen status="ready" categories={[]} currency="EUR" year={2026} pending={false} failure="unknown" reconciliation="refresh-failed" onBack={jest.fn()} onRefresh={jest.fn()} onSubmit={jest.fn()} onNewAttempt={jest.fn()} />)
    await waitFor(() => expect(view.getByRole('alert')).toHaveTextContent(/isn't known whether the category was added/))
    expect(view.queryByRole('button', { name: 'Start a new attempt' })).not.toBeOnTheScreen()
  })
})

describe('what the budget form reports as changed', () => {
  const screen = (props: Partial<React.ComponentProps<typeof BudgetCreateScreen>>) => <BudgetCreateScreen currency="EUR" pending={false} failure={null} candidates={null} reconciliationFailed={false} onBack={jest.fn()} onSubmit={jest.fn()} onCheckAgain={jest.fn()} onCreateAnother={jest.fn()} {...props} />

  it('is nothing for a walk through its steps, and a changed count or income', async () => {
    const onDirtyChange = jest.fn()
    const view = await renderI18n(screen({ onDirtyChange }))
    await fireEvent.press(view.getByRole('button', { name: 'Continue' }))
    await fireEvent.press(view.getByRole('button', { name: 'Continue' }))
    expect(onDirtyChange).toHaveBeenCalledWith(false)
    expect(onDirtyChange).not.toHaveBeenCalledWith(true)
    await fireEvent.press(view.getByRole('button', { name: 'Add income' }))
    expect(onDirtyChange).toHaveBeenLastCalledWith(true)
  })

  it.each([{ failure: 'unknown' as const }, { candidates: [] }, { reconciliationFailed: true }])('is nothing once the budget may be saved: %j', async (after) => {
    const i18n = await initMobileI18n('en')
    const onDirtyChange = jest.fn()
    const view = await renderI18n(screen({ onDirtyChange }))
    await fireEvent.press(view.getByRole('button', { name: '+ Household size' }))
    expect(onDirtyChange).toHaveBeenLastCalledWith(true)
    await view.rerender(<I18nextProvider i18n={i18n}>{screen({ onDirtyChange, ...after })}</I18nextProvider>)
    expect(onDirtyChange).toHaveBeenLastCalledWith(false)
  })
})

it('reports a category form as changed once something is typed, and not while the category may be in the budget', async () => {
  const i18n = await initMobileI18n('en')
  const onDirtyChange = jest.fn()
  const screen = (props: Partial<React.ComponentProps<typeof BudgetAddCategoryScreen>>) => <I18nextProvider i18n={i18n}><BudgetAddCategoryScreen status="ready" categories={[{ id: 12, name: 'Power' }]} currency="EUR" year={2026} pending={false} failure={null} reconciliation={null} onBack={jest.fn()} onDirtyChange={onDirtyChange} onRefresh={jest.fn()} onSubmit={jest.fn()} onNewAttempt={jest.fn()} {...props} /></I18nextProvider>
  const view = await render(screen({ status: 'loading' }))
  await view.rerender(screen({}))
  expect(onDirtyChange).not.toHaveBeenCalledWith(true)
  await fireEvent.changeText(view.getByLabelText(i18n.t('budgetAddCategory.amount')), '80')
  expect(onDirtyChange).toHaveBeenLastCalledWith(true)
  await view.rerender(screen({ failure: 'unknown' }))
  expect(onDirtyChange).toHaveBeenLastCalledWith(false)
  // Read back and not there: what was typed can still be added.
  await view.rerender(screen({ failure: 'unknown', reconciliation: 'absent' }))
  expect(onDirtyChange).toHaveBeenLastCalledWith(true)
  await view.rerender(screen({ failure: 'duplicate', reconciliation: 'committed' }))
  expect(onDirtyChange).toHaveBeenLastCalledWith(false)
})
