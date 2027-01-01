import { fireEvent, render, waitFor } from '@testing-library/react-native'
import { I18nextProvider } from 'react-i18next'

import { initMobileI18n } from '@/lib/i18n'
import { chooseSwissFranc, serverCurrencies } from '@/test/currency-picker'

import { LoanCreateScreen, type LoanCreateScreenProps } from './loan-create-screen'

const currencies = [{ currencyKey: 1, code: 'EUR', description: 'Euro' }, { currencyKey: 2, code: 'USD', description: 'US Dollar' }]

const renderScreen = async (overrides: Partial<LoanCreateScreenProps> = {}, language = 'en') => {
  const i18n = await initMobileI18n(language)
  const props: LoanCreateScreenProps = { currencies, loading: false, metadataError: false, pending: false, outcome: null, onBack: jest.fn(), onCreate: jest.fn().mockResolvedValue(undefined), ...overrides }
  return { props, view: await render(<I18nextProvider i18n={i18n}><LoanCreateScreen {...props} /></I18nextProvider>) }
}

/** Opens a select row's sheet and picks one option. */
const choose = async (view: Awaited<ReturnType<typeof renderScreen>>['view'], field: string, option: string) => {
  await fireEvent.press(view.getByRole('button', { name: new RegExp(`^${field},`) }))
  await fireEvent.press(view.getByRole('radio', { name: option }))
}

async function fillRequiredFields(view: Awaited<ReturnType<typeof renderScreen>>['view']) {
  await fireEvent.changeText(view.getByLabelText('Name'), 'Home loan')
  await choose(view, 'Loan type', 'Mortgage')
  await choose(view, 'Currency', 'EUR · Euro')
  await fireEvent.changeText(view.getByLabelText('Opening principal balance'), '250000')
  await fireEvent.changeText(view.getByLabelText('Start date'), '2026-01-01')
}

describe('LoanCreateScreen', () => {
  it('uses the profile currency and personal loan default and submits the selected terms', async () => {
    const { props, view } = await renderScreen({ defaultCurrency: 'USD' })
    await fireEvent.changeText(view.getByLabelText('Name'), 'Car')
    await fireEvent.changeText(view.getByLabelText('Opening principal balance'), '1000')
    await fireEvent.changeText(view.getByLabelText('Start date'), '2026-01-31')
    await fireEvent.changeText(view.getByLabelText('Term, months (optional)'), '1')
    expect(view.getByText('Maturity date Feb 28, 2026')).toBeOnTheScreen()
    await choose(view, 'Rate type', 'Variable')
    await choose(view, 'Amortization method', 'Constant principal (SAC)')
    await fireEvent.changeText(view.getByLabelText('Original loan amount'), '900')
    expect(view.getByRole('button', { name: 'Add loan' })).toBeDisabled()
    await fireEvent.changeText(view.getByLabelText('Original loan amount'), '1500')
    await fireEvent.press(view.getByRole('button', { name: 'Add loan' }))
    await waitFor(() => expect(props.onCreate).toHaveBeenCalledWith(expect.objectContaining({
      type: 'PERSONAL_LOAN', currencyKey: 2, originalPrincipal: 1500, rateType: 'VARIABLE',
      amortizationMethod: 'CONSTANT_PRINCIPAL', maturityDate: '2026-02-28',
    })))
  })

  it("shows the maturity in the reader's language", async () => {
    const { view } = await renderScreen({}, 'de')
    await fireEvent.changeText(view.getByLabelText('Beginn'), '2026-01-31')
    await fireEvent.changeText(view.getByLabelText('Laufzeit in Monaten (optional)'), '1')
    expect(view.getByText(/28\.02\.2026/)).toBeOnTheScreen()
  })

  it('lets the user retry a failed currency lookup', async () => {
    const onRetryMetadata = jest.fn().mockResolvedValue(undefined)
    const { view } = await renderScreen({ currencies: [], metadataError: true, onRetryMetadata })
    await fireEvent.press(view.getByRole('button', { name: 'Retry' }))
    expect(onRetryMetadata).toHaveBeenCalledTimes(1)
  })
  it('submits the full required payload once every required field is filled', async () => {
    const onCreate = jest.fn().mockResolvedValue(undefined)
    const { view } = await renderScreen({ onCreate })
    await fillRequiredFields(view)
    await fireEvent.press(view.getByRole('button', { name: 'Add loan' }))
    await waitFor(() => expect(onCreate).toHaveBeenCalledWith({
      name: 'Home loan',
      type: 'MORTGAGE',
      amortizationMethod: 'FRENCH',
      rateType: 'FIXED',
      currencyKey: 1,
      openingPrincipalBalance: 250_000,
      openingBalanceDate: '2026-01-01',
      includeInNetWorth: true,
    }))
  })

  it('secures the new loan against a chosen asset, and leaves the field out for None', async () => {
    const onCreate = jest.fn().mockResolvedValue(undefined)
    const { view } = await renderScreen({ onCreate, securedAssets: [{ key: 9, name: 'Family home' }, { key: 2, name: 'Car' }] })
    await fillRequiredFields(view)
    expect(view.getByRole('button', { name: 'Secured against, None' })).toBeOnTheScreen()
    await choose(view, 'Secured against', 'Family home')
    await fireEvent.press(view.getByRole('button', { name: 'Add loan' }))
    await waitFor(() => expect(onCreate).toHaveBeenLastCalledWith(expect.objectContaining({ securedAssetKey: 9 })))
    await choose(view, 'Secured against', 'None')
    await fireEvent.press(view.getByRole('button', { name: 'Add loan' }))
    await waitFor(() => expect(onCreate).toHaveBeenCalledTimes(2))
    expect(onCreate.mock.calls[1][0]).not.toHaveProperty('securedAssetKey')
  })

  it('leaves Secured against out when the household has no asset to offer', async () => {
    const { view } = await renderScreen()
    expect(view.queryByRole('button', { name: /^Secured against,/ })).not.toBeOnTheScreen()
  })

  it('includes trimmed optional fields only when filled', async () => {
    const onCreate = jest.fn().mockResolvedValue(undefined)
    const { view } = await renderScreen({ onCreate })
    await fillRequiredFields(view)
    await fireEvent.changeText(view.getByLabelText('Provider (optional)'), 'Wonder Bank')
    await fireEvent.changeText(view.getByLabelText('Monthly installment (optional)'), '1200')
    const paymentDay = view.getByLabelText('Payment day (optional)')
    await fireEvent.changeText(paymentDay, '32')
    expect(view.getByText('Enter a whole number from 1 to 31.')).toBeOnTheScreen()
    expect(view.getByRole('button', { name: 'Add loan' })).toBeDisabled()
    await fireEvent.changeText(paymentDay, '31')
    await fireEvent.changeText(view.getByLabelText('Annual interest rate, % (optional)'), '4.5')
    await fireEvent.changeText(view.getByLabelText('Term, months (optional)'), '360')
    await fireEvent.changeText(view.getByLabelText('Notes (optional)'), 'Fixed rate')
    await fireEvent.press(view.getByRole('button', { name: 'Add loan' }))
    await waitFor(() => expect(onCreate).toHaveBeenCalledWith(expect.objectContaining({
      providerName: 'Wonder Bank', regularPaymentAmount: 1200, paymentDayOfMonth: 31, annualInterestRateBps: 450, termMonths: 360, maturityDate: '2056-01-01', notes: 'Fixed rate',
    })))
  })

  it('requires a term the server can schedule', async () => {
    const onCreate = jest.fn().mockResolvedValue(undefined)
    const { view } = await renderScreen({ onCreate })
    await fillRequiredFields(view)
    const term = view.getByLabelText('Term, months (optional)')
    await fireEvent.changeText(term, '1201')
    expect(view.getByText('Enter a whole number from 1 to 1200 months.')).toBeOnTheScreen()
    expect(view.getByRole('button', { name: 'Add loan' })).toBeDisabled()
    await fireEvent.changeText(term, '1200')
    await fireEvent.press(view.getByRole('button', { name: 'Add loan' }))
    await waitFor(() => expect(onCreate).toHaveBeenCalledWith(expect.objectContaining({ termMonths: 1200 })))
  })

  it('keeps Add loan disabled until every required field is valid, without flagging empty fields', async () => {
    const onCreate = jest.fn()
    const { view } = await renderScreen({ onCreate })
    expect(view.getByRole('button', { name: 'Add loan' })).toBeDisabled()
    expect(view.queryByText('Enter a name for this loan.')).not.toBeOnTheScreen()
    expect(view.queryByText('Choose a loan type.')).not.toBeOnTheScreen()
    await fillRequiredFields(view)
    expect(view.getByRole('button', { name: 'Add loan' })).toBeEnabled()
    await fireEvent.changeText(view.getByLabelText('Start date'), '')
    expect(view.getByRole('button', { name: 'Add loan' })).toBeDisabled()
    await fireEvent.press(view.getByRole('button', { name: 'Add loan' }))
    expect(onCreate).not.toHaveBeenCalled()
  })

  it('shows an error under a row whose value is entered and wrong', async () => {
    const { view } = await renderScreen()
    await fillRequiredFields(view)
    await fireEvent.changeText(view.getByLabelText('Start date'), '2026-13-40')
    expect(view.getByText('Enter a valid start date (YYYY-MM-DD).')).toBeOnTheScreen()
    await fireEvent.changeText(view.getByLabelText('Term, months (optional)'), '1.5')
    expect(view.getByText('Enter a whole number from 1 to 1200 months.')).toBeOnTheScreen()
    await fireEvent.changeText(view.getByLabelText('Annual interest rate, % (optional)'), '120')
    expect(view.getByText('Enter a rate from 0 to 100.')).toBeOnTheScreen()
    await fireEvent.changeText(view.getByLabelText('Opening principal balance'), '0')
    expect(view.getByText('Enter a starting balance greater than 0.')).toBeOnTheScreen()
    expect(view.getByRole('button', { name: 'Add loan' })).toBeDisabled()
  })

  it('accepts a comma as the decimal point in the principal', async () => {
    const onCreate = jest.fn().mockResolvedValue(undefined)
    const { view } = await renderScreen({ onCreate })
    await fillRequiredFields(view)
    await fireEvent.changeText(view.getByLabelText('Opening principal balance'), '1500,50')
    await fireEvent.press(view.getByRole('button', { name: 'Add loan' }))
    await waitFor(() => expect(onCreate).toHaveBeenCalledWith(expect.objectContaining({ openingPrincipalBalance: 1500.5 })))
  })

  it.each([
    ['pt-PT', '1.234,56', 1234.56],
    ['es', '1.000', 1000],
    ['en', '1.000', 1],
    ['en', '1,000', 1000],
  ])('reads the principal in %s: %s is %s', async (language, typed, expected) => {
    const onCreate = jest.fn().mockResolvedValue(undefined)
    const i18n = await initMobileI18n(language)
    const { view } = await renderScreen({ onCreate }, language)
    await fireEvent.changeText(view.getByLabelText(i18n.t('loanCreate.name')), 'Home loan')
    await fireEvent.press(view.getByRole('button', { name: new RegExp(`^${i18n.t('loanCreate.type')},`) }))
    await fireEvent.press(view.getByRole('radio', { name: i18n.t('loans.type.MORTGAGE') }))
    await fireEvent.press(view.getByRole('button', { name: new RegExp(`^${i18n.t('loanCreate.currency')},`) }))
    await fireEvent.press(view.getByRole('radio', { name: 'EUR · Euro' }))
    await fireEvent.changeText(view.getByLabelText(i18n.t('loanCreate.startDate')), '2026-01-01')
    await fireEvent.changeText(view.getByLabelText(i18n.t('loanCreate.principal')), typed)
    await fireEvent.press(view.getByRole('button', { name: i18n.t('loanCreate.save') }))
    await waitFor(() => expect(onCreate).toHaveBeenCalledWith(expect.objectContaining({ openingPrincipalBalance: expected })))
  })

  it('shows an error instead of saving a principal it cannot read', async () => {
    const onCreate = jest.fn()
    const { view } = await renderScreen({ onCreate })
    await fillRequiredFields(view)
    await fireEvent.changeText(view.getByLabelText('Opening principal balance'), '1.2.3')
    expect(view.getByText('Enter a starting balance greater than 0.')).toBeOnTheScreen()
    expect(view.getByRole('button', { name: 'Add loan' })).toBeDisabled()
    expect(onCreate).not.toHaveBeenCalled()
  })

  it('closes through the form bar', async () => {
    const onBack = jest.fn()
    const { view } = await renderScreen({ onBack })
    await fireEvent.press(view.getByRole('button', { name: 'Close' }))
    expect(onBack).toHaveBeenCalledTimes(1)
  })

  it('lets the net worth switch be toggled off before submitting', async () => {
    const onCreate = jest.fn().mockResolvedValue(undefined)
    const { view } = await renderScreen({ onCreate })
    await fillRequiredFields(view)
    await fireEvent(view.getByRole('switch'), 'valueChange', false)
    await fireEvent.press(view.getByRole('button', { name: 'Add loan' }))
    await waitFor(() => expect(onCreate).toHaveBeenCalledWith(expect.objectContaining({ includeInNetWorth: false })))
  })

  it('surfaces a server-side outcome as a distinct alert', async () => {
    const { view } = await renderScreen({ outcome: 'invalid' })
    expect(view.getByRole('alert')).toHaveTextContent(/rejected these values/i)
  })

  it('shows loading and metadata-error states before the currencies list resolves', async () => {
    const loading = await renderScreen({ loading: true })
    expect(loading.view.getByRole('progressbar')).toBeOnTheScreen()
    const failed = await renderScreen({ loading: false, metadataError: true })
    expect(failed.view.getByRole('alert')).toHaveTextContent(/Could not load currencies/i)
  })

  it('locks every field and the submit action while pending', async () => {
    const { view } = await renderScreen({ pending: true })
    expect(view.getByLabelText('Name').props.editable).toBe(false)
    expect(view.getByRole('button', { name: 'Saving…' })).toBeDisabled()
    expect(view.getByRole('button', { name: 'Close' })).toBeDisabled()
  })

  it("names currencies in the reader's language and finds one by its name", async () => {
    const { view } = await renderScreen({ currencies: serverCurrencies }, 'pt-PT')
    const name = await chooseSwissFranc(view, /^Moeda,/)
    expect(view.getByRole('button', { name: `Moeda, ${name}` })).toBeOnTheScreen()
  })

  it.each(['pt-PT', 'es'])('renders translated, labelled controls in %s', async (language) => {
    const i18n = await initMobileI18n(language)
    const props: LoanCreateScreenProps = { currencies, loading: false, metadataError: false, pending: false, outcome: null, onBack: jest.fn(), onCreate: jest.fn() }
    const view = await render(<I18nextProvider i18n={i18n}><LoanCreateScreen {...props} /></I18nextProvider>)
    expect(view.getAllByRole('button').length).toBeGreaterThanOrEqual(2)
    expect(view.getByRole('switch')).toBeOnTheScreen()
  })
})

describe('what the loan form reports as changed', () => {
  it('is nothing until a value differs from the ones it opened with', async () => {
    const onDirtyChange = jest.fn()
    const i18n = await initMobileI18n('en')
    const { props, view } = await renderScreen({ currencies: [], onDirtyChange })
    // The currency fills itself in once the account and the list have loaded.
    await view.rerender(<I18nextProvider i18n={i18n}><LoanCreateScreen {...props} currencies={currencies} defaultCurrency="USD" /></I18nextProvider>)
    expect(view.getByRole('button', { name: /^Currency, USD/ })).toBeOnTheScreen()
    expect(onDirtyChange).not.toHaveBeenCalledWith(true)
    await fireEvent.changeText(view.getByLabelText('Name'), 'Car')
    expect(onDirtyChange).toHaveBeenLastCalledWith(true)
    await fireEvent.changeText(view.getByLabelText('Name'), '')
    expect(onDirtyChange).toHaveBeenLastCalledWith(false)
    await choose(view, 'Currency', 'EUR · Euro')
    expect(onDirtyChange).toHaveBeenLastCalledWith(true)
  })

  it('is nothing while the loan may already be saved', async () => {
    const onDirtyChange = jest.fn()
    const i18n = await initMobileI18n('en')
    const { props, view } = await renderScreen({ onDirtyChange })
    await fireEvent.changeText(view.getByLabelText('Name'), 'Car')
    await view.rerender(<I18nextProvider i18n={i18n}><LoanCreateScreen {...props} saveCheck={{ status: 'needed', blocksSave: true, check: jest.fn(), watch: jest.fn() }} /></I18nextProvider>)
    expect(onDirtyChange).toHaveBeenLastCalledWith(false)
    // The check found it: only what is typed from here on can still be lost.
    await view.rerender(<I18nextProvider i18n={i18n}><LoanCreateScreen {...props} saveCheck={{ status: 'found', blocksSave: false, check: jest.fn(), watch: jest.fn() }} /></I18nextProvider>)
    expect(onDirtyChange).toHaveBeenLastCalledWith(false)
    await fireEvent.changeText(view.getByLabelText('Name'), 'Car and trailer')
    expect(onDirtyChange).toHaveBeenLastCalledWith(true)
  })
})
