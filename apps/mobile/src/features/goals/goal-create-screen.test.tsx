import { fireEvent, render } from '@testing-library/react-native'
import { I18nextProvider } from 'react-i18next'

import { initMobileI18n } from '@/lib/i18n'

import { GoalCreateScreen, type GoalCreateScreenProps } from './goal-create-screen'
import type { GoalCreateWrite } from './goals-contract'

const baseProps: GoalCreateScreenProps = {
  currencyCode: 'EUR',
  pending: false,
  failure: null,
  unknownPayload: null,
  refreshingGoals: false,
  goalsRefreshFailed: false,
  confirmedGoalId: null,
  detailState: 'idle',
  onBack: jest.fn(),
  onSubmit: jest.fn(async () => undefined),
  onRefreshGoals: jest.fn(async () => undefined),
  onRetryDetails: jest.fn(async () => undefined),
}

async function renderScreen(props: Partial<GoalCreateScreenProps> = {}, locale = 'en') {
  const i18n = await initMobileI18n(locale)
  return render(<I18nextProvider i18n={i18n}><GoalCreateScreen {...baseProps} {...props} /></I18nextProvider>)
}

describe('GoalCreateScreen', () => {
  beforeEach(() => jest.clearAllMocks())

  it('keeps Review disabled until the required fields are filled and shows errors only for wrong input', async () => {
    const submit = jest.fn<Promise<void>, [GoalCreateWrite]>(async () => undefined)
    const view = await renderScreen({ onSubmit: submit })
    expect(view.getByRole('button', { name: 'Review goal' })).toBeDisabled()
    expect(view.queryByText('Enter a name up to 100 characters.')).not.toBeOnTheScreen()
    await fireEvent.changeText(view.getByLabelText('Goal name'), '   ')
    expect(view.getByText('Enter a name up to 100 characters.')).toBeOnTheScreen()
    await fireEvent.changeText(view.getByLabelText('Target amount'), '1.2.3')
    expect(view.getByText('Enter an amount above zero. The smallest unit is €0.01.')).toBeOnTheScreen()
    await fireEvent.changeText(view.getByLabelText('Goal name'), 'Home reserve')
    expect(view.queryByText('Enter a name up to 100 characters.')).not.toBeOnTheScreen()
    expect(view.getByRole('button', { name: 'Review goal' })).toBeDisabled()
    await fireEvent.changeText(view.getByLabelText('Target amount'), '100')
    expect(view.getByRole('button', { name: 'Review goal' })).toBeEnabled()
    expect(submit).not.toHaveBeenCalled()
  })

  it('flags an unparsable optional monthly amount even though it would otherwise be omitted', async () => {
    const view = await renderScreen()
    await fireEvent.changeText(view.getByLabelText('Goal name'), 'Home reserve')
    await fireEvent.changeText(view.getByLabelText('Target amount'), '1000')
    await fireEvent.changeText(view.getByLabelText('Monthly contribution target'), 'not a number')
    expect(view.getByText('Enter an amount above zero. The smallest unit is €0.01.')).toBeOnTheScreen()
    expect(view.getByRole('button', { name: 'Review goal' })).toBeDisabled()
    await fireEvent.press(view.getByRole('button', { name: 'Review goal' }))
    expect(view.queryByText('Review and confirm')).not.toBeOnTheScreen()
  })

  it('reviews a debt and submits its balance, rate, payments and priority without savings fields', async () => {
    const submit = jest.fn()
    const view = await renderScreen({ onSubmit: submit })
    await fireEvent.changeText(view.getByLabelText('Goal name'), 'Card')
    await fireEvent.changeText(view.getByLabelText('Target amount'), '200')
    await fireEvent.press(view.getByRole('button', { name: /^Goal type,/ }))
    await fireEvent.press(view.getByRole('radio', { name: 'Pay off debt' }))
    await fireEvent.press(view.getByRole('button', { name: /^Priority,/ }))
    await fireEvent.press(view.getByRole('radio', { name: 'High' }))
    // The line under the figure says what it is.
    expect(view.getByText('Current balance')).toBeOnTheScreen()
    expect(view.queryByText('Target amount')).toBeNull()
    await fireEvent.changeText(view.getByLabelText('Current balance'), '1,234.50')
    await fireEvent.changeText(view.getByLabelText('Minimum monthly payment'), '25')
    await fireEvent.changeText(view.getByLabelText('Extra monthly payment'), '10')
    expect(view.getByRole('button', { name: 'Review goal' })).toBeDisabled()
    await fireEvent.changeText(view.getByLabelText('Annual interest rate (%)'), '5.25')
    await fireEvent.press(view.getByRole('button', { name: 'Review goal' }))
    expect(view.getByLabelText('Priority: High')).toBeOnTheScreen()
    for (const row of ['Current balance: €1,234.50', 'Minimum monthly payment: €25.00', 'Extra monthly payment: €10.00']) expect(view.getByLabelText(row)).toBeOnTheScreen()
    await fireEvent.press(view.getByRole('button', { name: 'Confirm and create' }))
    expect(submit).toHaveBeenCalledWith({ name: 'Card', type: 'debt_paydown', priority: 2, currentBalance: 1234.5, minimumPayment: 25, extraPayment: 10, annualInterestRatePercent: 5.25 })
  })

  it('says what is wrong with a debt’s rate and extra payment, and rounds a rate to basis points', async () => {
    const submit = jest.fn()
    const view = await renderScreen({ onSubmit: submit })
    await fireEvent.press(view.getByRole('button', { name: /^Goal type,/ }))
    await fireEvent.press(view.getByRole('radio', { name: 'Pay off debt' }))
    await fireEvent.changeText(view.getByLabelText('Goal name'), 'Card')
    await fireEvent.changeText(view.getByLabelText('Current balance'), '500')
    await fireEvent.changeText(view.getByLabelText('Minimum monthly payment'), '25')
    await fireEvent.changeText(view.getByLabelText('Extra monthly payment'), '1.234')
    expect(view.getByText('Enter zero or a positive amount. The smallest unit is €0.01.')).toBeOnTheScreen()
    await fireEvent.changeText(view.getByLabelText('Extra monthly payment'), '0')
    await fireEvent.changeText(view.getByLabelText('Annual interest rate (%)'), '1000.001')
    expect(view.getByText('Enter a rate between 0 and 1,000%.')).toBeOnTheScreen()
    await fireEvent.changeText(view.getByLabelText('Annual interest rate (%)'), '5.375')
    await fireEvent.press(view.getByRole('button', { name: 'Review goal' }))
    expect(view.getByLabelText('Annual interest rate (%): 5.38')).toBeOnTheScreen()
    await fireEvent.press(view.getByRole('button', { name: 'Confirm and create' }))
    expect(submit).toHaveBeenCalledWith({ name: 'Card', type: 'debt_paydown', currentBalance: 500, minimumPayment: 25, extraPayment: 0, annualInterestRatePercent: 5.38 })
  })

  it('validates the form, omits empty optional values, and submits the frozen reviewed payload', async () => {
    const submit = jest.fn<Promise<void>, [GoalCreateWrite]>(async () => undefined)
    const view = await renderScreen({ onSubmit: submit })
    await fireEvent.changeText(view.getByLabelText('Goal name'), '  Home reserve  ')
    await fireEvent.changeText(view.getByLabelText('Target amount'), '1,234.56')
    await fireEvent.changeText(view.getByLabelText('Target date'), '2099-02-28')
    await fireEvent.press(view.getByRole('button', { name: 'Review goal' }))
    expect(view.getByText('Review and confirm')).toBeOnTheScreen()
    expect(view.getByLabelText('Goal name: Home reserve')).toBeOnTheScreen()
    expect(view.getByLabelText('Currency: EUR')).toBeOnTheScreen()
    expect(view.queryByLabelText('Goal name')).not.toBeOnTheScreen()
    await fireEvent.press(view.getByRole('button', { name: 'Confirm and create' }))
    expect(submit).toHaveBeenCalledTimes(1)
    const payload = submit.mock.calls[0][0]
    expect(payload).toEqual({ name: 'Home reserve', targetAmount: 1234.56, targetDate: '2099-02-28T00:00:00.000Z' })
    expect(Object.isFrozen(payload)).toBe(true)
    expect(payload).not.toHaveProperty('currencyId')
    expect(payload).not.toHaveProperty('description')
    expect(payload).not.toHaveProperty('monthlyContributionTarget')
  })

  it('keeps an unknown reviewed attempt locked with only Goals review actions', async () => {
    const refresh = jest.fn(async () => undefined)
    const view = await renderScreen({
      failure: 'unknown',
      unknownPayload: { name: 'Reserve', targetAmount: 100 },
      onRefreshGoals: refresh,
    })
    expect(view.getByText('The goal may have been created')).toBeOnTheScreen()
    expect(view.getByText('A goal with the same name may be one you already had')).toBeOnTheScreen()
    expect(view.queryByRole('button', { name: 'Confirm and create' })).not.toBeOnTheScreen()
    expect(view.queryByRole('button', { name: /Create another/i })).not.toBeOnTheScreen()
    await fireEvent.press(view.getByRole('button', { name: 'Refresh Goals' }))
    expect(refresh).toHaveBeenCalledTimes(1)
    expect(view.getByRole('button', { name: 'Return to Goals' })).toBeOnTheScreen()
  })

  it.each([
    ['JPY', '500.5', '¥1', '500', '¥500'],
    ['EUR', '100.1234', '€0.01', '100.12', '€100.12'],
    ['KWD', '100.1234', 'KWD\u00a00.001', '100.123', 'KWD\u00a0100.123'],
  ])('takes and reviews no more decimals than %s has', async (currencyCode, tooMany, unit, typed, shown) => {
    const view = await renderScreen({ currencyCode })
    await fireEvent.changeText(view.getByLabelText('Goal name'), 'Trip')
    await fireEvent.changeText(view.getByLabelText('Target amount'), tooMany)
    expect(view.getByText(`Enter an amount above zero. The smallest unit is ${unit}.`)).toBeOnTheScreen()
    expect(view.getByRole('button', { name: 'Review goal' })).toBeDisabled()
    await fireEvent.changeText(view.getByLabelText('Target amount'), typed)
    await fireEvent.press(view.getByRole('button', { name: 'Review goal' }))
    expect(view.getByLabelText(`Target amount: ${shown}`)).toBeOnTheScreen()
  })

  it.each([
    ['JPY', '500.5', 'Enter an amount above zero. The smallest unit is ¥1.'],
    ['KWD', '100.123', null],
  ])('judges no decimals until the currency is known, then checks what was typed in %s', async (currencyCode, typed, error) => {
    const i18n = await initMobileI18n('en')
    const screen = (currency: string | undefined) => <I18nextProvider i18n={i18n}><GoalCreateScreen {...baseProps} currencyCode={currency} /></I18nextProvider>
    const view = await render(screen(undefined))
    await fireEvent.changeText(view.getByLabelText('Goal name'), 'Trip')
    await fireEvent.changeText(view.getByLabelText('Target amount'), typed)
    expect(view.queryByText(/smallest unit/)).toBeNull()
    await fireEvent.press(view.getByRole('button', { name: 'Review goal' }))
    expect(view.getByLabelText(`Target amount: ${typed}`)).toBeOnTheScreen()

    await view.rerender(screen(currencyCode))
    if (error) {
      expect(view.getByText(error)).toBeOnTheScreen()
      expect(view.getByRole('button', { name: 'Review goal' })).toBeDisabled()
    } else {
      expect(view.getByRole('button', { name: 'Confirm and create' })).toBeEnabled()
    }
  })

  it('closes through the form bar', async () => {
    const back = jest.fn()
    const view = await renderScreen({ onBack: back })
    await fireEvent.press(view.getByRole('button', { name: 'Close' }))
    expect(back).toHaveBeenCalledTimes(1)
  })

  it('shows confirmed identity recovery without any create action', async () => {
    const retry = jest.fn(async () => undefined)
    const view = await renderScreen({ confirmedGoalId: 42, detailState: 'unavailable', onRetryDetails: retry })
    await fireEvent.changeText(view.getByLabelText('Goal name'), 'Reserve')
    await fireEvent.changeText(view.getByLabelText('Target amount'), '100')
    await fireEvent.press(view.getByRole('button', { name: 'Review goal' }))
    expect(view.getByText('Goal created, details unavailable')).toBeOnTheScreen()
    expect(view.getByText(/Goal ID 42 was created/)).toBeOnTheScreen()
    expect(view.queryByRole('button', { name: 'Confirm and create' })).not.toBeOnTheScreen()
    await fireEvent.press(view.getByRole('button', { name: 'Retry details' }))
    expect(retry).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['pt-PT', 'Criar objetivo', 'Rever objetivo'],
    ['es', 'Crear objetivo', 'Revisar objetivo'],
  ])('exposes translated headings, fields, and accessible actions in %s', async (locale, title, review) => {
    const view = await renderScreen({}, locale)
    expect(view.getByText(title)).toBeOnTheScreen()
    expect(view.getByRole('button', { name: review })).toBeOnTheScreen()
    expect(view.getByLabelText(locale === 'es' ? 'Nombre del objetivo' : 'Nome do objetivo')).toBeOnTheScreen()
  })
})

describe('what the goal form reports as changed', () => {
  it('is nothing until a value differs from the empty form', async () => {
    const onDirtyChange = jest.fn()
    const view = await renderScreen({ onDirtyChange })
    expect(onDirtyChange).toHaveBeenLastCalledWith(false)
    await fireEvent.changeText(view.getByLabelText('Goal name'), 'Reserve')
    expect(onDirtyChange).toHaveBeenLastCalledWith(true)
    await fireEvent.changeText(view.getByLabelText('Goal name'), '')
    expect(onDirtyChange).toHaveBeenLastCalledWith(false)
    await fireEvent.press(view.getByRole('button', { name: /^Goal type,/ }))
    await fireEvent.press(view.getByRole('radio', { name: 'Pay off debt' }))
    expect(onDirtyChange).toHaveBeenLastCalledWith(true)
  })

  it('stays changed on the review, and is nothing once the goal is or may be saved', async () => {
    const onDirtyChange = jest.fn()
    const view = await renderScreen({ onDirtyChange })
    await fireEvent.changeText(view.getByLabelText('Goal name'), 'Reserve')
    await fireEvent.changeText(view.getByLabelText('Target amount'), '100')
    await fireEvent.press(view.getByRole('button', { name: 'Review goal' }))
    expect(onDirtyChange).toHaveBeenLastCalledWith(true)
    for (const props of [{ confirmedGoalId: 4 }, { unknownPayload: { name: 'Reserve', targetAmount: 100 } }]) {
      const i18n = await initMobileI18n('en')
      await view.rerender(<I18nextProvider i18n={i18n}><GoalCreateScreen {...baseProps} onDirtyChange={onDirtyChange} {...props} /></I18nextProvider>)
      expect(onDirtyChange).toHaveBeenLastCalledWith(false)
    }
  })

  it('stays changed while it shows a goal without an answer and holds another one', async () => {
    const onDirtyChange = jest.fn()
    const view = await renderScreen({ onDirtyChange })
    await fireEvent.changeText(view.getByLabelText('Goal name'), 'Bicycle')
    await fireEvent.changeText(view.getByLabelText('Target amount'), '900')
    await fireEvent.press(view.getByRole('button', { name: 'Review goal' }))
    const i18n = await initMobileI18n('en')
    await view.rerender(<I18nextProvider i18n={i18n}><GoalCreateScreen {...baseProps} onDirtyChange={onDirtyChange} unknownPayload={{ name: 'Reserve', targetAmount: 100 }} /></I18nextProvider>)
    expect(view.getByLabelText('Goal name: Reserve')).toBeOnTheScreen()
    expect(onDirtyChange).toHaveBeenLastCalledWith(true)
  })
})
