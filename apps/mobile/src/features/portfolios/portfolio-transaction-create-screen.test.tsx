import { fireEvent, render, screen, waitFor } from '@testing-library/react-native'
import { I18nextProvider } from 'react-i18next'

import { initMobileI18n } from '@/lib/i18n'
import { chooseSwissFranc, serverCurrencies } from '@/test/currency-picker'
import { themeTokens } from '@/theme/tokens'

import { PortfolioTransactionCreateScreen, type PortfolioTransactionCreateScreenProps } from './portfolio-transaction-create-screen'

// The debounced query itself is covered by the markets tests; here it answers
// one deterministic match for any typed term.
const mockSearch = jest.fn((term: string): { isFetching: boolean; isUnavailable?: boolean; data?: unknown } => ({ isFetching: false, data: term.trim() ? { results: [{ symbol: 'AAPL', exchange: 'NASDAQ', name: 'Apple Inc.', currency: 'USD', type: 'Common Stock' }] } : undefined }))
jest.mock('@/features/markets/use-ticker-search', () => ({ useTickerSearch: (term: string) => mockSearch(term) }))

// The request itself is covered in use-redemption-estimate.test.tsx.
type EstimateRequest = { assetSymbol: string; quantity: string; transactionDate: string } | null
const mockEstimate = jest.fn((_request: EstimateRequest): { estimate: number | null; isFetching: boolean; isUnsupported: boolean } => ({ estimate: null, isFetching: false, isUnsupported: false }))
jest.mock('./use-redemption-estimate', () => ({ useRedemptionEstimate: (request: EstimateRequest) => mockEstimate(request) }))

const palette = themeTokens.colors.light
const transactionTypes = [{ financialTransactionTypeKey: 1, name: 'BUY' }, { financialTransactionTypeKey: 2, name: 'SELL' }]
const currencies = [{ currencyKey: 1, code: 'EUR', description: 'Euro' }, { currencyKey: 2, code: 'USD', description: 'US Dollar' }]

const renderScreen = async (overrides: Partial<PortfolioTransactionCreateScreenProps> = {}, language = 'en') => {
  const i18n = await initMobileI18n(language)
  const props: PortfolioTransactionCreateScreenProps = {
    portfolioId: 7, transactionTypes, currencies, defaultCurrencyId: null, loading: false, metadataError: false, pending: false, outcome: null, palette,
    onBack: jest.fn(), onCreate: jest.fn().mockResolvedValue(undefined), ...overrides,
  }
  return { props, view: await render(<I18nextProvider i18n={i18n}><PortfolioTransactionCreateScreen {...props} /></I18nextProvider>) }
}

/** Opens a select row's sheet and picks one option. */
const choose = async (view: Awaited<ReturnType<typeof renderScreen>>['view'], field: string, option: string) => {
  await fireEvent.press(view.getByRole('button', { name: new RegExp(`^${field},`) }))
  await fireEvent.press(view.getByRole('radio', { name: option }))
}

async function pickAsset(view: Awaited<ReturnType<typeof renderScreen>>['view']) {
  await fireEvent.changeText(view.getByLabelText('Asset'), 'aapl')
  await fireEvent.press(view.getByRole('button', { name: 'Apple Inc., AAPL, NASDAQ, USD' }))
}

async function fillRequiredFields(view: Awaited<ReturnType<typeof renderScreen>>['view']) {
  await fireEvent.press(view.getByRole('tab', { name: 'Buy' }))
  await pickAsset(view)
  await fireEvent.changeText(view.getByLabelText('Quantity'), '10')
  await fireEvent.changeText(view.getByLabelText('Unit price'), '150.25')
  await fireEvent.changeText(view.getByLabelText('Transaction date'), '2026-08-01')
  await choose(view, 'Settlement currency', 'EUR · Euro')
}

describe('PortfolioTransactionCreateScreen', () => {
  it("names currencies in the reader's language and finds one by its name", async () => {
    const { view } = await renderScreen({ currencies: serverCurrencies }, 'pt-PT')
    const name = await chooseSwissFranc(view, /^Moeda de liquidação,/)
    expect(view.getByRole('button', { name: `Moeda de liquidação, ${name}` })).toBeOnTheScreen()
  })

  it('lets the user retry unavailable transaction details', async () => {
    const onRetryMetadata = jest.fn().mockResolvedValue(undefined)
    const { view } = await renderScreen({ metadataError: true, onRetryMetadata })
    expect(view.getByRole('alert')).toBeOnTheScreen()
    await fireEvent.press(view.getByRole('button', { name: 'Retry' }))
    expect(onRetryMetadata).toHaveBeenCalledTimes(1)
  })

  it('submits the full payload once every required field is filled', async () => {
    const onCreate = jest.fn().mockResolvedValue(undefined)
    const { view } = await renderScreen({ onCreate })
    await fillRequiredFields(view)
    await fireEvent.press(view.getByRole('button', { name: 'Add transaction' }))
    await waitFor(() => expect(onCreate).toHaveBeenCalledWith({
      assetSymbol: 'AAPL', financialTransactionTypeId: 1, notes: '', quantity: '10', settlementCurrencyId: 1, transactionDate: '2026-08-01', unitPrice: '150.25',
    }))
  })

  it('records a sell when Sell is chosen, accepting a comma as the decimal point', async () => {
    const onCreate = jest.fn().mockResolvedValue(undefined)
    const { view } = await renderScreen({ onCreate })
    await fillRequiredFields(view)
    await fireEvent.press(view.getByRole('tab', { name: 'Sell' }))
    await fireEvent.changeText(view.getByLabelText('Unit price'), '150,25')
    await fireEvent.press(view.getByRole('button', { name: 'Add transaction' }))
    await waitFor(() => expect(onCreate).toHaveBeenCalledWith(expect.objectContaining({ financialTransactionTypeId: 2, unitPrice: '150.25' })))
  })

  it('reads numbers in the app language: 1,000 shares in English are a thousand', async () => {
    const onCreate = jest.fn().mockResolvedValue(undefined)
    const { view } = await renderScreen({ onCreate })
    await fillRequiredFields(view)
    await fireEvent.changeText(view.getByLabelText('Quantity'), '1,000')
    await fireEvent.changeText(view.getByLabelText('Unit price'), '1,234.5')
    await fireEvent.press(view.getByRole('button', { name: 'Add transaction' }))
    await waitFor(() => expect(onCreate).toHaveBeenCalledWith(expect.objectContaining({ quantity: '1000', unitPrice: '1234.5' })))
  })

  it('shows an error instead of saving a price it cannot read', async () => {
    const onCreate = jest.fn()
    const { view } = await renderScreen({ onCreate })
    await fillRequiredFields(view)
    await fireEvent.changeText(view.getByLabelText('Unit price'), '1.2.3')
    expect(view.getByRole('button', { name: 'Add transaction' })).toBeDisabled()
    expect(onCreate).not.toHaveBeenCalled()
  })

  it('adds shares that cost nothing', async () => {
    const onCreate = jest.fn().mockResolvedValue(undefined)
    const { view } = await renderScreen({ onCreate })
    await fillRequiredFields(view)
    await fireEvent.changeText(view.getByLabelText('Unit price'), '0')
    expect(view.queryByText('Enter a valid unit price.')).not.toBeOnTheScreen()
    await fireEvent.press(view.getByRole('button', { name: 'Add transaction' }))
    await waitFor(() => expect(onCreate).toHaveBeenCalledWith(expect.objectContaining({ unitPrice: '0' })))
  })

  it('takes a price below zero for a withdrawal, with a keyboard that has the minus', async () => {
    const onCreate = jest.fn().mockResolvedValue(undefined)
    const { view } = await renderScreen({ onCreate, transactionTypes: [...transactionTypes, { financialTransactionTypeKey: 4, name: 'WITHDRAWAL' }] })
    await fillRequiredFields(view)
    expect(view.getByLabelText('Unit price').props.keyboardType).toBe('decimal-pad')
    await choose(view, 'Transaction type', 'Withdrawal')
    expect(view.getByLabelText('Unit price').props.keyboardType).toBe('numbers-and-punctuation')
    await fireEvent.changeText(view.getByLabelText('Unit price'), '-50.25')
    await fireEvent.press(view.getByRole('button', { name: 'Add transaction' }))
    await waitFor(() => expect(onCreate).toHaveBeenCalledWith(expect.objectContaining({ financialTransactionTypeId: 4, unitPrice: '-50.25' })))
  })

  it.each(['2024-02-30', '2999-01-01'])('keeps Add transaction disabled for date %s', async (date) => {
    const { view } = await renderScreen()
    await fillRequiredFields(view)
    await fireEvent.changeText(view.getByLabelText('Transaction date'), date)

    expect(view.getByText('Enter a valid date (YYYY-MM-DD).')).toBeOnTheScreen()
    expect(view.getByRole('button', { name: 'Add transaction' })).toBeDisabled()
  })

  it('keeps Buy | Sell as the segments and puts every other type behind a Type row', async () => {
    const onCreate = jest.fn().mockResolvedValue(undefined)
    const fiveTypes = [...transactionTypes, { financialTransactionTypeKey: 3, name: 'DEPOSIT' }, { financialTransactionTypeKey: 4, name: 'WITHDRAWAL' }, { financialTransactionTypeKey: 5, name: 'OFFER' }]
    const { view } = await renderScreen({ onCreate, transactionTypes: fiveTypes })
    expect(view.getAllByRole('tab').map((tab) => tab.props.accessibilityLabel)).toEqual(['Buy', 'Sell'])
    await fillRequiredFields(view)
    await choose(view, 'Transaction type', 'Deposit')
    expect(view.getByRole('button', { name: 'Transaction type, Deposit' })).toBeOnTheScreen()
    expect(view.getByRole('tab', { name: 'Buy' })).not.toBeSelected()
    await fireEvent.press(view.getByRole('button', { name: 'Add transaction' }))
    await waitFor(() => expect(onCreate).toHaveBeenCalledWith(expect.objectContaining({ financialTransactionTypeId: 3 })))
  })

  it('starts on Buy, picked by name, even when the types arrive after the first render in another order', async () => {
    const onCreate = jest.fn().mockResolvedValue(undefined)
    const reordered = [{ financialTransactionTypeKey: 3, name: 'DEPOSIT' }, { financialTransactionTypeKey: 2, name: 'SELL' }, { financialTransactionTypeKey: 1, name: 'BUY' }]
    const { view, props } = await renderScreen({ onCreate, loading: true, transactionTypes: [] })
    const i18n = await initMobileI18n('en')
    await view.rerender(<I18nextProvider i18n={i18n}><PortfolioTransactionCreateScreen {...props} loading={false} transactionTypes={reordered} /></I18nextProvider>)
    expect(view.getByRole('tab', { name: 'Buy' })).toBeSelected()
    expect(view.getByRole('button', { name: 'Transaction type, Buy' })).toBeOnTheScreen()
    await pickAsset(view)
    await fireEvent.changeText(view.getByLabelText('Quantity'), '1')
    await fireEvent.changeText(view.getByLabelText('Unit price'), '10')
    await choose(view, 'Settlement currency', 'EUR · Euro')
    await fireEvent.press(view.getByRole('button', { name: 'Add transaction' }))
    await waitFor(() => expect(onCreate).toHaveBeenCalledWith(expect.objectContaining({ financialTransactionTypeId: 1 })))
  })

  it('shows no Type row when Buy and Sell are the only types', async () => {
    const { view } = await renderScreen()
    expect(view.queryByRole('button', { name: /^Transaction type,/ })).toBeNull()
  })

  it('lets a picked asset be changed back to a search field', async () => {
    const { view } = await renderScreen()
    await pickAsset(view)
    await fireEvent.press(view.getByRole('button', { name: 'Asset, AAPL' }))
    expect(view.getByLabelText('Asset')).toHaveDisplayValue('')
  })

  it('records a dividend with its share count and per-share payment', async () => {
    const onCreate = jest.fn().mockResolvedValue(undefined)
    const { view } = await renderScreen({ onCreate, transactionTypes: [...transactionTypes, { financialTransactionTypeKey: 3, name: 'DIVIDEND' }] })
    await fillRequiredFields(view)
    await choose(view, 'Transaction type', 'Dividend')
    await fireEvent.changeText(view.getByLabelText('Dividend per share'), '0.25')
    await fireEvent.press(view.getByRole('button', { name: 'Add transaction' }))
    await waitFor(() => expect(onCreate).toHaveBeenCalledWith(expect.objectContaining({ financialTransactionTypeId: 3, quantity: '10', unitPrice: '0.25' })))
  })

  it('keeps Add transaction disabled until the required fields are filled, flagging only wrong input', async () => {
    const onCreate = jest.fn()
    const { view } = await renderScreen({ onCreate })
    expect(view.getByRole('button', { name: 'Add transaction' })).toBeDisabled()
    expect(view.queryByText('Enter a quantity greater than 0.')).not.toBeOnTheScreen()
    await fireEvent.press(view.getByRole('button', { name: 'Add transaction' }))
    expect(onCreate).not.toHaveBeenCalled()
  })

  it('shows an error under a wrong value and clears it once fixed', async () => {
    const { view } = await renderScreen()
    await fireEvent.changeText(view.getByLabelText('Quantity'), '0')
    expect(view.getByText('Enter a quantity greater than 0.')).toBeOnTheScreen()
    await fireEvent.changeText(view.getByLabelText('Quantity'), '10')
    expect(view.queryByText('Enter a quantity greater than 0.')).not.toBeOnTheScreen()
    await fireEvent.changeText(view.getByLabelText('Transaction date'), '2026-8-1')
    expect(view.getByText('Enter a valid date (YYYY-MM-DD).')).toBeOnTheScreen()
  })

  it('shows what a typed ticker stands for on a server without market data, and says when it is not known there', async () => {
    const search = mockSearch.getMockImplementation()!
    mockSearch.mockImplementation(() => ({ data: { results: [{ currency: 'EUR', exchange: 'XPAR', financialAssetId: 7, isin: 'NL0000235190', name: 'Airbus SE', symbol: 'AIR.PA', type: 'Stock' }] }, isFetching: false, isUnavailable: true }))
    try {
      const { view } = await renderScreen({ outcome: 'unknown-ticker' })
      expect(view.getByRole('alert')).toHaveTextContent("This server doesn't know this ticker and has no market data to look it up.")
      await fireEvent.changeText(view.getByLabelText('Asset'), 'air')
      expect(view.getByText(/Type the exact ticker, e\.g\. AAPL or VWCE\.DE/)).toBeOnTheScreen()
      await fireEvent.press(view.getByRole('button', { name: 'Airbus SE, AIR.PA, XPAR, EUR' }))
      expect(view.getByRole('button', { name: /^Asset, AIR\.PA/ })).toBeOnTheScreen()
      expect(view.getByText('Airbus SE · XPAR · EUR')).toBeOnTheScreen()
    } finally {
      mockSearch.mockImplementation(search)
    }
  })

  it('surfaces a server-side outcome as a distinct alert', async () => {
    const { view } = await renderScreen({ outcome: 'invalid' })
    expect(view.getByRole('alert')).toHaveTextContent(/check the transaction details/i)
  })

  it('shows loading and metadata-error states before transaction types/currencies resolve', async () => {
    const loading = await renderScreen({ loading: true })
    expect(loading.view.getByRole('progressbar')).toBeOnTheScreen()
    const failed = await renderScreen({ loading: false, metadataError: true })
    expect(failed.view.getByRole('alert')).toHaveTextContent(/could not load the details/i)
  })

  it('locks every field and the submit action while pending', async () => {
    const { view } = await renderScreen({ pending: true })
    expect(view.getByLabelText('Quantity').props.editable).toBe(false)
    expect(view.getByRole('button', { name: 'Saving…' })).toBeDisabled()
    expect(view.getByRole('button', { name: 'Close' })).toBeDisabled()
  })

  it('preselects the portfolio-native currency when one is given', async () => {
    const { view } = await renderScreen({ defaultCurrencyId: 2 })
    expect(view.getByRole('button', { name: 'Settlement currency, USD · US Dollar' })).toBeOnTheScreen()
  })

  it('uses the late portfolio currency until the user picks a currency', async () => {
    const { view, props } = await renderScreen({ loading: true, currencies: [] })
    const i18n = await initMobileI18n('en')
    const rerender = (defaultCurrencyId: number) => view.rerender(
      <I18nextProvider i18n={i18n}><PortfolioTransactionCreateScreen {...props} currencies={currencies} defaultCurrencyId={defaultCurrencyId} loading={false} /></I18nextProvider>,
    )

    await rerender(2)
    expect(view.getByRole('button', { name: 'Settlement currency, USD · US Dollar' })).toBeOnTheScreen()
    await choose(view, 'Settlement currency', 'EUR · Euro')
    await rerender(2)
    expect(view.getByRole('button', { name: 'Settlement currency, EUR · Euro' })).toBeOnTheScreen()
  })
})

describe('redeeming a savings certificate the portfolio holds', () => {
  const heldCertificates = { certificates: [{ name: 'Certificado de Aforro — Série F', principal: 10_000, symbol: 'CA-SERIE-F' }], isUnavailable: false }
  const received = () => screen.getByLabelText('Amount received')
  const save = () => screen.getByRole('button', { name: 'Add transaction' })
  /** The estimate is 5% over the principal. */
  const estimateFivePercent = () => mockEstimate.mockImplementation((request) => ({ estimate: request ? Number(request.quantity) * 1.05 : null, isFetching: false, isUnsupported: false }))

  beforeEach(() => {
    mockEstimate.mockReset().mockReturnValue({ estimate: null, isFetching: false, isUnsupported: false })
    // A certificate is not in the asset search.
    mockSearch.mockReturnValue({ isFetching: false, data: undefined })
  })

  async function pickCertificate(overrides: Partial<PortfolioTransactionCreateScreenProps> = {}) {
    const rendered = await renderScreen({ defaultCurrencyId: 2, heldCertificates, ...overrides })
    await fireEvent.press(rendered.view.getByRole('tab', { name: 'Sell' }))
    await fireEvent.press(rendered.view.getByRole('button', { name: 'Certificado de Aforro — Série F, CA-SERIE-F' }))
    return rendered
  }

  it('offers a held certificate to a sale only', async () => {
    const { view } = await renderScreen({ heldCertificates })
    expect(view.queryByRole('button', { name: /CA-SERIE-F/ })).toBeNull()
    await fireEvent.press(view.getByRole('tab', { name: 'Sell' }))
    expect(view.getByRole('button', { name: /CA-SERIE-F/ })).toBeOnTheScreen()
    await fireEvent.changeText(view.getByLabelText('Asset'), 'aapl')
    expect(view.queryByRole('button', { name: /CA-SERIE-F/ })).toBeNull()
    await fireEvent.changeText(view.getByLabelText('Asset'), 'aforro')
    expect(view.getByRole('button', { name: /CA-SERIE-F/ })).toBeOnTheScreen()
  })

  it('fills in the estimate and saves it in euros, whatever the portfolio is kept in', async () => {
    estimateFivePercent()
    const onCreate = jest.fn().mockResolvedValue(undefined)
    const { view } = await pickCertificate({ onCreate })
    expect(view.queryByLabelText('Unit price')).toBeNull()
    expect(view.queryByRole('button', { name: /^Settlement currency/ })).toBeNull()
    await fireEvent.changeText(view.getByLabelText('Principal redeemed'), '4,000')
    await fireEvent.changeText(view.getByLabelText('Transaction date'), '2026-08-01')
    await waitFor(() => expect(received()).toHaveDisplayValue('4200'))
    expect(mockEstimate).toHaveBeenLastCalledWith({ assetSymbol: 'CA-SERIE-F', portfolioId: 7, quantity: '4000', transactionDate: '2026-08-01T12:00:00.000Z' })
    await fireEvent.press(save())
    expect(onCreate).toHaveBeenCalledWith({
      amountReceived: '4200', assetSymbol: 'CA-SERIE-F', financialTransactionTypeId: 2, notes: '', quantity: '4000', settlementCurrencyId: 1, transactionDate: '2026-08-01', unitPrice: '1',
    })
  })

  it('keeps the amount the person typed when the principal changes, and can go back to the estimate', async () => {
    estimateFivePercent()
    const { view } = await pickCertificate()
    await fireEvent.changeText(view.getByLabelText('Principal redeemed'), '4000')
    await waitFor(() => expect(received()).toHaveDisplayValue('4200'))
    await fireEvent.changeText(received(), '4199.99')
    await fireEvent.changeText(view.getByLabelText('Principal redeemed'), '1000')
    await fireEvent.press(await view.findByRole('button', { name: 'Use the estimate' }))
    expect(received()).toHaveDisplayValue('1050')
    await fireEvent.changeText(view.getByLabelText('Principal redeemed'), '2000')
    await view.findByText(/2,100/)
    expect(received()).toHaveDisplayValue('1050')
  })

  it('waits for the estimate before saving, but not once an amount is typed', async () => {
    mockEstimate.mockReturnValue({ estimate: null, isFetching: true, isUnsupported: false })
    const { view } = await pickCertificate()
    await fireEvent.changeText(view.getByLabelText('Principal redeemed'), '4000')
    expect(save()).toBeDisabled()
    await fireEvent.changeText(received(), '4200')
    expect(save()).toBeEnabled()
  })

  it('saves without an amount when there is no estimate and none is typed, and says what that means', async () => {
    const onCreate = jest.fn().mockResolvedValue(undefined)
    const { view } = await pickCertificate({ onCreate })
    await fireEvent.changeText(view.getByLabelText('Principal redeemed'), '4000')
    await waitFor(() => expect(save()).toBeEnabled())
    expect(view.getByText(/no gain is recorded/)).toBeOnTheScreen()
    await fireEvent.press(save())
    expect(onCreate).toHaveBeenCalledWith(expect.not.objectContaining({ amountReceived: expect.anything() }))
  })

  it.each(['0', '1.2.3'])('does not save %s as the amount received', async (typed) => {
    const { view } = await pickCertificate()
    await fireEvent.changeText(view.getByLabelText('Principal redeemed'), '4000')
    await fireEvent.changeText(received(), typed)
    expect(view.getByText('Enter an amount greater than 0.')).toBeOnTheScreen()
    expect(save()).toBeDisabled()
  })

  it('says so when the server cannot keep the amount', async () => {
    mockEstimate.mockReturnValue({ estimate: null, isFetching: false, isUnsupported: true })
    const onCreate = jest.fn().mockResolvedValue(undefined)
    const { view } = await pickCertificate({ onCreate })
    await fireEvent.changeText(view.getByLabelText('Principal redeemed'), '4000')
    expect(received().props.editable).toBe(false)
    expect(view.getByText(/Update your server/)).toBeOnTheScreen()
  })

  // Left to the server to refuse: the holdings read can be older than a purchase made elsewhere.
  it('says when the principal is more than the portfolio holds', async () => {
    const { view } = await pickCertificate()
    await fireEvent.changeText(view.getByLabelText('Principal redeemed'), '10000')
    expect(view.queryByText(/more than the/)).toBeNull()
    await fireEvent.changeText(view.getByLabelText('Principal redeemed'), '10000.01')
    expect(view.getByText(/more than the €10,000.00/)).toBeOnTheScreen()
    await waitFor(() => expect(save()).toBeEnabled())
  })

  it('says to a sale only that the certificates could not be loaded', async () => {
    const { view } = await renderScreen({ heldCertificates: { certificates: [], isUnavailable: true } })
    expect(view.queryByText(/certificates could not be loaded/)).toBeNull()
    await fireEvent.press(view.getByRole('tab', { name: 'Sell' }))
    expect(view.getByText(/certificates could not be loaded/)).toBeOnTheScreen()
  })

  it('drops the certificate when the transaction is no longer a sale', async () => {
    const { view } = await pickCertificate()
    await fireEvent.press(view.getByRole('tab', { name: 'Buy' }))
    expect(view.getByLabelText('Asset')).toHaveDisplayValue('')
    expect(view.queryByLabelText('Amount received')).toBeNull()
  })
})

describe('what the portfolio transaction form reports as changed', () => {
  it('is nothing for the type, date and currency that fill themselves in', async () => {
    const onDirtyChange = jest.fn()
    const i18n = await initMobileI18n('en')
    const { props, view } = await renderScreen({ currencies: [], onDirtyChange, transactionTypes: [] })
    await view.rerender(<I18nextProvider i18n={i18n}><PortfolioTransactionCreateScreen {...props} currencies={currencies} defaultCurrencyId={1} transactionTypes={transactionTypes} /></I18nextProvider>)
    expect(view.getByRole('button', { name: 'Settlement currency, EUR · Euro' })).toBeOnTheScreen()
    // Choosing what was already chosen changes nothing.
    await fireEvent.press(view.getByRole('tab', { name: 'Buy' }))
    expect(onDirtyChange).not.toHaveBeenCalledWith(true)
    await fireEvent.press(view.getByRole('tab', { name: 'Sell' }))
    expect(onDirtyChange).toHaveBeenLastCalledWith(true)
    await fireEvent.press(view.getByRole('tab', { name: 'Buy' }))
    expect(onDirtyChange).toHaveBeenLastCalledWith(false)
    await choose(view, 'Settlement currency', 'USD · US Dollar')
    expect(onDirtyChange).toHaveBeenLastCalledWith(true)
  })

  it('is an asset being searched for or chosen, and nothing while the transaction may already be saved', async () => {
    mockSearch.mockReturnValue({ isFetching: false, data: { results: [{ symbol: 'AAPL', exchange: 'NASDAQ', name: 'Apple Inc.', currency: 'USD', type: 'Common Stock' }] } })
    const onDirtyChange = jest.fn()
    const i18n = await initMobileI18n('en')
    const { props, view } = await renderScreen({ onDirtyChange })
    await fireEvent.changeText(view.getByLabelText('Asset'), 'aapl')
    expect(onDirtyChange).toHaveBeenLastCalledWith(true)
    await fireEvent.changeText(view.getByLabelText('Asset'), '')
    expect(onDirtyChange).toHaveBeenLastCalledWith(false)
    await pickAsset(view)
    expect(onDirtyChange).toHaveBeenLastCalledWith(true)
    await view.rerender(<I18nextProvider i18n={i18n}><PortfolioTransactionCreateScreen {...props} saveCheck={{ status: 'needed', blocksSave: true, check: jest.fn(), watch: jest.fn() }} /></I18nextProvider>)
    expect(onDirtyChange).toHaveBeenLastCalledWith(false)
    // The check found it: only what is typed from here on can still be lost.
    await view.rerender(<I18nextProvider i18n={i18n}><PortfolioTransactionCreateScreen {...props} saveCheck={{ status: 'found', blocksSave: false, check: jest.fn(), watch: jest.fn() }} /></I18nextProvider>)
    expect(onDirtyChange).toHaveBeenLastCalledWith(false)
    await fireEvent.changeText(view.getByLabelText('Quantity'), '12')
    expect(onDirtyChange).toHaveBeenLastCalledWith(true)
  })
})
