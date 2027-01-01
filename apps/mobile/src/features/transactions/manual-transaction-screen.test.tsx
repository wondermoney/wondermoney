import { fireEvent, render } from '@testing-library/react-native'
import { I18nextProvider } from 'react-i18next'

import { initMobileI18n } from '@/lib/i18n'
import { chooseSwissFranc, serverCurrencies } from '@/test/currency-picker'
import { inTimeZone } from '@/test/time-zone'

import { ManualTransactionScreen, type ManualTransactionScreenProps } from './manual-transaction-screen'

// DateField is a native picker; a text input stands in so the form stays drivable here.
jest.mock('@/components/ui/date-field', () => jest.requireActual('./test-date-field'))

/** Opens a select row's sheet and picks one option. */
const choose = async (view: Awaited<ReturnType<typeof render>>, field: string, option: string | RegExp) => {
  await fireEvent.press(view.getByRole('button', { name: new RegExp(`^${field.replace(/[()]/g, '\\$&')},`) }))
  await fireEvent.press(view.getByRole('radio', { name: option }))
}

const account = { accountId: 7, accountName: 'Everyday', institutionDisplayName: null, isOwnedByViewer: true, isPrivate: false, originalBalance: 100, convertedBalance: 100, originalCurrencyCode: 'EUR', primaryCurrencyCode: 'EUR', refreshedAt: null, source: 'manual' as const, csvImportFormat: null }
const baseProps: ManualTransactionScreenProps = {
  accounts: [account],
  categories: [{ id: 4, name: 'Food', system: true, color: null, glyph: '□', countsAsSpending: true, children: [] }],
  types: [{ transactionTypeKey: 3, name: 'payment' }],
  currencies: [{ currencyKey: 151, code: 'EUR', description: 'Euro' }],
  merchants: [{ transactionMerchantKey: 9, name: 'Cafe' }],
  merchantSearchStatus: 'loaded',
  initialAccountId: 7,
  loading: false,
  metadataError: false,
  pending: false,
  outcome: null,
  onMerchantSearch: jest.fn(),
  onBack: jest.fn(),
  onEdit: jest.fn(),
  onSubmit: jest.fn().mockResolvedValue(undefined),
  onInspect: jest.fn(),
}

const renderScreen = async (overrides: Partial<ManualTransactionScreenProps> = {}, language = 'en') => {
  const i18n = await initMobileI18n(language)
  const props = { ...baseProps, ...overrides }
  const view = await render(<I18nextProvider i18n={i18n}><ManualTransactionScreen {...props} /></I18nextProvider>)
  const rerender = async (next: Partial<ManualTransactionScreenProps>) => view.rerender(<I18nextProvider i18n={i18n}><ManualTransactionScreen {...props} {...next} /></I18nextProvider>)
  return { view, props, i18n, rerender }
}

/** Everything but the merchant: the type starts on the kind's default, the currency on the account's. */
const fillAmount = async (view: Awaited<ReturnType<typeof renderScreen>>['view'], value = '12.50') => {
  await fireEvent.changeText(view.getByLabelText('Settlement amount'), value)
}

const completeRequiredFields = async (view: Awaited<ReturnType<typeof renderScreen>>['view']) => {
  await choose(view, 'Transaction type', 'Payment')
  await fillAmount(view)
  await choose(view, 'Settlement currency', /EUR/)
  await choose(view, 'Existing merchant', 'Cafe')
}

describe('manual transaction screen', () => {
  it("names currencies in the reader's language and finds one by its name", async () => {
    const { view } = await renderScreen({ currencies: serverCurrencies }, 'pt-PT')
    const name = await chooseSwissFranc(view, /^Moeda de liquidação,/)
    expect(view.getByRole('button', { name: `Moeda de liquidação, ${name}` })).toBeOnTheScreen()
  })

  it('lets the user retry unavailable transaction details', async () => {
    const onRetryMetadata = jest.fn().mockResolvedValue(undefined)
    const { view } = await renderScreen({ metadataError: true, onRetryMetadata })
    await fireEvent.press(view.getByRole('button', { name: 'Retry' }))
    expect(onRetryMetadata).toHaveBeenCalledTimes(1)
  })

  it('asks what the account was charged when no rate converts the amount, and sends both amounts', async () => {
    const onSubmit = jest.fn().mockResolvedValue(undefined)
    const { view, rerender } = await renderScreen({ onSubmit, currencies: [...baseProps.currencies, { currencyKey: 150, code: 'USD', description: 'US Dollar' }] })
    await choose(view, 'Transaction type', 'Payment')
    await fillAmount(view)
    await choose(view, 'Settlement currency', /USD/)
    await choose(view, 'Existing merchant', 'Cafe')
    expect(view.queryByLabelText('Amount charged in EUR')).toBeNull()
    await fireEvent.press(view.getByRole('button', { name: 'Review transaction' }))
    await fireEvent.press(view.getByRole('button', { name: 'Confirm and record' }))

    await rerender({ outcome: 'charged-amount' })
    expect(view.getByText(/There is no exchange rate for this date/)).toBeOnTheScreen()
    await fireEvent.press(view.getByRole('button', { name: 'Edit details' }))
    await rerender({ outcome: null })

    expect(view.getByRole('button', { name: 'Review transaction' })).toBeDisabled()
    await fireEvent.changeText(view.getByLabelText('Amount charged in EUR'), '11.20')
    await fireEvent.press(view.getByRole('button', { name: 'Review transaction' }))
    await fireEvent.press(view.getByRole('button', { name: 'Confirm and record' }))
    expect(onSubmit).toHaveBeenLastCalledWith(expect.objectContaining({
      payload: expect.objectContaining({ settlementAmount: '11.20', settlementCurrencyId: '151', originalAmount: '12.50', originalCurrencyId: '150' }),
    }))
  })

  it('selects the default transaction type once its metadata loads', async () => {
    const { view, rerender } = await renderScreen({ types: [], loading: true })
    await rerender({ types: baseProps.types, loading: false })

    expect(view.getByRole('button', { name: 'Transaction type, Payment' })).toBeOnTheScreen()
    await fillAmount(view)
    await choose(view, 'Existing merchant', 'Cafe')
    expect(view.getByRole('button', { name: 'Review transaction' })).toBeEnabled()
  })

  it('moves from form to an explicit localized review and submits the frozen payload once', async () => {
    const submit = jest.fn().mockResolvedValue(undefined)
    const { view } = await renderScreen({ onSubmit: submit })
    await completeRequiredFields(view)
    expect(view.getByTestId('transaction-create-category')).toHaveAccessibleName('Category (optional), No category')
    await choose(view, 'Category (optional)', 'Food')
    expect(view.getByTestId('transaction-create-category')).toHaveAccessibleName('Category (optional), Food')
    await fireEvent.changeText(view.getByLabelText('Description (optional)'), '  Lunch  ')
    await fireEvent.press(view.getByRole('button', { name: 'Review transaction' }))
    expect(view.getByRole('header', { name: 'Review before recording' })).toBeOnTheScreen()
    expect(view.queryByTestId('transaction-create-category')).toBeNull()
    expect(view.getByText(/This will subtract/)).toBeOnTheScreen()
    await fireEvent.press(view.getByRole('button', { name: 'Confirm and record' }))
    expect(submit).toHaveBeenCalledTimes(1)
    expect(submit).toHaveBeenCalledWith(expect.objectContaining({ accountId: 7, payload: expect.objectContaining({ transactionTypeId: '3', settlementAmount: '12.50', settlementCurrencyId: '151', transactionMerchantId: 9, categoryId: '4', description: 'Lunch' }) }))
    view.unmount()
  })

  describe.each(['Pacific/Honolulu', 'UTC', 'Pacific/Tongatapu'])('with the phone in %s', (zone) => {
    inTimeZone(zone)

    it('reviews the entry on the day it is dated', async () => {
      const { view } = await renderScreen()
      const today = new Intl.DateTimeFormat('en', { dateStyle: 'long' }).format(new Date())
      await completeRequiredFields(view)
      await fireEvent.press(view.getByRole('button', { name: 'Review transaction' }))
      expect(view.getByText(today)).toBeOnTheScreen()
      view.unmount()
    })
  })

  it('evaluates an arithmetic expression typed into the amount', async () => {
    const submit = jest.fn().mockResolvedValue(undefined)
    const { view } = await renderScreen({ onSubmit: submit })
    await choose(view, 'Transaction type', 'Payment')
    await fireEvent.changeText(view.getByLabelText('Settlement amount'), '12.40+3.15')
    expect(view.getByText('= 15.55')).toBeOnTheScreen()
    await choose(view, 'Settlement currency', /EUR/)
    await choose(view, 'Existing merchant', 'Cafe')
    await fireEvent.press(view.getByRole('button', { name: 'Review transaction' }))
    await fireEvent.press(view.getByRole('button', { name: 'Confirm and record' }))
    expect(submit).toHaveBeenCalledWith(expect.objectContaining({ payload: expect.objectContaining({ settlementAmount: '15.55' }) }))
    view.unmount()
  })

  it.each([['JPY', 88, '33'], ['KWD', 90, '33.333']])('records a sum typed before %s was chosen in its decimals', async (code, currencyKey, expected) => {
    const submit = jest.fn().mockResolvedValue(undefined)
    const { view } = await renderScreen({ onSubmit: submit, currencies: [...baseProps.currencies, { currencyKey, code, description: null }] })
    await choose(view, 'Transaction type', 'Payment')
    await fillAmount(view, '100/3')
    await fireEvent(view.getByLabelText('Settlement amount'), 'blur')
    expect(view.getByLabelText('Settlement amount').props.value).toBe('33.33')
    await choose(view, 'Settlement currency', new RegExp(code))
    expect(view.getByLabelText('Settlement amount').props.value).toBe(expected)
    await choose(view, 'Existing merchant', 'Cafe')
    await fireEvent.press(view.getByRole('button', { name: 'Review transaction' }))
    await fireEvent.press(view.getByRole('button', { name: 'Confirm and record' }))
    expect(submit).toHaveBeenCalledWith(expect.objectContaining({ payload: expect.objectContaining({ settlementAmount: expected, settlementCurrencyId: String(currencyKey) }) }))
    view.unmount()
  })

  it.each([
    ['EUR', '33.33', 'JPY', '33'],
    ['JPY', '33', 'EUR', '33.33'],
  ])('works a sum out again when %s (%s) becomes %s after a failed save', async (from, before, to, after) => {
    const submit = jest.fn().mockResolvedValue(undefined)
    const { view, rerender } = await renderScreen({ onSubmit: submit, currencies: [...baseProps.currencies, { currencyKey: 88, code: 'JPY', description: null }] })
    await choose(view, 'Transaction type', 'Payment')
    await choose(view, 'Settlement currency', new RegExp(from))
    await fillAmount(view, '100/3')
    await fireEvent(view.getByLabelText('Settlement amount'), 'blur')
    expect(view.getByLabelText('Settlement amount').props.value).toBe(before)
    await choose(view, 'Existing merchant', 'Cafe')
    await fireEvent.press(view.getByRole('button', { name: 'Review transaction' }))
    await fireEvent.press(view.getByRole('button', { name: 'Confirm and record' }))
    await rerender({ outcome: 'access' })
    await fireEvent.press(view.getByRole('button', { name: 'Edit details' }))
    await rerender({ outcome: null })

    await choose(view, 'Settlement currency', new RegExp(to))
    expect(view.getByLabelText('Settlement amount').props.value).toBe(after)
    await fireEvent.press(view.getByRole('button', { name: 'Review transaction' }))
    await fireEvent.press(view.getByRole('button', { name: 'Confirm and record' }))
    expect(submit).toHaveBeenLastCalledWith(expect.objectContaining({ payload: expect.objectContaining({ settlementAmount: after }) }))
    view.unmount()
  })

  it('tags a new transaction, creating a tag inline, and shows the tags in the review', async () => {
    const submit = jest.fn().mockResolvedValue(undefined)
    const onCreateTag = jest.fn().mockResolvedValue({ tag: { tagKey: 12, name: 'Holiday', color: '#94a3b8' } })
    const { view } = await renderScreen({ onSubmit: submit, onCreateTag, tags: { status: 'loaded', tags: [{ tagKey: 5, name: 'Trip', color: '#ef4444' }] } })
    await completeRequiredFields(view)
    await fireEvent.press(view.getByRole('button', { name: 'Tags (optional), None' }))
    await fireEvent.press(view.getByRole('checkbox', { name: 'Trip' }))
    await fireEvent.changeText(view.getByLabelText('New tag'), 'Holiday')
    await fireEvent.press(view.getByRole('button', { name: 'Create \u201cHoliday\u201d' }))
    expect(await view.findByRole('checkbox', { name: 'Holiday' })).toBeChecked()
    await fireEvent.press(view.getByRole('button', { name: 'Done' }))
    expect(view.getByRole('button', { name: 'Tags (optional), Trip, Holiday' })).toBeOnTheScreen()
    await fireEvent.press(view.getByRole('button', { name: 'Review transaction' }))
    expect(view.getByText('Trip, Holiday')).toBeOnTheScreen()
    await fireEvent.press(view.getByRole('button', { name: 'Confirm and record' }))
    expect(submit).toHaveBeenCalledWith(expect.objectContaining({ payload: expect.objectContaining({ tagIds: [5, 12] }) }))
    view.unmount()
  })

  it('offers no Tags row while the tag list is unavailable', async () => {
    const { view } = await renderScreen({ onCreateTag: jest.fn(), tags: { status: 'error' } })
    expect(view.queryByRole('button', { name: /^Tags \(optional\)/ })).toBeNull()
    view.unmount()
  })

  it('lets the user retry an unavailable tag list while entering a transaction', async () => {
    const onRetry = jest.fn()
    const { view } = await renderScreen({ onCreateTag: jest.fn(), tags: { status: 'error', onRetry } })
    await fireEvent.press(view.getByRole('button', { name: /^Tags \(optional\)/ }))
    expect(view.getByRole('alert')).toHaveTextContent(/tag/i)
    await fireEvent.press(view.getByRole('button', { name: 'Retry' }))
    expect(onRetry).toHaveBeenCalledTimes(1)
  })

  it('distinguishes search errors from no matches and requires an explicit create intent while search is unavailable', async () => {
    const { view: unavailable } = await renderScreen({ merchants: [], merchantSearchStatus: 'error' })
    await fireEvent.changeText(unavailable.getByLabelText('Merchant name or search'), 'New shop')
    expect(unavailable.getByRole('alert')).toHaveTextContent(/search is unavailable/i)
    expect(unavailable.queryByText(/No existing merchants match/)).toBeNull()
    expect(unavailable.getByRole('button', { name: 'Review transaction' }).props.accessibilityState.disabled).toBe(true)
    await fillAmount(unavailable)
    expect(unavailable.getByRole('button', { name: 'Review transaction' }).props.accessibilityState.disabled).toBe(true)
    await fireEvent.press(unavailable.getByRole('button', { name: 'Create new merchant' }))
    expect(unavailable.getByRole('button', { name: 'Review transaction' }).props.accessibilityState.disabled).toBe(false)
    unavailable.unmount()

    const { view: noMatches } = await renderScreen({ merchants: [], merchantSearchStatus: 'loaded' })
    await fillAmount(noMatches)
    await fireEvent.changeText(noMatches.getByLabelText('Merchant name or search'), 'Unique shop')
    expect(noMatches.getByText(/No existing merchants match/)).toBeOnTheScreen()
    expect(noMatches.queryByRole('alert')).toBeNull()
    expect(noMatches.getByRole('button', { name: 'Review transaction' }).props.accessibilityState.disabled).toBe(false)
    noMatches.unmount()
  })

  it('preserves a selected existing merchant across loading and transient search failure', async () => {
    const { view, rerender } = await renderScreen()
    await fillAmount(view)
    await choose(view, 'Existing merchant', 'Cafe')
    await fireEvent.changeText(view.getByLabelText('Merchant name or search'), 'another')
    await rerender({ merchants: [], merchantSearchStatus: 'loading' })
    expect(view.getByText('Selected existing merchant: Cafe')).toBeOnTheScreen()
    expect(view.getByRole('button', { name: 'Review transaction' }).props.accessibilityState.disabled).toBe(false)
    await rerender({ merchants: [], merchantSearchStatus: 'error' })
    expect(view.getByRole('button', { name: 'Existing merchant, Cafe' })).toBeOnTheScreen()
    expect(view.getByText('Selected existing merchant: Cafe')).toBeOnTheScreen()
    view.unmount()
  })

  it('marks only the active submit control busy while other disabled controls remain not busy', async () => {
    const { view, rerender } = await renderScreen()
    await completeRequiredFields(view)
    await fireEvent.press(view.getByRole('button', { name: 'Review transaction' }))
    await rerender({ pending: true })
    expect(view.getByRole('button', { name: 'Recording…' }).props.accessibilityState).toMatchObject({ disabled: true, busy: true })
    expect(view.getByRole('button', { name: 'Edit details' }).props.accessibilityState).toMatchObject({ disabled: true, busy: false })
    expect(view.getByRole('button', { name: 'Close' }).props.accessibilityState).toMatchObject({ disabled: true, busy: false })
    view.unmount()
  })

  it('exposes accessible controls in Spanish and keeps ordinary disabled controls not busy', async () => {
    const { view } = await renderScreen({ pending: true }, 'es')
    expect(view.getByRole('button', { name: 'Cerrar' }).props.accessibilityState.disabled).toBe(true)
    expect(view.getByRole('button', { name: 'Cerrar' }).props.accessibilityState.busy).toBe(false)
    expect(view.getByRole('button', { name: 'Revisar transacción' }).props.accessibilityState.disabled).toBe(true)
    expect(view.getByRole('button', { name: 'Revisar transacción' }).props.accessibilityState.busy).toBe(false)
    expect(view.getByLabelText('Importe de liquidación')).toBeOnTheScreen()
    view.unmount()
  })

  it('leads with the kind, maps it onto the server types, and keeps the save disabled until the form is valid', async () => {
    const types = [
      { transactionTypeKey: 3, name: 'payment' },
      { transactionTypeKey: 4, name: 'card_payment' },
      { transactionTypeKey: 5, name: 'deposit' },
      { transactionTypeKey: 6, name: 'transfer_out' },
    ]
    const submit = jest.fn().mockResolvedValue(undefined)
    const { view } = await renderScreen({ types, onSubmit: submit })
    // Expense opens on card payment; the currency follows the account (EUR).
    expect(view.getByRole('tab', { name: 'Expense' })).toBeSelected()
    expect(view.getByRole('button', { name: 'Transaction type, Card payment' })).toBeOnTheScreen()
    expect(view.getByRole('button', { name: 'Settlement currency, EUR · Euro' })).toBeOnTheScreen()
    const save = () => view.getByRole('button', { name: 'Review transaction' })
    expect(save().props.accessibilityState.disabled).toBe(true)

    await fireEvent.press(view.getByRole('tab', { name: 'Income' }))
    expect(view.getByRole('button', { name: 'Transaction type, Deposit' })).toBeOnTheScreen()
    await fireEvent.press(view.getByRole('tab', { name: 'Transfer' }))
    expect(view.getByRole('button', { name: 'Transaction type, Transfer out' })).toBeOnTheScreen()

    // A wrong amount says so under the figure; a comma is a decimal point.
    await fillAmount(view, '0')
    expect(view.getByText('Enter an amount greater than zero, without a sign.')).toBeOnTheScreen()
    await fillAmount(view, '12,5')
    expect(view.queryByText('Enter an amount greater than zero, without a sign.')).toBeNull()
    await choose(view, 'Existing merchant', 'Cafe')
    expect(save().props.accessibilityState.disabled).toBe(false)
    await fireEvent.press(save())
    await fireEvent.press(view.getByRole('button', { name: 'Confirm and record' }))
    expect(submit).toHaveBeenCalledWith(expect.objectContaining({ payload: expect.objectContaining({ transactionTypeId: '6', settlementAmount: '12.5', settlementCurrencyId: '151' }) }))
    view.unmount()
  })

  it.each([
    ['pt-PT', '1.234,56', '1234.56'],
    ['es', '1.000', '1000'],
    ['en', '1.000', '1.000'],
    ['en', '1,000', '1000'],
  ])('reads the amount in %s: %s is %s', async (language, typed, expected) => {
    const submit = jest.fn().mockResolvedValue(undefined)
    const { view, i18n } = await renderScreen({ onSubmit: submit }, language)
    await fireEvent.changeText(view.getByLabelText(i18n.t('transactionCreate.amount')), typed)
    await choose(view, i18n.t('transactionCreate.existingMerchant'), 'Cafe')
    await fireEvent.press(view.getByRole('button', { name: i18n.t('transactionCreate.review') }))
    await fireEvent.press(view.getByRole('button', { name: i18n.t('transactionCreate.confirm') }))
    expect(submit).toHaveBeenCalledWith(expect.objectContaining({ payload: expect.objectContaining({ settlementAmount: expected }) }))
    view.unmount()
  })

  it('shows an error instead of reviewing an amount it cannot read', async () => {
    const { view, i18n } = await renderScreen({}, 'pt-PT')
    await fireEvent.changeText(view.getByLabelText(i18n.t('transactionCreate.amount')), '1.2.3')
    expect(view.getByText(i18n.t('transactionCreate.errors.amount'))).toBeOnTheScreen()
    await choose(view, i18n.t('transactionCreate.existingMerchant'), 'Cafe')
    expect(view.getByRole('button', { name: i18n.t('transactionCreate.review') }).props.accessibilityState.disabled).toBe(true)
    view.unmount()
  })
})

describe('what the transaction form reports as changed', () => {
  const types = [{ transactionTypeKey: 3, name: 'payment' }, { transactionTypeKey: 4, name: 'deposit' }]

  it('is nothing for the account, type, currency and date it fills in, also when they load late', async () => {
    const onDirtyChange = jest.fn()
    const { view, rerender } = await renderScreen({ onDirtyChange, loading: true, accounts: [], types: [], currencies: [] })
    await rerender({ loading: false, accounts: [account], types, currencies: baseProps.currencies })
    expect(view.getByRole('button', { name: /^Settlement currency, EUR/ })).toBeOnTheScreen()
    await choose(view, 'Settlement currency', /EUR/)
    expect(onDirtyChange).toHaveBeenCalledWith(false)
    expect(onDirtyChange).not.toHaveBeenCalledWith(true)
  })

  it('is a typed amount until it is taken back', async () => {
    const onDirtyChange = jest.fn()
    const { view } = await renderScreen({ onDirtyChange })
    await fillAmount(view)
    expect(onDirtyChange).toHaveBeenLastCalledWith(true)
    await fillAmount(view, '')
    expect(onDirtyChange).toHaveBeenLastCalledWith(false)
  })

  it('is another kind, category or date', async () => {
    const onDirtyChange = jest.fn()
    const { view } = await renderScreen({ onDirtyChange, types })
    await fireEvent.press(view.getByRole('tab', { name: 'Income' }))
    expect(onDirtyChange).toHaveBeenLastCalledWith(true)
    await fireEvent.press(view.getByRole('tab', { name: 'Expense' }))
    expect(onDirtyChange).toHaveBeenLastCalledWith(false)
    await fireEvent.press(view.getByTestId('transaction-create-category'))
    await fireEvent.press(view.getByRole('radio', { name: 'Food' }))
    expect(onDirtyChange).toHaveBeenLastCalledWith(true)
    await fireEvent.press(view.getByTestId('transaction-create-category'))
    await fireEvent.press(view.getByRole('radio', { name: 'No category' }))
    expect(onDirtyChange).toHaveBeenLastCalledWith(false)
    await fireEvent.changeText(view.getByLabelText('Date'), '2026-01-02')
    expect(onDirtyChange).toHaveBeenLastCalledWith(true)
  })

  it('stays on the review and after a refused save, and is nothing once the payment may be saved', async () => {
    const onDirtyChange = jest.fn()
    const { view, rerender } = await renderScreen({ onDirtyChange })
    await completeRequiredFields(view)
    await fireEvent.press(view.getByRole('button', { name: 'Review transaction' }))
    expect(onDirtyChange).toHaveBeenLastCalledWith(true)
    await rerender({ outcome: 'cancelled' })
    expect(onDirtyChange).toHaveBeenLastCalledWith(true)
    await rerender({ outcome: 'unknown' })
    expect(onDirtyChange).toHaveBeenLastCalledWith(false)
  })
})
