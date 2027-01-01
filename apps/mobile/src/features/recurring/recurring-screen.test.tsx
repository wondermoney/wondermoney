import { act, fireEvent, render, waitFor, within } from '@testing-library/react-native'
import { I18nextProvider } from 'react-i18next'

import { initMobileI18n } from '@/lib/i18n'

import { recurringItemsResponseSchema, recurringOccurrencesResponseSchema } from './recurring-contract'
import { RecurringScreen } from './recurring-screen'
import { groupAgenda } from './recurring-calendar'
import { mapRecurringItems, mapRecurringOccurrences, mapRecurringSummary } from './recurring-view-model'
import { recurringItemFixture, recurringSummaryFixture } from './test-fixtures'

describe('RecurringScreen', () => {
  it('renders the web summary, review queue and every payment with their controls', async () => {
    const i18n = await initMobileI18n('en')
    const rows = mapRecurringItems({ items: [recurringItemFixture, { ...recurringItemFixture, recurringSeriesKey: 8, displayName: 'Power bill', type: 'bill', amountType: 'variable', expectedAmount: null, expectedAmountMin: 40, expectedAmountMax: 60, confidenceScore: 80, status: 'candidate' }] })
    const view = await render(<I18nextProvider i18n={i18n}><RecurringScreen state={{ status: 'loaded', rows, summary: mapRecurringSummary(recurringSummaryFixture), refreshing: false }} onBack={jest.fn()} onRefresh={jest.fn()} /></I18nextProvider>)
    expect(view.getByRole('header', { name: 'Bills & subscriptions' })).toBeOnTheScreen()
    expect(view.getByText('Estimated monthly total')).toBeOnTheScreen()
    // One currency: the range is in that currency, not a bare number "across currencies".
    expect(view.getByText('€1,250.99–€1,270.99')).toBeOnTheScreen()
    expect(view.getByText('€1,240.00–€1,260.00')).toBeOnTheScreen()
    expect(view.queryByText(/across currencies/)).not.toBeOnTheScreen()
    // The low-confidence candidate sits in Needs review; the confirmed series in the full list.
    expect(view.getByRole('header', { name: 'Needs review' })).toBeOnTheScreen()
    expect(view.getByRole('header', { name: 'All recurring payments' })).toBeOnTheScreen()
    expect(view.getAllByText('Music service').length).toBeGreaterThan(0)
    expect(view.getByText('Subscription, Entertainment')).toBeOnTheScreen()
    expect(view.getAllByText(/€40\.00–€60\.00/).length).toBeGreaterThan(0)
    expect(view.getByRole('button', { name: 'Confirm Power bill' })).toBeOnTheScreen()
    expect(view.getByRole('button', { name: 'Not recurring: Power bill' })).toBeOnTheScreen()
    expect(view.getByRole('button', { name: 'Mark Music service as not recurring' })).toBeOnTheScreen()
    expect(view.getAllByRole('button', { name: 'Edit details' })).toHaveLength(2)
    expect(view.getByRole('button', { name: 'Scan again' })).toBeOnTheScreen()
  })
  it('keeps each recurring action outside the grouped VoiceOver summary', async () => {
    const i18n = await initMobileI18n('en')
    const rows = mapRecurringItems({ items: [
      { ...recurringItemFixture, status: 'candidate', confidenceScore: 80 },
      { ...recurringItemFixture, recurringSeriesKey: 8, displayName: 'Power bill' },
    ] })
    const view = await render(<I18nextProvider i18n={i18n}><RecurringScreen state={{ status: 'loaded', rows, summary: null, refreshing: false }} onBack={jest.fn()} onRefresh={jest.fn()} /></I18nextProvider>)

    // Role queries alone still find buttons nested inside an accessible iOS view.
    const confirm = view.getByRole('button', { name: 'Confirm Music service' })
    const dismiss = view.getByRole('button', { name: 'Not recurring: Music service' })
    const mark = view.getByRole('button', { name: 'Mark Power bill as not recurring' })
    const edits = view.getAllByRole('button', { name: 'Edit details' })
    for (const action of [confirm, dismiss, mark, ...edits]) {
      for (let parent = action.parent; parent; parent = parent.parent) {
        expect(parent.props.accessible).not.toBe(true)
      }
    }
    expect(confirm.props.testID).toBe('recurring-confirm')
    expect(dismiss.props.testID).toBe('recurring-dismiss')
    expect(edits.map((edit) => edit.props.accessibilityHint)).toEqual(['Music service', 'Power bill'])
  })
  it('keeps focus in the dismissal or edit overlay until the user cancels', async () => {
    const i18n = await initMobileI18n('en')
    const rows = mapRecurringItems({ items: [{ ...recurringItemFixture, status: 'candidate', confidenceScore: 80 }] })
    const onDismiss = jest.fn()
    const onUpdate = jest.fn()
    const view = await render(<I18nextProvider i18n={i18n}><RecurringScreen state={{ status: 'loaded', rows, summary: null, refreshing: false }} onBack={jest.fn()} onRefresh={jest.fn()} onDismiss={onDismiss} onUpdate={onUpdate} /></I18nextProvider>)

    for (const [action, cancel] of [['Not recurring: Music service', 'Keep candidate'], ['Edit details', 'Cancel']] as const) {
      await fireEvent.press(view.getByRole('button', { name: action }))
      expect(view.queryByRole('button', { name: 'Confirm Music service' })).toBeNull()
      await fireEvent.press(view.getByRole('button', { name: cancel }))
      expect(view.getByRole('button', { name: 'Confirm Music service' })).toBeEnabled()
    }
    expect(onDismiss).not.toHaveBeenCalled()
    expect(onUpdate).not.toHaveBeenCalled()
  })
  it('names the currencies instead of summing them when the summary is mixed', async () => {
    const i18n = await initMobileI18n('en')
    const totals = recurringSummaryFixture.currencyTotals.EUR
    const mixed = { ...recurringSummaryFixture, currencyTotals: { EUR: totals, USD: { ...totals, count: 1, monthlyTotal: 20, monthlyMinTotal: 20, monthlyMaxTotal: 20 } } }
    const view = await render(<I18nextProvider i18n={i18n}><RecurringScreen state={{ status: 'loaded', rows: mapRecurringItems({ items: [recurringItemFixture] }), summary: mapRecurringSummary(mixed), refreshing: false }} onBack={jest.fn()} onRefresh={jest.fn()} /></I18nextProvider>)
    expect(view.getByText('EUR')).toBeOnTheScreen()
    expect(view.getByText('USD')).toBeOnTheScreen()
    expect(view.getByText('$20.00')).toBeOnTheScreen()
  })
  it('labels the unknown-currency total without borrowing a currency from the list', async () => {
    const i18n = await initMobileI18n('en')
    const unknown = { ...recurringSummaryFixture.currencyTotals.EUR, count: 1, monthlyMinTotal: 50, monthlyMaxTotal: 50, monthlyTotal: 50 }
    const summary = mapRecurringSummary({ ...recurringSummaryFixture, monthlyMinTotal: 50, monthlyMaxTotal: 50, monthlyTotal: 50, currencyTotals: { unknown } })
    const rows = mapRecurringItems({ items: [recurringItemFixture] })
    const view = await render(<I18nextProvider i18n={i18n}><RecurringScreen state={{ status: 'loaded', rows, summary, refreshing: false }} onBack={jest.fn()} onRefresh={jest.fn()} /></I18nextProvider>)
    expect(view.getByText('Currency unavailable')).toBeOnTheScreen()
    expect(view.queryByText('€50.00')).not.toBeOnTheScreen()
  })

  it.each(['loading', 'invalid-response', 'error', 'no-account', 'access-transition'] as const)('handles %s', async (status) => {
    const i18n = await initMobileI18n('en')
    const props = { onBack: jest.fn(), onRefresh: jest.fn() }
    const view = await render(<I18nextProvider i18n={i18n}><RecurringScreen state={{ status }} {...props} /></I18nextProvider>)
    if (status === 'access-transition') expect(view.toJSON()).toBeNull()
    else expect(view.toJSON()).not.toBeNull()
  })
  it('distinguishes no-items and retained stale results', async () => {
    const i18n = await initMobileI18n('en')
    const props = { onBack: jest.fn(), onRefresh: jest.fn() }
    const empty = await render(<I18nextProvider i18n={i18n}><RecurringScreen state={{ status: 'loaded', rows: [], summary: mapRecurringSummary(recurringSummaryFixture), refreshing: false }} {...props} /></I18nextProvider>)
    expect(empty.getByText('No recurring payments detected yet')).toBeOnTheScreen()
    expect(empty.getByRole('button', { name: 'Scan recurring payments' })).toBeOnTheScreen()
    await empty.unmount()
    const stale = await render(<I18nextProvider i18n={i18n}><RecurringScreen state={{ status: 'refresh-error', rows: mapRecurringItems({ items: [recurringItemFixture] }), summary: mapRecurringSummary(recurringSummaryFixture), refreshing: false }} {...props} /></I18nextProvider>)
    expect(stale.getByRole('alert')).toBeOnTheScreen()
    await stale.unmount()
  })
  it('offers a retry instead of saying the recurring list is empty when it failed to load', async () => {
    const i18n = await initMobileI18n('en')
    const onRefresh = jest.fn()
    const view = await render(<I18nextProvider i18n={i18n}><RecurringScreen state={{ status: 'loaded', rows: [], summary: mapRecurringSummary(recurringSummaryFixture), refreshing: false, itemsUnavailable: true }} onBack={jest.fn()} onRefresh={onRefresh} /></I18nextProvider>)
    expect(view.queryByText('No recurring payments detected yet')).not.toBeOnTheScreen()
    expect(view.getByText('Estimated monthly total')).toBeOnTheScreen()
    expect(view.getByText('€1,250.99–€1,270.99')).toBeOnTheScreen()
    await fireEvent.press(view.getByRole('button', { name: 'Retry' }))
    expect(onRefresh).toHaveBeenCalledTimes(1)
  })
  it('requires an accessible explanation before dismissing', async () => {
    const i18n = await initMobileI18n('en')
    const row = { ...recurringItemFixture, status: 'candidate' as const }
    let finishDismiss!: (result: 'success') => void
    const onDismiss = jest.fn().mockReturnValue(new Promise((resolve) => { finishDismiss = resolve }))
    const view = await render(<I18nextProvider i18n={i18n}><RecurringScreen state={{ status: 'loaded', rows: mapRecurringItems({ items: [row] }), summary: mapRecurringSummary(recurringSummaryFixture), refreshing: false }} onBack={jest.fn()} onRefresh={jest.fn()} onDismiss={onDismiss} /></I18nextProvider>)
    fireEvent.press(view.getByRole('button', { name: 'Not recurring: Music service' }))
    expect(onDismiss).not.toHaveBeenCalled()
    await waitFor(() => expect(view.getByRole('header', { name: 'Dismiss this candidate?' })).toBeOnTheScreen())
    expect(view.getByText(/removed from recurring review and detection results/)).toBeOnTheScreen()
    fireEvent.press(view.getByRole('button', { name: 'Dismiss candidate' }))
    await waitFor(() => expect(onDismiss).toHaveBeenCalledWith(7))
    await act(async () => { finishDismiss('success'); await Promise.resolve() })
    await waitFor(() => expect(view.queryByText('Dismiss this candidate?')).toBeNull())
  })
  it('offers restore only for dismissed rows and calls onRestore directly without a confirmation step', async () => {
    const i18n = await initMobileI18n('en')
    const onRestore = jest.fn().mockResolvedValue('success')
    const rows = mapRecurringItems({ items: [{ ...recurringItemFixture, status: 'dismissed' }, { ...recurringItemFixture, recurringSeriesKey: 8, status: 'confirmed' }] })
    const view = await render(<I18nextProvider i18n={i18n}><RecurringScreen state={{ status: 'loaded', rows, summary: mapRecurringSummary(recurringSummaryFixture), refreshing: false }} onBack={jest.fn()} onRefresh={jest.fn()} onRestore={onRestore} /></I18nextProvider>)
    expect(view.getAllByRole('button', { name: 'Restore Music service' })).toHaveLength(1)
    fireEvent.press(view.getByRole('button', { name: 'Restore Music service' }))
    await waitFor(() => expect(onRestore).toHaveBeenCalledWith(7))
  })
  it('confirms directly without a confirmation step', async () => {
    const i18n = await initMobileI18n('en')
    const onConfirm = jest.fn().mockResolvedValue('success')
    const view = await render(<I18nextProvider i18n={i18n}><RecurringScreen state={{ status: 'loaded', rows: mapRecurringItems({ items: [{ ...recurringItemFixture, status: 'candidate' }] }), summary: mapRecurringSummary(recurringSummaryFixture), refreshing: false }} onBack={jest.fn()} onRefresh={jest.fn()} onConfirm={onConfirm} /></I18nextProvider>)
    fireEvent.press(view.getByRole('button', { name: 'Confirm Music service' }))
    await waitFor(() => expect(onConfirm).toHaveBeenCalledWith(7))
    expect(view.queryByText('Dismiss this candidate?')).toBeNull()
  })
  it('edits metadata with labelled fields and supports a nullable category', async () => {
    const i18n = await initMobileI18n('en')
    let finishUpdate!: (result: 'success') => void
    const onUpdate = jest.fn().mockReturnValue(new Promise((resolve) => { finishUpdate = resolve }))
    const view = await render(<I18nextProvider i18n={i18n}><RecurringScreen state={{ status: 'loaded', rows: mapRecurringItems({ items: [{ ...recurringItemFixture, amountType: 'variable', expectedAmount: null, expectedAmountMin: 10, expectedAmountMax: 20 }] }), summary: mapRecurringSummary(recurringSummaryFixture), refreshing: false }} categories={[{ id: 4, name: 'Housing' }]} onBack={jest.fn()} onRefresh={jest.fn()} onUpdate={onUpdate} /></I18nextProvider>)
    fireEvent.press(view.getByRole('button', { name: 'Edit details' }))
    await waitFor(() => expect(view.getByLabelText('Display name')).toBeOnTheScreen())
    fireEvent.changeText(view.getByLabelText('Minimum amount'), '10.00')
    await waitFor(() => expect(view.getByLabelText('Minimum amount').props.value).toBe('10.00'))
    fireEvent.press(view.getByRole('button', { name: /^Category, / }))
    await waitFor(() => expect(view.getByRole('radio', { name: 'No category' })).toBeOnTheScreen())
    fireEvent.press(view.getByRole('radio', { name: 'No category' }))
    await waitFor(() => expect(view.getByRole('button', { name: 'Category, No category' })).toBeOnTheScreen())
    fireEvent.press(view.getByRole('button', { name: 'Save changes' }))
    await waitFor(() => expect(onUpdate).toHaveBeenCalledWith(7, { categoryKey: null }))
    await act(async () => { finishUpdate('success'); await Promise.resolve() })
  })
  it.each([
    ['candidate', true],
    ['confirmed', false],
    ['dismissed', false],
  ] as const)('saving a correction to a %s payment confirms it: %s, and the editor says so', async (status, confirms) => {
    const i18n = await initMobileI18n('en')
    const onUpdate = jest.fn(async () => 'success' as const)
    const rows = mapRecurringItems({ items: [{ ...recurringItemFixture, status }] })
    const view = await render(<I18nextProvider i18n={i18n}><RecurringScreen state={{ status: 'loaded', rows, summary: mapRecurringSummary(recurringSummaryFixture), refreshing: false }} categories={[]} onBack={jest.fn()} onRefresh={jest.fn()} onUpdate={onUpdate} /></I18nextProvider>)
    await fireEvent.press(view.getByRole('button', { name: 'Edit details' }))
    expect(view.queryAllByText('Saving also confirms this payment.')).toHaveLength(confirms ? 1 : 0)
    await fireEvent.changeText(view.getByLabelText('Display name'), 'Music')
    await fireEvent.press(view.getByRole('button', { name: 'Save changes' }))
    expect(onUpdate).toHaveBeenCalledWith(7, confirms ? { displayName: 'Music', status: 'confirmed' } : { displayName: 'Music' })
  })
  it.each(['confirmed', 'candidate'] as const)('saving an unchanged %s payment only writes a necessary confirmation', async (status) => {
    const i18n = await initMobileI18n('en')
    const onUpdate = jest.fn(async () => 'success' as const)
    const rows = mapRecurringItems({ items: [{ ...recurringItemFixture, status }] })
    const view = await render(<I18nextProvider i18n={i18n}><RecurringScreen state={{ status: 'loaded', rows, summary: null, refreshing: false }} onBack={jest.fn()} onRefresh={jest.fn()} onUpdate={onUpdate} /></I18nextProvider>)
    await fireEvent.press(view.getByRole('button', { name: 'Edit details' }))
    await fireEvent.press(view.getByRole('button', { name: 'Save changes' }))
    if (status === 'confirmed') expect(onUpdate).not.toHaveBeenCalled()
    else expect(onUpdate).toHaveBeenCalledWith(7, { status: 'confirmed' })
    expect(view.queryByLabelText('Display name')).toBeNull()
  })
  it('compares with the payment at open even when a refresh changes its amount and cadence', async () => {
    const i18n = await initMobileI18n('en')
    const onUpdate = jest.fn(async () => 'success' as const)
    const screen = (rows: ReturnType<typeof mapRecurringItems>) => (
      <I18nextProvider i18n={i18n}><RecurringScreen state={{ status: 'loaded', rows, summary: null, refreshing: false }} onBack={jest.fn()} onRefresh={jest.fn()} onUpdate={onUpdate} /></I18nextProvider>
    )
    const view = await render(screen(mapRecurringItems({ items: [recurringItemFixture] })))
    await fireEvent.press(view.getByRole('button', { name: 'Edit details' }))
    await fireEvent.changeText(view.getByLabelText('Display name'), 'Music')
    await view.rerender(screen(mapRecurringItems({ items: [{ ...recurringItemFixture, expectedAmount: 25, cadence: 'weekly', category: null }] })))
    await fireEvent.press(view.getByRole('button', { name: 'Save changes' }))
    expect(onUpdate).toHaveBeenCalledWith(7, { displayName: 'Music' })
  })
  it('saves a fixed amount after leaving an unreadable draft in a hidden variable field', async () => {
    const i18n = await initMobileI18n('en')
    const onUpdate = jest.fn(async () => 'success' as const)
    const rows = mapRecurringItems({ items: [{ ...recurringItemFixture, amountType: 'variable', expectedAmount: null, expectedAmountMin: 10, expectedAmountMax: 20 }] })
    const view = await render(<I18nextProvider i18n={i18n}><RecurringScreen state={{ status: 'loaded', rows, summary: mapRecurringSummary(recurringSummaryFixture), refreshing: false }} categories={[]} onBack={jest.fn()} onRefresh={jest.fn()} onUpdate={onUpdate} /></I18nextProvider>)
    await fireEvent.press(view.getByRole('button', { name: 'Edit details' }))
    await fireEvent.changeText(view.getByLabelText('Minimum amount'), 'invalid')
    await fireEvent.press(view.getByRole('button', { name: 'Amount, Variable range' }))
    await fireEvent.press(view.getByRole('radio', { name: i18n.t('recurring.amountType.fixed') }))
    await fireEvent.changeText(view.getByLabelText(i18n.t('recurring.editor.expectedAmount')), '25')
    await fireEvent.press(view.getByRole('button', { name: 'Save changes' }))
    expect(onUpdate).toHaveBeenCalledWith(7, { amountType: 'fixed', expectedAmount: 25, expectedAmountMin: null, expectedAmountMax: null })
  })
  it.each([
    ['en', '1,500', 1500],
    ['pt-PT', '1.500,25', 1500.25],
    ['es', '1.500', 1500],
  ])('reads amounts in %s: %s is %s', async (language, typed, expected) => {
    const i18n = await initMobileI18n(language)
    const onUpdate = jest.fn().mockResolvedValue('success')
    const view = await render(<I18nextProvider i18n={i18n}><RecurringScreen state={{ status: 'loaded', rows: mapRecurringItems({ items: [{ ...recurringItemFixture, amountType: 'variable', expectedAmount: null, expectedAmountMin: 10, expectedAmountMax: 2000.5 }] }), summary: mapRecurringSummary(recurringSummaryFixture), refreshing: false }} categories={[]} onBack={jest.fn()} onRefresh={jest.fn()} onUpdate={onUpdate} /></I18nextProvider>)
    fireEvent.press(view.getByRole('button', { name: i18n.t('recurring.edit') }))
    await waitFor(() => expect(view.getByLabelText(i18n.t('recurring.editor.minimum'))).toBeOnTheScreen())
    expect(view.getByLabelText(i18n.t('recurring.editor.maximum')).props.value).toBe(language === 'en' ? '2000.5' : '2000,5')
    fireEvent.changeText(view.getByLabelText(i18n.t('recurring.editor.minimum')), typed)
    await waitFor(() => expect(view.getByLabelText(i18n.t('recurring.editor.minimum')).props.value).toBe(typed))
    await act(async () => { fireEvent.press(view.getByRole('button', { name: i18n.t('recurring.editor.save') })); await Promise.resolve() })
    await waitFor(() => expect(onUpdate).toHaveBeenCalledWith(7, { amountType: 'variable', expectedAmount: null, expectedAmountMin: expected, expectedAmountMax: 2000.5 }))
    view.unmount()
  })
  it('shows an error instead of saving an amount it cannot read', async () => {
    const i18n = await initMobileI18n('en')
    const onUpdate = jest.fn().mockResolvedValue('success')
    const view = await render(<I18nextProvider i18n={i18n}><RecurringScreen state={{ status: 'loaded', rows: mapRecurringItems({ items: [{ ...recurringItemFixture, amountType: 'variable', expectedAmount: null, expectedAmountMin: 10, expectedAmountMax: 20 }] }), summary: mapRecurringSummary(recurringSummaryFixture), refreshing: false }} categories={[]} onBack={jest.fn()} onRefresh={jest.fn()} onUpdate={onUpdate} /></I18nextProvider>)
    fireEvent.press(view.getByRole('button', { name: 'Edit details' }))
    await waitFor(() => expect(view.getByLabelText('Minimum amount')).toBeOnTheScreen())
    fireEvent.changeText(view.getByLabelText('Minimum amount'), '1.2.3')
    await waitFor(() => expect(view.getByLabelText('Minimum amount').props.value).toBe('1.2.3'))
    await act(async () => { fireEvent.press(view.getByRole('button', { name: 'Save changes' })); await Promise.resolve() })
    await waitFor(() => expect(view.getByText(i18n.t('recurring.validation.amount'))).toBeOnTheScreen())
    expect(onUpdate).not.toHaveBeenCalled()
    view.unmount()
  })
  it('shows someone who can only view the household the payments and nothing to change them', async () => {
    const i18n = await initMobileI18n('en')
    const rows = mapRecurringItems({ items: [{ ...recurringItemFixture, status: 'candidate' }, { ...recurringItemFixture, recurringSeriesKey: 8 }, { ...recurringItemFixture, recurringSeriesKey: 9, status: 'dismissed' }] })
    const summary = mapRecurringSummary(recurringSummaryFixture)
    const screen = (readOnly: boolean, shown = rows) => <I18nextProvider i18n={i18n}><RecurringScreen state={{ status: 'loaded', rows: shown, summary, refreshing: false }} readOnly={readOnly} onBack={jest.fn()} onRefresh={jest.fn()} /></I18nextProvider>
    const changes = { name: /Confirm|Not recurring|not recurring|Restore|Edit|Scan|Detect/ }
    const view = await render(screen(false))
    expect(view.getAllByRole('button', changes)).not.toHaveLength(0)
    // An editor that is open stays with what was typed; the refused save says why.
    await fireEvent.press(view.getAllByTestId('recurring-edit')[0]!)
    expect(view.getByLabelText('Display name')).toBeOnTheScreen()
    await fireEvent.changeText(view.getByLabelText('Display name'), 'Choir')
    await view.rerender(screen(true))
    expect(view.getByLabelText('Display name').props.value).toBe('Choir')
    await fireEvent.changeText(view.getByLabelText('Display name'), 'Music service')
    await fireEvent.press(view.getByRole('button', { name: 'Cancel' }))
    expect(view.queryByLabelText('Display name')).toBeNull()
    expect(view.getAllByText('Music service')).not.toHaveLength(0)
    expect(view.queryAllByRole('button', changes)).toHaveLength(0)
    await view.rerender(screen(true, []))
    expect(view.queryAllByRole('button', changes)).toHaveLength(0)
    await view.unmount()
    const none = await render(<I18nextProvider i18n={i18n}><RecurringScreen state={{ status: 'no-account' }} readOnly onAddAccount={jest.fn()} onBack={jest.fn()} onRefresh={jest.fn()} /></I18nextProvider>)
    expect(none.queryByRole('button')).toBeNull()
  })
  it('offers nothing on a payment from an account shared as view only', async () => {
    const i18n = await initMobileI18n('en')
    const mine = { ...recurringItemFixture, accountKey: { accountKey: 3 }, displayName: 'Gym' }
    const rows = mapRecurringItems({ items: [
      { ...recurringItemFixture, confidenceScore: 80, status: 'candidate' },
      { ...recurringItemFixture, recurringSeriesKey: 8 },
      { ...recurringItemFixture, recurringSeriesKey: 9, status: 'dismissed' },
      { ...mine, recurringSeriesKey: 10, confidenceScore: 80, status: 'candidate' },
      { ...mine, recurringSeriesKey: 11, accountKey: null },
    ] })
    const screen = (shared: number[]) => <I18nextProvider i18n={i18n}><RecurringScreen state={{ status: 'loaded', rows, summary: mapRecurringSummary(recurringSummaryFixture), refreshing: false }} readOnlyAccounts={new Set(shared)} onBack={jest.fn()} onRefresh={jest.fn()} /></I18nextProvider>
    const view = await render(screen([2]))
    expect(view.getAllByText('Music service')).not.toHaveLength(0)
    expect(view.queryAllByRole('button', { name: /(Confirm|Not|not recurring|Restore).*Music service/ })).toHaveLength(0)
    expect(view.getByRole('button', { name: 'Confirm Gym' })).toBeEnabled()
    expect(view.getAllByTestId('recurring-edit')).toHaveLength(2)
    expect(view.getByRole('button', { name: 'Scan again' })).toBeEnabled()
    // An open editor stays when the account becomes view only, and no other opens.
    await fireEvent.press(view.getAllByTestId('recurring-edit')[0]!)
    expect(view.getByLabelText('Display name')).toBeOnTheScreen()
    await view.rerender(screen([2, 3]))
    expect(view.getByLabelText('Display name')).toBeOnTheScreen()
    await fireEvent.press(view.getByRole('button', { name: 'Cancel' }))
    expect(view.getAllByTestId('recurring-edit')).toHaveLength(1)
  })
  it('disables known demo writes and exposes a non-color explanation', async () => {
    const i18n = await initMobileI18n('en')
    const rows = mapRecurringItems({ items: [{ ...recurringItemFixture, status: 'candidate' }] })
    const view = await render(<I18nextProvider i18n={i18n}><RecurringScreen state={{ status: 'loaded', rows, summary: mapRecurringSummary(recurringSummaryFixture), refreshing: false }} demoReadOnly onBack={jest.fn()} onRefresh={jest.fn()} /></I18nextProvider>)
    expect(view.getByRole('alert')).toHaveTextContent(/Demo profiles are read-only/)
    expect(view.getByRole('button', { name: 'Confirm Music service' })).toBeDisabled()
    expect(view.getByRole('button', { name: 'Edit details' })).toBeDisabled()
    expect(view.getByRole('button', { name: 'Scan again' })).toBeDisabled()
  })
  it('explains scan effects before one submission and reports localized counts', async () => {
    const i18n = await initMobileI18n('en')
    const onScan = jest.fn().mockResolvedValue({ status: 'success', counts: { created: 2, updated: 1, skipped: 3 } })
    const state = { status: 'loaded' as const, rows: mapRecurringItems({ items: [recurringItemFixture] }), summary: mapRecurringSummary(recurringSummaryFixture), refreshing: false }
    const view = await render(<I18nextProvider i18n={i18n}><RecurringScreen state={state} onBack={jest.fn()} onRefresh={jest.fn()} onScan={onScan} /></I18nextProvider>)
    fireEvent.press(view.getByRole('button', { name: 'Scan again' }))
    expect(onScan).not.toHaveBeenCalled()
    await waitFor(() => expect(view.getByRole('header', { name: 'Scan recurring activity again?' })).toBeOnTheScreen())
    expect(view.getByText(/may create new recurring candidates or update existing candidates/)).toBeOnTheScreen()
    await act(async () => { fireEvent.press(view.getByRole('button', { name: 'Start scan' })); await Promise.resolve() })
    expect(onScan).toHaveBeenCalledTimes(1)
    await waitFor(() => expect(view.getByText('Scan complete · 2 created · 1 updated · 3 skipped')).toBeOnTheScreen())
  })
  it('shows the unknown-status refresh gate without offering a blind resubmit', async () => {
    const i18n = await initMobileI18n('en')
    const rows = mapRecurringItems({ items: [{ ...recurringItemFixture, status: 'candidate' }] })
    const onRefresh = jest.fn()
    const onScan = jest.fn()
    const view = await render(<I18nextProvider i18n={i18n}><RecurringScreen state={{ status: 'loaded', rows, summary: mapRecurringSummary(recurringSummaryFixture), refreshing: false }} scanNeedsRefresh onBack={jest.fn()} onRefresh={onRefresh} onScan={onScan} /></I18nextProvider>)
    await fireEvent.press(view.getByRole('button', { name: 'Refresh' }))
    expect(onRefresh).toHaveBeenCalledTimes(1)
    expect(onScan).not.toHaveBeenCalled()
    expect(view.getByRole('alert')).toHaveTextContent(/may have completed, but its result could not be confirmed/)
    expect(view.getByRole('button', { name: 'Scan again' })).toBeDisabled()
    expect(view.getByRole('button', { name: 'Confirm Music service' })).toBeDisabled()
    expect(view.getByRole('button', { name: 'Not recurring: Music service' })).toBeDisabled()
    expect(view.getByRole('button', { name: 'Edit details' })).toBeDisabled()
  })
  it('disables row writes during a scan and marks only the scan as busy', async () => {
    const i18n = await initMobileI18n('en')
    const rows = mapRecurringItems({ items: [{ ...recurringItemFixture, status: 'candidate' }] })
    const view = await render(<I18nextProvider i18n={i18n}><RecurringScreen state={{ status: 'loaded', rows, summary: mapRecurringSummary(recurringSummaryFixture), refreshing: false }} pending={{ kind: 'detect' }} onBack={jest.fn()} onRefresh={jest.fn()} /></I18nextProvider>)
    expect(view.getByRole('button', { name: 'Scanning…' }).props.accessibilityState).toEqual({ disabled: true, busy: true })
    expect(view.getByRole('button', { name: 'Confirm Music service' })).toBeDisabled()
    expect(view.getByRole('button', { name: 'Edit details' })).toBeDisabled()
  })
})

describe('RecurringScreen in German', () => {
  it.each([
    ['biweekly', /^Abo, alle zwei Wochen/],
    // A cadence this build does not know.
    ['daily', /^Abo, unbekannte Häufigkeit/],
  ])('keeps the capital of nouns in how often a payment comes (%s)', async (cadence, words) => {
    const i18n = await initMobileI18n('de')
    const response = recurringItemsResponseSchema.parse({ items: [{ ...recurringItemFixture, cadence, confidenceScore: 80, status: 'candidate' }] })
    const view = await render(<I18nextProvider i18n={i18n}><RecurringScreen state={{ status: 'loaded', rows: mapRecurringItems(response), summary: mapRecurringSummary(recurringSummaryFixture), refreshing: false }} onBack={jest.fn()} onRefresh={jest.fn()} /></I18nextProvider>)
    expect(view.getAllByText(words).length).toBeGreaterThan(0)
  })
})

describe('RecurringScreen with values this build does not know', () => {
  it('renders a row whose type, cadence and status are new to this build', async () => {
    const i18n = await initMobileI18n('en')
    const response = recurringItemsResponseSchema.parse({ items: [{ ...recurringItemFixture, type: 'membership', cadence: 'daily', status: 'snoozed', extra: true }] })
    const rows = mapRecurringItems(response)
    const view = await render(<I18nextProvider i18n={i18n}><RecurringScreen state={{ status: 'loaded', rows, summary: mapRecurringSummary(recurringSummaryFixture), refreshing: false }} onBack={jest.fn()} onRefresh={jest.fn()} /></I18nextProvider>)
    expect(view.getByText('Status unavailable')).toBeOnTheScreen()
    expect(view.queryByRole('button', { name: /^Confirm/ })).not.toBeOnTheScreen()
  })

  it('saves a rename without sending back a type, cadence or amount it does not know', async () => {
    const i18n = await initMobileI18n('en')
    const response = recurringItemsResponseSchema.parse({ items: [{ ...recurringItemFixture, type: 'membership', cadence: 'daily', amountType: 'tiered' }] })
    const onUpdate = jest.fn().mockResolvedValue('success')
    const view = await render(<I18nextProvider i18n={i18n}><RecurringScreen state={{ status: 'loaded', rows: mapRecurringItems(response), summary: mapRecurringSummary(recurringSummaryFixture), refreshing: false }} categories={[]} onBack={jest.fn()} onRefresh={jest.fn()} onUpdate={onUpdate} /></I18nextProvider>)
    fireEvent.press(view.getByRole('button', { name: 'Edit details' }))
    await waitFor(() => expect(view.getByLabelText('Display name')).toBeOnTheScreen())
    await fireEvent.changeText(view.getByLabelText('Display name'), 'Renamed')
    await fireEvent.press(view.getByRole('button', { name: 'Save changes' }))
    expect(onUpdate).toHaveBeenCalledWith(7, { displayName: 'Renamed' })
  })
})

describe('RecurringScreen month agenda', () => {
  it('shows scheduled card installments even before any recurring series are detected', async () => {
    const i18n = await initMobileI18n('en')
    const response = recurringOccurrencesResponseSchema.parse({
      items: [],
      installments: [{ amount: 40, currency: 'EUR', date: '2026-03-05', installmentCount: 6, installmentNumber: 2, installmentPlanKey: 9, name: 'Laptop plan', status: 'projected' }],
    })
    const agenda = groupAgenda(mapRecurringOccurrences(response))
    const view = await render(<I18nextProvider i18n={i18n}><RecurringScreen state={{ status: 'loaded', rows: [], summary: null, refreshing: false, agenda, agendaMonth: '2026-03' }} onBack={jest.fn()} onRefresh={jest.fn()} /></I18nextProvider>)

    await fireEvent.press(view.getByTestId('recurring-day-2026-03-05'))
    expect(view.getByText('Laptop plan')).toBeOnTheScreen()
    expect(view.getByLabelText('Installment 2 of 6')).toBeOnTheScreen()
    expect(view.getByText('€40.00')).toBeOnTheScreen()
  })

  it('marks the days with payments and lists the payments of the chosen day, each with its state', async () => {
    const i18n = await initMobileI18n('en')
    const agenda = groupAgenda(mapRecurringOccurrences({ items: [
      { seriesKey: 1, name: 'Rent', date: '2026-03-05T00:00:00.000Z', expectedAmount: 850, status: 'overdue', currency: 'EUR' },
      { seriesKey: 2, name: 'Internet', date: '2026-03-05T00:00:00.000Z', expectedAmount: 39.9, status: 'paid', currency: 'EUR' },
      { seriesKey: 3, name: 'Gym', date: '2026-03-12T00:00:00.000Z', expectedAmount: 30, status: 'projected', currency: 'EUR' },
    ] }))
    const view = await render(<I18nextProvider i18n={i18n}><RecurringScreen state={{ status: 'loaded', rows: mapRecurringItems({ items: [recurringItemFixture] }), summary: mapRecurringSummary(recurringSummaryFixture), refreshing: false, agenda, agendaMonth: '2026-03' }} onBack={jest.fn()} onRefresh={jest.fn()} onAgendaMonthChange={jest.fn()} /></I18nextProvider>)

    expect(view.getByRole('header', { name: 'Calendar' })).toBeOnTheScreen()
    expect(view.getByText('March 2026')).toBeOnTheScreen()
    expect(view.queryByText('Rent')).not.toBeOnTheScreen()
    expect(view.getByRole('button', { name: 'March 12, 2026, 1 payment, €30.00' })).toBeOnTheScreen()
    await fireEvent.press(view.getByRole('button', { name: 'March 5, 2026, 2 payments, €889.90' }))
    expect(view.getByRole('header', { name: 'Thursday, March 5' })).toBeOnTheScreen()
    expect(view.queryByText('Gym')).not.toBeOnTheScreen()
    expect(view.getByText('Rent')).toBeOnTheScreen()
    expect(view.getByText('Overdue')).toBeOnTheScreen()
    expect(view.getByText('Paid')).toBeOnTheScreen()
    expect(view.getByText('€850.00')).toBeOnTheScreen()
  })

  it('goes back to today and its month', async () => {
    jest.spyOn(Date, 'now').mockReturnValue(new Date(2026, 6, 20, 12).getTime())
    const i18n = await initMobileI18n('en')
    const onAgendaMonthChange = jest.fn()
    const view = await render(<I18nextProvider i18n={i18n}><RecurringScreen state={{ status: 'loaded', rows: mapRecurringItems({ items: [recurringItemFixture] }), summary: mapRecurringSummary(recurringSummaryFixture), refreshing: false, agenda: [], agendaMonth: '2026-03' }} onBack={jest.fn()} onRefresh={jest.fn()} onAgendaMonthChange={onAgendaMonthChange} /></I18nextProvider>)
    await fireEvent.press(view.getByTestId('recurring-day-2026-03-05'))
    await fireEvent.press(view.getByRole('button', { name: 'Today' }))
    expect(onAgendaMonthChange).toHaveBeenCalledWith('2026-07')
    expect(view.getByRole('header', { name: 'Monday, July 20' })).toBeOnTheScreen()
    jest.restoreAllMocks()
  })

  it('shows six upcoming payments, and the rest on request', async () => {
    jest.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-07-20T12:00:00.000Z'))
    const i18n = await initMobileI18n('en')
    const items = Array.from({ length: 8 }, (_, index) => ({ ...recurringItemFixture, recurringSeriesKey: 10 + index, displayName: `Bill ${index + 1}`, nextExpectedAt: `2026-08-0${index + 1}T00:00:00.000Z` }))
    const view = await render(<I18nextProvider i18n={i18n}><RecurringScreen state={{ status: 'loaded', rows: mapRecurringItems({ items }), summary: mapRecurringSummary(recurringSummaryFixture), refreshing: false }} onBack={jest.fn()} onRefresh={jest.fn()} /></I18nextProvider>)
    const upcoming = () => within(view.getByTestId('recurring-upcoming'))
    expect(upcoming().queryByText('Bill 7')).toBeNull()
    await fireEvent.press(view.getByRole('button', { name: '2 more' }))
    expect(upcoming().getByText('Bill 8')).toBeOnTheScreen()
    jest.restoreAllMocks()
  })

  it('moves to the next and previous month', async () => {
    const i18n = await initMobileI18n('en')
    const onAgendaMonthChange = jest.fn()
    const view = await render(<I18nextProvider i18n={i18n}><RecurringScreen state={{ status: 'loaded', rows: mapRecurringItems({ items: [recurringItemFixture] }), summary: mapRecurringSummary(recurringSummaryFixture), refreshing: false, agenda: [], agendaMonth: '2026-03' }} onBack={jest.fn()} onRefresh={jest.fn()} onAgendaMonthChange={onAgendaMonthChange} /></I18nextProvider>)

    fireEvent.press(view.getByRole('button', { name: 'Next month' }))
    expect(onAgendaMonthChange).toHaveBeenCalledWith('2026-04')
    fireEvent.press(view.getByRole('button', { name: 'Previous month' }))
    expect(onAgendaMonthChange).toHaveBeenCalledWith('2026-02')
  })
})
