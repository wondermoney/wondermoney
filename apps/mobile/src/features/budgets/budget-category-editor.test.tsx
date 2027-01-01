import { fireEvent, render, waitFor } from '@testing-library/react-native'
import { I18nextProvider } from 'react-i18next'
import { Alert } from 'react-native'

import { ApiError } from '@/lib/api/errors'
import { initMobileI18n } from '@/lib/i18n'
import { themeTokens } from '@/theme/tokens'

import { BudgetCategoryEditor, parseRawBudgetAmount } from './budget-category-editor'
import { mapBudget } from './budgets-view-model'
import { budgetFixture, childRow, fixtureT, parentRow, rolloverChildRow } from './test-fixtures'

const child = mapBudget(budgetFixture, fixtureT).categories[0].children[0]

type EditorProps = React.ComponentProps<typeof BudgetCategoryEditor>

const renderEditor = async (overrides: Partial<EditorProps> = {}) => {
  const i18n = await initMobileI18n('en')
  const props: EditorProps = { child, currency: 'EUR', year: 2026, month: 4, locale: 'en', pending: false, palette: themeTokens.colors.light, onSave: jest.fn().mockResolvedValue(undefined), onCancel: jest.fn(), ...overrides }
  const editor = (changed: Partial<EditorProps> = {}) => <I18nextProvider i18n={i18n}><BudgetCategoryEditor {...props} {...changed} /></I18nextProvider>
  const view = await render(editor())
  /** The same editor once a refresh brought in what someone else saved. */
  const refresh = async (refreshed: EditorProps['child']) => { await view.rerender(editor({ child: refreshed })) }
  return { props, i18n, refresh, view }
}

describe('budget child-category editor', () => {
  afterEach(() => jest.restoreAllMocks())

  const saveButton = 'Save category budget'
  const rolloverName = 'Roll over leftover to next month'
  const forwardName = 'Selected month and all following months'
  const agree = () => jest.spyOn(Alert, 'alert').mockImplementation((_title, _message, buttons) => { buttons?.[1]?.onPress?.() })

  it('defaults safely to one month and submits raw amount with exact recurrence and explicit false', async () => {
    const save = jest.fn().mockResolvedValue(undefined)
    const alert = jest.spyOn(Alert, 'alert')
    const { view } = await renderEditor({ onSave: save })
    expect(view.getByRole('radio', { name: 'Selected month only' }).props.accessibilityState.checked).toBe(true)
    expect(view.getByLabelText('Amount per occurrence').props.value).toBe('100')
    await fireEvent.changeText(view.getByLabelText('Amount per occurrence'), '125.50')
    await fireEvent.press(view.getByRole('radio', { name: 'Quarterly' }))
    await fireEvent.press(view.getByRole('button', { name: 'Save category budget' }))
    await waitFor(() => expect(save).toHaveBeenCalledWith({ amount: 125.5, recurrency: 'QUARTERLY', applyToFollowingMonths: false }))
    expect(alert).not.toHaveBeenCalled()
  })

  it('says what the amount comes to in a year and in a month, as web does', async () => {
    const { view } = await renderEditor()
    expect(view.getByText('Total yearly value: €1,200.00 (Value x Recurrence)')).toBeOnTheScreen()
    await fireEvent.changeText(view.getByLabelText('Amount per occurrence'), '300')
    await fireEvent.press(view.getByRole('radio', { name: 'Yearly' }))
    expect(view.getByText('Total yearly value: €300.00 (Value x Recurrence)')).toBeOnTheScreen()
    expect(view.getByText('Monthly value (annualized): €25.00')).toBeOnTheScreen()
    await fireEvent.press(view.getByRole('radio', { name: 'Quarterly' }))
    expect(view.getByText('Monthly value (annualized): €100.00')).toBeOnTheScreen()
    await fireEvent.press(view.getByRole('radio', { name: '14 times a year' }))
    expect(view.getByText('Monthly value (annualized): €350.00')).toBeOnTheScreen()
    // Nothing to work out without an amount.
    await fireEvent.changeText(view.getByLabelText('Amount per occurrence'), '')
    expect(view.queryByTestId('budget-category-equivalents')).toBeNull()
  })

  it('saves the rollover switch with rolloverEnabled, and leaves it out when unchanged', async () => {
    const save = jest.fn().mockResolvedValue(undefined)
    agree()
    const { view } = await renderEditor({ onSave: save })
    const toggle = view.getByRole('switch', { name: 'Roll over leftover to next month' })
    expect(toggle.props.value).toBe(false)
    await fireEvent(toggle, 'valueChange', true)
    await fireEvent.press(view.getByRole('button', { name: 'Save category budget' }))
    await waitFor(() => expect(save).toHaveBeenCalledWith({ applyToFollowingMonths: true, rolloverEnabled: true }))

    const unchanged = jest.fn().mockResolvedValue(undefined)
    const enabled = mapBudget({ ...budgetFixture, categories: [parentRow, rolloverChildRow(0)] }, fixtureT).categories[0].children[0]
    const second = await renderEditor({ child: enabled, onSave: unchanged })
    expect(second.view.getByRole('switch', { name: 'Roll over leftover to next month' }).props.value).toBe(true)
    await fireEvent.press(second.view.getByRole('button', { name: 'Save category budget' }))
    await waitFor(() => expect(second.props.onCancel).toHaveBeenCalledTimes(1))
    expect(unchanged).not.toHaveBeenCalled()
  })

  const rolling = (adjustment = 0) => mapBudget({ ...budgetFixture, categories: [parentRow, { ...rolloverChildRow(0), category_adjustment: adjustment }] }, fixtureT).categories[0].children[0]
  const base = { applyToFollowingMonths: false }

  it('takes out, keeps or removes a later adjustment, and sends it only when it changed', async () => {
    const save = jest.fn().mockResolvedValue(undefined)
    const { props, view } = await renderEditor({ child: rolling(-30.5), onSave: save })
    expect(view.getByLabelText('Adjustment this month').props.value).toBe('30.5')
    expect(view.getByRole('radio', { name: 'Take out' }).props.accessibilityState.checked).toBe(true)
    const press = () => fireEvent.press(view.getByRole('button', { name: 'Save category budget' }))
    await press()
    await waitFor(() => expect(props.onCancel).toHaveBeenCalledTimes(1))
    expect(save).not.toHaveBeenCalled()
    await fireEvent.press(view.getByRole('radio', { name: 'Add' }))
    await press()
    await waitFor(() => expect(save).toHaveBeenLastCalledWith({ ...base, adjustment: 30.5 }))
    await fireEvent.changeText(view.getByLabelText('Adjustment this month'), '')
    await press()
    await waitFor(() => expect(save).toHaveBeenLastCalledWith({ ...base, adjustment: null }))
  })

  it('refuses an amount that cannot be an adjustment, unless rollover is off', async () => {
    const { view } = await renderEditor({ child: rolling() })
    await fireEvent.changeText(view.getByLabelText('Adjustment this month'), '1.005')
    expect(view.getByRole('alert')).toHaveTextContent(/positive amount/)
    expect(view.getByRole('button', { name: 'Save category budget' }).props.accessibilityState.disabled).toBe(true)
    await fireEvent(view.getByRole('switch', { name: 'Roll over leftover to next month' }), 'valueChange', false)
    expect(view.getByRole('button', { name: 'Save category budget' }).props.accessibilityState.disabled).toBe(false)
  })

  it('says when an adjustment takes out more than is left', async () => {
    const save = jest.fn().mockRejectedValue(new ApiError('http', 400, { serverCode: 'budget_adjustment_over_left' }))
    const { props, view } = await renderEditor({ child: rolling(-30), onSave: save })
    await fireEvent.changeText(view.getByLabelText('Adjustment this month'), '500')
    await fireEvent.press(view.getByRole('button', { name: 'Save category budget' }))
    expect(await view.findByRole('alert')).toHaveTextContent(/more than this category has left/)
    expect(props.onCancel).not.toHaveBeenCalled()
  })

  it.each([[0, 1], [1, 2]])('asks before turning rollover off removes an adjustment (answer %s)', async (answer, saves) => {
    const save = jest.fn().mockResolvedValue(undefined).mockRejectedValueOnce(new ApiError('http', 409, { serverCode: 'budget_adjustment_removal_unconfirmed' }))
    const alert = jest.spyOn(Alert, 'alert').mockImplementation((_title, _message, buttons) => { buttons?.[answer]?.onPress?.() })
    const { props, view } = await renderEditor({ child: rolling(400), onSave: save })
    await fireEvent(view.getByRole('switch', { name: 'Roll over leftover to next month' }), 'valueChange', false)
    await fireEvent.press(view.getByRole('button', { name: 'Save category budget' }))
    await waitFor(() => expect(alert).toHaveBeenCalledTimes(1))
    expect(alert.mock.calls[0][2]?.[1]).toMatchObject({ text: 'Turn off and remove', style: 'destructive' })
    await waitFor(() => expect(save).toHaveBeenCalledTimes(saves))
    expect(save).toHaveBeenNthCalledWith(1, { ...base, rolloverEnabled: false })
    if (answer) expect(save).toHaveBeenLastCalledWith({ ...base, rolloverEnabled: false, removeAdjustments: true })
    expect(props.onCancel).toHaveBeenCalledTimes(answer)
  })

  it('keeps an adjustment that arrives while the editor is open when only the plan is saved', async () => {
    const { props, refresh, view } = await renderEditor({ child: rolling() })
    await refresh(rolling(400))
    await fireEvent.changeText(view.getByLabelText('Amount per occurrence'), '120')
    await fireEvent.press(view.getByRole('button', { name: saveButton }))
    await waitFor(() => expect(props.onSave).toHaveBeenCalledWith({ amount: 120, applyToFollowingMonths: false }))
  })

  it('does not put back a plan, recurrence or rollover that changed while the editor was open', async () => {
    const { props, refresh, view } = await renderEditor({ child: rolling() })
    await refresh({ ...child, rawAmount: 300, recurrence: 'QUARTERLY', rolloverEnabled: false })
    await fireEvent.changeText(view.getByLabelText('Adjustment this month'), '5')
    await fireEvent.press(view.getByRole('button', { name: saveButton }))
    await waitFor(() => expect(props.onSave).toHaveBeenCalledWith({ applyToFollowingMonths: false, adjustment: 5 }))
  })

  it('still asks before rollover goes off over an adjustment the editor did not know', async () => {
    const save = jest.fn().mockResolvedValue(undefined).mockRejectedValueOnce(new ApiError('http', 409, { serverCode: 'budget_adjustment_removal_unconfirmed' }))
    const alert = agree()
    const { refresh, view } = await renderEditor({ child: rolling(), onSave: save })
    await refresh(rolling(400))
    await fireEvent(view.getByRole('switch', { name: rolloverName }), 'valueChange', false)
    await fireEvent.press(view.getByRole('button', { name: saveButton }))
    await waitFor(() => expect(save).toHaveBeenCalledTimes(2))
    expect(alert.mock.calls[0][0]).toBe('Turn rollover off?')
    expect(save).toHaveBeenNthCalledWith(1, { applyToFollowingMonths: false, rolloverEnabled: false })
    expect(save).toHaveBeenLastCalledWith({ applyToFollowingMonths: false, rolloverEnabled: false, removeAdjustments: true })
  })

  // The API test "carries what the editors save by default" sends this body and reads both months.
  it('saves by default a starting balance the next month can carry', async () => {
    agree()
    const { props, view } = await renderEditor({ child: { ...child, rawAmount: 50 } })
    await fireEvent(view.getByRole('switch', { name: rolloverName }), 'valueChange', true)
    await fireEvent.changeText(view.getByLabelText('Starting balance'), '400')
    // A starting balance is what is already there: there is nothing to take out of yet.
    expect(view.queryByRole('radio', { name: 'Take out' })).toBeNull()
    expect(view.getByRole('radio', { name: forwardName })).toBeChecked()
    expect(view.queryByText(/won’t carry into next month/)).toBeNull()
    await fireEvent.press(view.getByRole('button', { name: saveButton }))
    await waitFor(() => expect(props.onSave).toHaveBeenCalledWith({ applyToFollowingMonths: true, rolloverEnabled: true, adjustment: 400 }))
  })

  it('goes back to one month when rollover is turned back off', async () => {
    const { view } = await renderEditor()
    const toggle = (on: boolean) => fireEvent(view.getByRole('switch', { name: rolloverName }), 'valueChange', on)
    await toggle(true)
    expect(view.getByRole('radio', { name: forwardName })).toBeChecked()
    await toggle(false)
    expect(view.getByRole('radio', { name: 'Selected month only' })).toBeChecked()
  })

  it('keeps a scope the person picked, and says a starting balance for one month ends with it', async () => {
    const { props, view } = await renderEditor()
    await fireEvent.press(view.getByRole('radio', { name: 'Selected month only' }))
    await fireEvent(view.getByRole('switch', { name: rolloverName }), 'valueChange', true)
    expect(view.getByRole('radio', { name: 'Selected month only' })).toBeChecked()
    expect(view.queryByText(/won’t carry into next month/)).toBeNull()
    await fireEvent.changeText(view.getByLabelText('Starting balance'), '400')
    expect(view.getByText(/won’t carry into next month/)).toBeOnTheScreen()
    await fireEvent.press(view.getByRole('button', { name: saveButton }))
    await waitFor(() => expect(props.onSave).toHaveBeenCalledWith({ applyToFollowingMonths: false, rolloverEnabled: true, adjustment: 400 }))
  })

  describe('what a save sends', () => {
    const planText = 'Apply this amount and recurrence from April 2026 onward'
    const changesText = 'Apply your changes from April 2026 onward'
    const staysText = 'The starting balance or adjustment stays in this month.'
    const setup = async () => {
      const alert = agree()
      const { props, view } = await renderEditor({ child: rolling() })
      return {
        alert, props,
        amount: (text: string) => fireEvent.changeText(view.getByLabelText('Amount per occurrence'), text),
        adjust: (text: string) => fireEvent.changeText(view.getByLabelText('Adjustment this month'), text),
        press: (name: string) => fireEvent.press(view.getByRole('radio', { name })),
        rollover: (on: boolean) => fireEvent(view.getByRole('switch', { name: rolloverName }), 'valueChange', on),
        save: () => fireEvent.press(view.getByRole('button', { name: saveButton })),
      }
    }

    it('is only what changed for one month', async () => {
      const { alert, amount, press, props, save } = await setup()
      await press('Selected month only')
      await amount('120')
      await save()
      await waitFor(() => expect(props.onSave).toHaveBeenCalledWith({ amount: 120, applyToFollowingMonths: false }))
      expect(alert).not.toHaveBeenCalled()
    })

    it.each([
      ['amount', { amount: 120, recurrency: 'MONTHLY' }],
      ['recurrence', { amount: 100, recurrency: 'QUARTERLY' }],
    ])('is the whole plan for the following months when the %s changed', async (field, plan) => {
      const { adjust, alert, amount, press, props, save } = await setup()
      if (field === 'amount') await amount('120')
      else await press('Quarterly')
      await adjust('5')
      await press(forwardName)
      await save()
      await waitFor(() => expect(props.onSave).toHaveBeenCalledWith({ ...plan, adjustment: 5, applyToFollowingMonths: true }))
      expect(alert.mock.calls[0][1]).toContain(planText)
      expect(alert.mock.calls[0][1]).toContain(staysText)
    })

    it('is the plan as it is when only the following months were picked', async () => {
      const { alert, press, props, save } = await setup()
      await press(forwardName)
      await save()
      await waitFor(() => expect(props.onSave).toHaveBeenCalledWith({ amount: 100, recurrency: 'MONTHLY', applyToFollowingMonths: true }))
      expect(alert.mock.calls[0][1]).toContain(planText)
      expect(alert.mock.calls[0][1]).not.toContain(staysText)
    })

    it('is no plan for the following months when only rollover or the adjustment changed', async () => {
      const first = await setup()
      await first.press(forwardName)
      await first.rollover(false)
      await first.save()
      await waitFor(() => expect(first.props.onSave).toHaveBeenCalledWith({ applyToFollowingMonths: true, rolloverEnabled: false }))
      expect(first.alert.mock.calls[0][1]).toContain(changesText)
      expect(first.alert.mock.calls[0][1]).not.toContain(staysText)

      first.alert.mockClear()
      const second = await setup()
      await second.adjust('5')
      await second.press(forwardName)
      await second.save()
      await waitFor(() => expect(second.props.onSave).toHaveBeenCalledWith({ applyToFollowingMonths: true, adjustment: 5 }))
      expect(second.alert.mock.calls[0][1]).toContain(changesText)
      expect(second.alert.mock.calls[0][1]).toContain(staysText)
    })

    it('is nothing when nothing changed and no scope was picked', async () => {
      const { alert, props, save } = await setup()
      await save()
      await waitFor(() => expect(props.onCancel).toHaveBeenCalledTimes(1))
      expect(props.onSave).not.toHaveBeenCalled()
      expect(alert).not.toHaveBeenCalled()
    })
  })

  it('requires an explicit recurrence for legacy null rows and exposes every exact recurrence', async () => {
    const legacy = mapBudget({ ...budgetFixture, categories: [budgetFixture.categories[0], { ...childRow, category_recurrency: null }] }, fixtureT).categories[0].children[0]
    const { view } = await renderEditor({ child: legacy })
    expect(view.getByText(/no saved recurrence/i)).toBeOnTheScreen()
    expect(view.getByRole('button', { name: 'Save category budget' }).props.accessibilityState.disabled).toBe(true)
    for (const label of ['14 times a year', 'Monthly', 'Quarterly', 'Twice a year', 'Yearly']) expect(view.getByRole('radio', { name: label })).toBeOnTheScreen()
    await fireEvent.press(view.getByRole('radio', { name: 'Yearly' }))
    expect(view.getByRole('button', { name: 'Save category budget' }).props.accessibilityState.disabled).toBe(false)
  })

  it('confirms applying the change from the selected month onward', async () => {
    const save = jest.fn().mockResolvedValue(undefined)
    const alert = jest.spyOn(Alert, 'alert').mockImplementation((_title, _message, buttons) => { buttons?.[1]?.onPress?.() })
    const { view, i18n } = await renderEditor({ onSave: save })
    await fireEvent.changeText(view.getByLabelText('Amount per occurrence'), '125')
    await fireEvent.press(view.getByRole('radio', { name: i18n.t('budgetCategory.scopeForward') }))
    await fireEvent.press(view.getByRole('button', { name: 'Save category budget' }))
    await waitFor(() => expect(save).toHaveBeenCalledWith({ amount: 125, recurrency: 'MONTHLY', applyToFollowingMonths: true }))
    expect(alert.mock.calls[0][1]).toContain('April 2026')
    // Nothing is removed here, so the answer is not a destructive one.
    expect(alert.mock.calls[0][2]?.[1].style).toBeUndefined()
  })

  it('retains December input on ambiguous failure after confirming forward scope', async () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation((_title, _message, buttons) => { buttons?.[1]?.onPress?.() })
    const save = jest.fn().mockRejectedValue(new ApiError('network'))
    const { view, i18n } = await renderEditor({ month: 12, onSave: save })
    await fireEvent.changeText(view.getByLabelText('Amount per occurrence'), '77,5')
    await fireEvent.press(view.getByRole('radio', { name: i18n.t('budgetCategory.scopeForward') }))
    await fireEvent.press(view.getByRole('button', { name: 'Save category budget' }))
    expect(await view.findByRole('alert')).toHaveTextContent(/result is unknown.*not retry automatically/i)
    expect(view.getByLabelText('Amount per occurrence').props.value).toBe('77,5')
    expect(alert.mock.calls[0][1]).toContain('December 2026')
  })

  it('locks amount, recurrence, scope, save and cancel while pending and rejects unsafe amounts', async () => {
    const { view } = await renderEditor({ pending: true })
    expect(view.getByLabelText('Amount per occurrence').props.editable).toBe(false)
    expect(view.getByRole('radio', { name: 'Monthly' }).props.accessibilityState.disabled).toBe(true)
    expect(view.getByRole('radio', { name: 'Selected month only' }).props.accessibilityState.disabled).toBe(true)
    expect(view.getByRole('button', { name: 'Cancel' }).props.accessibilityState.disabled).toBe(true)
    expect(parseRawBudgetAmount('0', 'en')).toBeNull()
    expect(parseRawBudgetAmount('-2', 'en')).toBeNull()
    expect(parseRawBudgetAmount('Infinity', 'en')).toBeNull()
    expect(parseRawBudgetAmount('1.2.3', 'pt-PT')).toBeNull()
    expect(parseRawBudgetAmount('1.25', 'en')).toBe(1.25)
    expect(parseRawBudgetAmount('1.234,56', 'pt-PT')).toBe(1234.56)
    expect(parseRawBudgetAmount('1.000', 'es')).toBe(1000)
    expect(parseRawBudgetAmount('1.000', 'en')).toBe(1)
  })

  it.each(['0', '', '1.2.3'])('says why it cannot be saved with the amount "%s"', async (amount) => {
    const { view } = await renderEditor()
    expect(view.queryByText('Required positive amount')).toBeNull()
    await fireEvent.changeText(view.getByLabelText('Amount per occurrence'), amount)
    expect(view.getByRole('button', { name: saveButton })).toBeDisabled()
    expect(view.getByText('Required positive amount')).toBeOnTheScreen()
  })

  it('shows the spending suggestion and applies it to the amount', async () => {
    const { view } = await renderEditor({ suggestion: { average: 100, categoryKey: child.id, categoryName: child.name, hasEnoughData: true, median: 100, monthsWithData: 3, suggested: 105 } })

    expect(view.getByText(/Suggested from your spending/)).toBeOnTheScreen()
    await fireEvent.press(view.getByRole('button', { name: 'Apply' }))
    expect(view.getByLabelText('Amount per occurrence').props.value).toBe('105')
  })

  const suggestion = { average: 100, categoryKey: child.id, categoryName: child.name, hasEnoughData: true, median: 100, monthsWithData: 3, suggested: 105 }
  const childWith = (recurrence: string | null) => mapBudget({ ...budgetFixture, categories: [budgetFixture.categories[0], { ...childRow, category_recurrency: recurrence as typeof childRow.category_recurrency }] }, fixtureT).categories[0].children[0]

  it.each([
    ['ANNUALLY', 1260, '€1,260.00 a year (€105.00 a month)'],
    ['BI_ANNUALLY', 630, '€630.00 twice a year (€105.00 a month)'],
    ['QUARTERLY', 315, '€315.00 a quarter (€105.00 a month)'],
    ['MONTHLY_14', 90, '€90.00, 14 times a year (€105.00 a month)'],
  ])('offers and saves a monthly suggestion as the same yearly total for %s', async (recurrency, amount, offered) => {
    const save = jest.fn().mockResolvedValue(undefined)
    const { view } = await renderEditor({ child: childWith(recurrency), onSave: save, suggestion })

    expect(view.getByText(`Suggested from your spending: ${offered}`)).toBeOnTheScreen()
    await fireEvent.press(view.getByRole('button', { name: 'Apply' }))
    await fireEvent.press(view.getByRole('button', { name: 'Save category budget' }))
    await waitFor(() => expect(save).toHaveBeenCalledWith({ amount, applyToFollowingMonths: false }))
  })

  it('changes the suggestion on offer with the recurrence and leaves the typed amount alone', async () => {
    const { view } = await renderEditor({ suggestion })
    expect(view.getByText('Suggested from your spending: €105.00')).toBeOnTheScreen()
    await fireEvent.changeText(view.getByLabelText('Amount per occurrence'), '250')
    await fireEvent.press(view.getByRole('radio', { name: 'Yearly' }))

    expect(view.getByText('Suggested from your spending: €1,260.00 a year (€105.00 a month)')).toBeOnTheScreen()
    expect(view.getByLabelText('Amount per occurrence').props.value).toBe('250')
  })

  it('waits for a recurrence before a suggestion can be applied to a category without one', async () => {
    const { view } = await renderEditor({ child: childWith(null), suggestion })
    expect(view.getByText('Suggested from your spending: €105.00 a month')).toBeOnTheScreen()
    expect(view.getByRole('button', { name: 'Apply' }).props.accessibilityState.disabled).toBe(true)

    await fireEvent.press(view.getByRole('radio', { name: 'Yearly' }))
    await fireEvent.press(view.getByRole('button', { name: 'Apply' }))
    expect(view.getByLabelText('Amount per occurrence').props.value).toBe('1260')
  })

  it('says when there is not enough history for a suggestion', async () => {
    const { view } = await renderEditor({ suggestion: { average: 100, categoryKey: child.id, categoryName: child.name, hasEnoughData: false, median: 100, monthsWithData: 1, suggested: null } })

    expect(view.getByText(/Not enough history yet for a suggestion/)).toBeOnTheScreen()
  })
})
