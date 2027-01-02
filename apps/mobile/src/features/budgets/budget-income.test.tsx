import { fireEvent, render, waitFor, within } from '@testing-library/react-native'
import { I18nextProvider } from 'react-i18next'
import { Alert } from 'react-native'

import { ApiError } from '@/lib/api/errors'
import { initMobileI18n } from '@/lib/i18n'

import { BudgetIncomeScreen } from './budget-income-screen'
import { BudgetIncomeSection, OverIncomeWarning } from './budget-income-section'
import type { BudgetIncomeViewModel } from './budgets-view-model'

const salary: BudgetIncomeViewModel = { id: 4, name: 'Salary', amount: 2000, recurrence: 'MONTHLY' }
// 2,200 once a year, as the budget keeps it.
const allowance: BudgetIncomeViewModel = { id: 5, name: 'Allowance', amount: 183.33, recurrence: 'ANNUALLY' }

const renderWithI18n = async (node: React.ReactElement, locale = 'en') => {
  const i18n = await initMobileI18n(locale)
  return render(<I18nextProvider i18n={i18n}>{node}</I18nextProvider>)
}

const renderScreen = async (income: BudgetIncomeViewModel | null, overrides: Partial<React.ComponentProps<typeof BudgetIncomeScreen>> = {}, locale = 'en') => {
  const props: React.ComponentProps<typeof BudgetIncomeScreen> = {
    state: { status: 'ready', income, currency: 'EUR', budgetMonth: 202612 },
    pending: false,
    onBack: jest.fn(),
    onRetry: jest.fn(),
    onSave: jest.fn().mockResolvedValue(undefined),
    isSaved: jest.fn().mockResolvedValue(false),
    onDelete: jest.fn().mockResolvedValue(undefined),
    ...overrides,
  }
  return { props, view: await renderWithI18n(<BudgetIncomeScreen {...props} />, locale) }
}

describe('a budget month and its income', () => {
  const plan = { currency: 'EUR', goals: null, locale: 'en' }

  it('warns by how much the plan passes the income, and only then', async () => {
    const over = await renderWithI18n(<OverIncomeWarning {...plan} incomes={[salary]} planned={2150} />)
    expect(over.getByText("You've planned €150.00 a month more than your income.")).toBeTruthy()
    for (const incomes of [[salary, allowance], []]) {
      const view = await renderWithI18n(<OverIncomeWarning {...plan} incomes={incomes} planned={2150} />)
      expect(view.queryByTestId('budget-over-income')).toBeNull()
    }
  })

  it('takes what the budget counts for goals off what is left to plan, on its own line', async () => {
    const goals = { amount: 300, unconvertedCurrencies: [], unconvertedGoals: 0 }
    const view = await renderWithI18n(<><OverIncomeWarning {...plan} goals={goals} incomes={[salary]} planned={1500} /><BudgetIncomeSection {...plan} goals={goals} incomes={[salary]} planned={1500} /></>)
    expect(within(view.getByTestId('budget-goal-contributions')).getByText('€300.00')).toBeTruthy()
    expect(view.getByText('€200.00')).toBeTruthy()
    expect(view.queryByTestId('budget-over-income')).toBeNull()

    const over = await renderWithI18n(<OverIncomeWarning {...plan} goals={{ ...goals, amount: 650 }} incomes={[salary]} planned={1500} />)
    expect(over.getByText(/goals.*€150\.00/)).toBeTruthy()
  })

  it('says which goals no exchange rate reaches, and has no line in a budget that counts none', async () => {
    const missing = await renderWithI18n(<BudgetIncomeSection {...plan} goals={{ amount: 0, unconvertedCurrencies: ['CHF'], unconvertedGoals: 1 }} incomes={[salary]} planned={1500} />)
    expect(missing.getByText(/1 goal in CHF/)).toBeTruthy()
    expect(missing.getByTestId('budget-goal-contributions')).toBeTruthy()

    const none = await renderWithI18n(<BudgetIncomeSection {...plan} incomes={[salary]} planned={1500} />)
    expect(none.queryByTestId('budget-goal-contributions')).toBeNull()
  })

  it('opens an income, or a new one', async () => {
    const open = jest.fn()
    const view = await renderWithI18n(<BudgetIncomeSection {...plan} incomes={[salary, allowance]} onOpenIncome={open} planned={1500} />)
    await fireEvent.press(view.getByLabelText('Allowance, €2,200.00, yearly, €183.33 a month'))
    await fireEvent.press(view.getByRole('button', { name: 'Add income' }))
    expect(open.mock.calls).toEqual([[5], [null]])
  })

  it('keeps the capital of German nouns in how often an income comes', async () => {
    const twice: BudgetIncomeViewModel = { id: 6, name: 'Weihnachtsgeld', amount: 100, recurrence: 'BI_ANNUALLY' }
    const view = await renderWithI18n(<BudgetIncomeSection currency="EUR" goals={null} incomes={[twice]} locale="de" onOpenIncome={jest.fn()} planned={50} />, 'de')
    expect(view.getByText(/^600,00\s€, zweimal im Jahr$/)).toBeTruthy()
    expect(view.getByLabelText(/, zweimal im Jahr, /)).toBeTruthy()
  })

  it('has nothing to press for a viewer', async () => {
    const view = await renderWithI18n(<BudgetIncomeSection {...plan} incomes={[salary]} planned={1500} />)
    expect(view.queryAllByRole('button')).toEqual([])
  })
})

describe('the income editor', () => {
  afterEach(() => jest.restoreAllMocks())

  it('reopens a refund in full and keeps its month when editing it', async () => {
    const { props, view } = await renderScreen({ ...salary, name: 'Refund', amount: 1200, oneTimeMonth: 202612 })
    expect(view.getByText('One-time')).toBeTruthy()
    expect(view.getByLabelText('Amount per occurrence')).toHaveDisplayValue('1200')
    await fireEvent.changeText(view.getByLabelText('Amount per occurrence'), '1200.05')
    await fireEvent.press(view.getByRole('button', { name: 'Save income' }))
    const pay = { amount: 1200.05, oneTimeMonth: 202612, isRecurrent: false, recurrency: 'ONE_TIME' }
    expect(props.onSave).toHaveBeenCalledWith({ name: 'Refund', ...pay }, pay)
  })

  it('edits a yearly income by its payment and saves the monthly equivalent', async () => {
    const { props, view } = await renderScreen(allowance)
    expect(view.getByLabelText('Amount per occurrence')).toHaveDisplayValue('2200')
    await fireEvent.changeText(view.getByLabelText('Amount per occurrence'), '1200')
    await fireEvent.press(view.getByRole('button', { name: 'Save income' }))
    expect(props.onSave).toHaveBeenCalledWith({ name: 'Allowance', amount: 100, isRecurrent: true, recurrency: 'ANNUALLY' }, { amount: 100, isRecurrent: true, recurrency: 'ANNUALLY' })
  })

  it('names only what was changed, and after an unanswered save what was put back', async () => {
    const onSave = jest.fn().mockRejectedValueOnce(new ApiError('network')).mockResolvedValue(undefined)
    const { view } = await renderScreen(allowance, { onSave })
    const save = () => fireEvent.press(view.getByRole('button', { name: 'Save income' }))
    await fireEvent.changeText(view.getByLabelText('Income name'), 'Allowances')
    await save()
    await fireEvent.changeText(view.getByLabelText('Income name'), 'Allowance')
    await save()
    expect(onSave.mock.calls.map(([, changes]) => changes)).toEqual([{ name: 'Allowances' }, { name: 'Allowance' }])
  })

  it('reads the amount in the language of the app', async () => {
    const { props, view } = await renderScreen(null, {}, 'pt-PT')
    await fireEvent.changeText(view.getByLabelText('Nome do rendimento'), 'Salário')
    await fireEvent.changeText(view.getByLabelText('Montante por ocorrência'), '1.234,56')
    await fireEvent.press(view.getByRole('button', { name: 'Guardar rendimento' }))
    expect(props.onSave).toHaveBeenCalledWith({ name: 'Salário', amount: 1234.56, isRecurrent: true, recurrency: 'MONTHLY' })
  })

  it('refuses a zero amount', async () => {
    const { props, view } = await renderScreen(salary)
    await fireEvent.changeText(view.getByLabelText('Amount per occurrence'), '0')
    expect(view.getByText('Enter an amount above 0.')).toBeTruthy()
    await fireEvent.press(view.getByRole('button', { name: 'Save income' }))
    expect(props.onSave).not.toHaveBeenCalled()
  })

  it('says so and keeps what was typed when saving fails', async () => {
    const { view } = await renderScreen(salary, { onSave: jest.fn().mockRejectedValue(new ApiError('http', 404)) })
    await fireEvent.changeText(view.getByLabelText('Amount per occurrence'), '1800')
    await fireEvent.press(view.getByRole('button', { name: 'Save income' }))
    await waitFor(() => expect(view.getByText('This income is no longer in the budget.')).toBeTruthy())
    expect(view.getByLabelText('Amount per occurrence')).toHaveDisplayValue('1800')
  })

  it('adds no second income before the budget was read, and changes one again without asking', async () => {
    const onSave = jest.fn().mockRejectedValue(new ApiError('network'))
    const { props, view } = await renderScreen(null, { onSave })
    await fireEvent.changeText(view.getByLabelText('Income name'), 'Rent')
    await fireEvent.changeText(view.getByLabelText('Amount per occurrence'), '300')
    const save = (from: typeof view) => fireEvent.press(from.getByRole('button', { name: 'Save income' }))
    await save(view)
    await save(view)
    expect(onSave).toHaveBeenCalledTimes(1)
    await fireEvent.press(await view.findByRole('button', { name: 'Check now' }))
    expect(await view.findByText("We didn't find it")).toBeTruthy()
    expect(props.isSaved).toHaveBeenCalledWith(expect.objectContaining({ name: 'Rent' }))
    await save(view)
    expect(onSave).toHaveBeenCalledTimes(2)
    await view.unmount()

    const edit = await renderScreen(salary, { onSave })
    await fireEvent.changeText(edit.view.getByLabelText('Amount per occurrence'), '1800')
    await save(edit.view)
    await save(edit.view)
    expect(onSave).toHaveBeenCalledTimes(4)
  })

  it('deletes only once confirmed, and never offers it for a new income', async () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined)
    const { props, view } = await renderScreen(salary)
    await fireEvent.press(view.getByRole('button', { name: 'Delete income' }))
    expect(props.onDelete).not.toHaveBeenCalled()
    alert.mock.calls[0][2]?.[1]?.onPress?.()
    await waitFor(() => expect(props.onDelete).toHaveBeenCalledTimes(1))

    const adding = await renderScreen(null)
    expect(adding.view.queryByRole('button', { name: 'Delete income' })).toBeNull()
  })
})

it('reports a new income as changed once something is typed, and not while it may already be saved', async () => {
  const onDirtyChange = jest.fn()
  const { view } = await renderScreen(null, { onDirtyChange, onSave: jest.fn().mockRejectedValue(new ApiError('network')) })
  expect(onDirtyChange).not.toHaveBeenCalledWith(true)
  await fireEvent.changeText(view.getByLabelText('Income name'), 'Rent')
  expect(onDirtyChange).toHaveBeenLastCalledWith(true)
  await fireEvent.changeText(view.getByLabelText('Income name'), '')
  expect(onDirtyChange).toHaveBeenLastCalledWith(false)
  await fireEvent.changeText(view.getByLabelText('Income name'), 'Rent')
  await fireEvent.changeText(view.getByLabelText('Amount per occurrence'), '300')
  expect(onDirtyChange).toHaveBeenLastCalledWith(true)
  await fireEvent.press(view.getByRole('button', { name: 'Save income' }))
  await waitFor(() => expect(view.getByText("We couldn't confirm the save")).toBeTruthy())
  expect(onDirtyChange).toHaveBeenLastCalledWith(false)
  await fireEvent.changeText(view.getByLabelText('Amount per occurrence'), '350')
  expect(onDirtyChange).toHaveBeenLastCalledWith(true)
})
