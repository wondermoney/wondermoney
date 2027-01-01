import { fireEvent, render, screen, waitFor } from '@testing-library/react-native'
import { I18nextProvider } from 'react-i18next'
import { Alert } from 'react-native'

import { ApiError } from '@/lib/api/errors'
import { initMobileI18n } from '@/lib/i18n'
import { inTimeZone } from '@/test/time-zone'

import { freezePortfolioTransactionEdit, type PortfolioTransactionEditDraft } from './portfolios-contract'
import { activityCalendarFilters, formatPortfolioActivityTimestamp, PortfolioActivityScreen } from './portfolio-activity-screen'

type EstimateRequest = { quantity: string } | null
const mockEstimate = jest.fn((_request: EstimateRequest): { estimate: number | null; isFetching: boolean; isUnsupported: boolean } => ({ estimate: null, isFetching: false, isUnsupported: false }))
jest.mock('./use-redemption-estimate', () => ({ useRedemptionEstimate: (request: EstimateRequest) => mockEstimate(request) }))
jest.mock('./use-held-certificates', () => ({ useHeldCertificates: (portfolioId: number | null) => ({ certificates: portfolioId === null ? [] : [{ name: 'Série F', principal: 2000, symbol: 'CA-SERIE-F' }], isUnavailable: false }) }))
jest.mock('./use-portfolio-currencies', () => ({ usePortfolioCurrencies: () => ({ data: { currencies: [{ currencyKey: 1, code: 'EUR', description: 'Euro' }, { currencyKey: 2, code: 'USD', description: 'US Dollar' }] } }) }))

async function provider(node: React.ReactNode) {
  const i18n = await initMobileI18n('en')
  return render(<I18nextProvider i18n={i18n}>{node}</I18nextProvider>)
}

/** Edit and delete live in the row's "…" menu. */
async function openRowMenu(view: Awaited<ReturnType<typeof provider>>, item: 'Edit' | 'Delete') {
  await fireEvent.press(view.getByRole('button', { name: 'Actions for AAPL' }))
  await fireEvent.press(view.getByRole('menuitem', { name: item }))
}

const callbacks = { onBack: jest.fn(), onApplyFilters: jest.fn(), onRefresh: jest.fn(), onLogout: jest.fn() }
const transaction = { amount: 20.25, cashCurrency: null as string | null, currency: 'EUR', currencyKey: 1, id: 'transaction:1', itemType: 'TRANSACTION' as const, name: 'Apple', notes: null, originalCurrencyKey: 2, originalUnitPrice: 9, portfolioId: 3, portfolioName: 'Broker', quantity: 2.5, split: null, ticker: 'AAPL', timestamp: '2026-07-19T10:00:00.000Z', transactionKey: 41, type: 'BUY', typeLabel: 'Buy', unitPrice: 8.1 }
/** What a changed quantity or price is sent with. */
const amounts = { quantity: '2.5', unitPrice: '8.1', settlementCurrencyId: 1, originalUnitPrice: '9', originalCurrencyId: 2 }
const split = { amount: null, cashCurrency: null, currency: null, id: 'split:1', itemType: 'STOCK_SPLIT' as const, name: 'Apple', notes: null, portfolioId: 3, portfolioName: 'Broker', quantity: null, split: { denominator: 1, numerator: 4, ratio: 4 }, ticker: 'AAPL', timestamp: '2026-07-18T00:00:00.000Z', transactionKey: null, type: 'STOCK_SPLIT', typeLabel: 'Stock split', unitPrice: null }
const incompleteSplit = { ...split, id: 'split:incomplete', split: { denominator: null, numerator: 4, ratio: 4 } }

describe('portfolio date filters in a non-UTC timezone', () => {
  inTimeZone('America/New_York')

  it('includes the entire chosen local day even when daylight saving time begins', () => {
    expect(activityCalendarFilters('2026-03-08', '2026-03-08')).toEqual({
      fromDate: '2026-03-08T05:00:00.000Z',
      toDate: '2026-03-09T03:59:59.999Z',
    })
  })

  it('keeps date-only trades on their calendar day and groups timed trades by their displayed month', async () => {
    const dated = { ...transaction, timestamp: '2026-07-01T00:00:00.000Z' }
    const timed = { ...transaction, id: 'transaction:2', timestamp: '2026-07-01T02:00:00.000Z' }
    const view = await provider(<PortfolioActivityScreen state={{ status: 'loaded', rows: [timed, dated] }} aggregate filters={{}} {...callbacks} />)
    const [datedRow, timedRow] = view.getAllByTestId('portfolio-activity-row')
    expect(datedRow.props.accessibilityLabel).toContain('Jul 1, 2026')
    expect(datedRow.props.accessibilityLabel).not.toContain('PM')
    expect(timedRow.props.accessibilityLabel).toContain('Jun 30, 2026')
    expect(view.getByText('June 2026')).toBeOnTheScreen()
    expect(view.getByText('July 2026')).toBeOnTheScreen()
  })

  it('opens the range editor on the applied dates and discards a canceled draft', async () => {
    const filters = { fromDate: '2026-06-01T04:00:00.000Z', toDate: '2026-06-03T03:59:59.999Z' }
    const view = await provider(<PortfolioActivityScreen state={{ status: 'loaded', rows: [transaction] }} aggregate filters={filters} {...callbacks} />)
    await fireEvent.press(view.getByRole('button', { name: /^Date range,/ }))
    await fireEvent.changeText(view.getByLabelText('From date'), '2026-05-01')
    const [dismiss] = view.getAllByRole('button', { name: 'Close' })
    await fireEvent.press(dismiss)
    await fireEvent.press(view.getByRole('button', { name: /^Date range,/ }))
    expect(view.getByLabelText('From date').props.value).toBe('2026-06-01')
    expect(view.getByLabelText('To date').props.value).toBe('2026-06-02')
  })
})

describe('portfolio activity and analytics presentation', () => {
  inTimeZone('Etc/UTC')
  it('offers all dates when the trades are only outside the chosen ones', async () => {
    const onApplyFilters = jest.fn()
    const dates = { fromDate: '2026-09-06T00:00:00.000Z', toDate: '2026-11-05T23:59:59.999Z' }
    const choices = { portfolios: [], tickers: [{ label: 'AAPL', value: '7' }] }
    const screenWith = (props: Partial<React.ComponentProps<typeof PortfolioActivityScreen>>) => provider(
      <PortfolioActivityScreen state={{ status: 'loaded', rows: [] }} aggregate filters={dates} filterChoices={choices} {...callbacks} onApplyFilters={onApplyFilters} {...props} />)
    const view = await screenWith({})
    expect(view.getByText('No activity in these dates')).toBeOnTheScreen()
    await fireEvent.press(view.getByRole('button', { name: 'Show all dates' }))
    expect(onApplyFilters).toHaveBeenCalledWith({}, { all: true })
    await view.unmount()

    const never = await screenWith({ filterChoices: { portfolios: [], tickers: [] } })
    expect(never.getByText('No activity yet')).toBeOnTheScreen()
    expect(never.queryByRole('button', { name: 'Show all dates' })).toBeNull()
  })

  it('formats timestamps by locale and validates real calendar boundaries', () => {
    expect(formatPortfolioActivityTimestamp('2026-07-19T10:00:00.000Z', 'en-GB', 'Unavailable')).toContain('19 Jul 2026')
    expect(activityCalendarFilters('2026-07-01', '2026-07-31')).toEqual({ fromDate: '2026-07-01T00:00:00.000Z', toDate: '2026-07-31T23:59:59.999Z' })
    expect(activityCalendarFilters('2026-02-30', '')).toBeNull()
    expect(activityCalendarFilters('2026-08-01', '2026-07-01')).toBeNull()
  })

  it('announces transaction context and labels stock splits explicitly read only', async () => {
    const view = await provider(<PortfolioActivityScreen state={{ status: 'loaded', rows: [transaction, split] }} aggregate filters={{}} {...callbacks} />)
    expect(view.getByText(/Stock split, read only/i)).toBeOnTheScreen()
    const rows = view.getAllByTestId('portfolio-activity-row')
    expect(rows[0]?.props.accessibilityLabel).toMatch(/^Buy, AAPL · Apple.*Quantity 2.5.*€20.25.*Broker/)
    expect(rows[1]?.props.accessibilityLabel).toMatch(/Stock split.*4 for 1.*read only/i)
    // Web's toolbar: the date-range pill and Filters, no "Newest activity first" subtitle.
    expect(view.getByRole('button', { name: 'Date range, All dates' })).toBeOnTheScreen()
    expect(view.getByRole('button', { name: 'Filters' })).toBeOnTheScreen()
    expect(view.queryByText(/Newest activity first/)).not.toBeOnTheScreen()
  })

  it('names a cash deposit by its currency and its type in sentence case, never by raw keys', async () => {
    const deposit = { ...transaction, id: 'transaction:2', cashCurrency: 'EUR', name: null, ticker: null, quantity: 1, amount: 400, transactionKey: 72, type: 'DEPOSIT', typeLabel: 'Deposit' }
    const view = await provider(<PortfolioActivityScreen state={{ status: 'loaded', rows: [deposit] }} aggregate filters={{}} {...callbacks} />)
    const label = view.getByTestId('portfolio-activity-row').props.accessibilityLabel as string
    expect(label).toMatch(/^Deposit, Cash \(EUR\)/)
    expect(label).not.toMatch(/CURRENCY_|DEPOSIT/)
  })

  it('shows the range on its pill and applies presets, all dates and a custom range from its sheet', async () => {
    const onApplyFilters = jest.fn()
    const view = await provider(<PortfolioActivityScreen state={{ status: 'loaded', rows: [transaction] }} aggregate filters={{ fromDate: '2026-09-06T00:00:00.000Z', toDate: '2026-11-05T23:59:59.999Z' }} {...callbacks} onApplyFilters={onApplyFilters} />)
    await fireEvent.press(view.getByRole('button', { name: /^Date range, Sep \d, 2026 – Nov \d, 2026$/ }))
    await fireEvent.press(view.getByRole('radio', { name: 'Last 30 days' }))
    expect(onApplyFilters).toHaveBeenLastCalledWith({ fromDate: expect.any(String), toDate: expect.any(String) })
    await fireEvent.press(view.getByRole('button', { name: /^Date range,/ }))
    await fireEvent.press(view.getByRole('radio', { name: 'All dates' }))
    expect(onApplyFilters).toHaveBeenLastCalledWith({}, { all: true })
    await fireEvent.press(view.getByRole('button', { name: /^Date range,/ }))
    await fireEvent.changeText(view.getByLabelText('From date'), '2026-07-01')
    await fireEvent.changeText(view.getByLabelText('To date'), '2026-07-31')
    await fireEvent.press(view.getByRole('button', { name: 'Apply date range' }))
    expect(onApplyFilters).toHaveBeenLastCalledWith({ fromDate: '2026-07-01T00:00:00.000Z', toDate: '2026-07-31T23:59:59.999Z' })
  })

  it('sends type changes to the route and keeps the server total visible with filters', async () => {
    const onRowFiltersChange = jest.fn();
    const view = await provider(<PortfolioActivityScreen state={{ status: 'loaded', rows: [transaction], paging: { total: 40, hasMore: true, loadingMore: false, loadMoreError: false } }} aggregate filters={{}} {...callbacks} rowFilters={{ type: 'BUY', ticker: null, portfolio: null }} onRowFiltersChange={onRowFiltersChange} />);
    expect(view.getByText('Showing 1 of 40')).toBeOnTheScreen();
    await fireEvent.press(view.getByRole('button', { name: 'Filters, 1 filter' }));
    await fireEvent.press(view.getByRole('button', { name: /^Transaction type,/ }));
    await fireEvent.press(view.getByRole('radio', { name: 'Offer' }));
    expect(onRowFiltersChange).toHaveBeenLastCalledWith({ type: 'OFFER', ticker: null, portfolio: null });
    expect(view.getByTestId('portfolio-activity-row')).toBeOnTheScreen();
    await fireEvent.press(view.getByRole('button', { name: 'Clear all' }));
    expect(onRowFiltersChange).toHaveBeenLastCalledWith({ type: null, ticker: null, portfolio: null });
  });

  it('offers sold assets and disambiguates matching symbols by exchange and ID', async () => {
    const onRowFiltersChange = jest.fn();
    const view = await provider(<PortfolioActivityScreen state={{ status: 'loaded', rows: [] }} aggregate filters={{}} {...callbacks} filterChoices={{ tickers: [{ value: '8', label: 'SAME · XNAS' }, { value: '9', label: 'SAME · XLON' }], portfolios: [{ value: '2', label: 'Pension' }] }} onRowFiltersChange={onRowFiltersChange} />);
    await fireEvent.press(view.getByRole('button', { name: 'Filters' }));
    await fireEvent.press(view.getByRole('button', { name: /^Transaction type,/ }));
    expect(view.getByRole('radio', { name: 'Offer' })).toBeOnTheScreen();
    await fireEvent.press(view.getByRole('radio', { name: 'All types' }));
    await fireEvent.press(view.getByRole('button', { name: /^Ticker,/ }));
    expect(view.getByRole('radio', { name: 'SAME · XNAS' })).toBeOnTheScreen();
    await fireEvent.press(view.getByRole('radio', { name: 'SAME · XLON' }));
    expect(onRowFiltersChange).toHaveBeenLastCalledWith({ type: null, ticker: '9', portfolio: null });
    await fireEvent.press(view.getByRole('button', { name: /^Portfolio,/ }));
    await fireEvent.press(view.getByRole('radio', { name: 'Pension' }));
    expect(onRowFiltersChange).toHaveBeenLastCalledWith({ type: null, ticker: null, portfolio: '2' });
  });

  it('counts the loaded rows against the total and loads the next page on demand', async () => {
    const onLoadMore = jest.fn()
    const paging = { total: 120, hasMore: true, loadingMore: false, loadMoreError: false }
    const view = await provider(<PortfolioActivityScreen state={{ status: 'loaded', rows: [transaction, split], paging }} aggregate filters={{}} {...callbacks} onLoadMore={onLoadMore} />)
    expect(view.getByText('Showing 2 of 120')).toBeOnTheScreen()
    await fireEvent.press(view.getByRole('button', { name: 'Load more' }))
    expect(onLoadMore).toHaveBeenCalledTimes(1)

    const failed = await provider(<PortfolioActivityScreen state={{ status: 'loaded', rows: [transaction], paging: { ...paging, loadMoreError: true } }} aggregate filters={{}} {...callbacks} onLoadMore={onLoadMore} />)
    expect(failed.getByRole('alert')).toHaveTextContent(/could not load more/i)
    const done = await provider(<PortfolioActivityScreen state={{ status: 'loaded', rows: [transaction], paging: { ...paging, total: 1, hasMore: false } }} aggregate filters={{}} {...callbacks} onLoadMore={onLoadMore} />)
    expect(done.queryByRole('button', { name: 'Load more' })).not.toBeOnTheScreen()
  })

  it('keeps incomplete stock splits visible without implying a ratio', async () => {
    const explicitNull = { ...incompleteSplit, id: 'split:null', split: { denominator: null, numerator: null, ratio: null } }
    const omittedNormalized = { ...incompleteSplit, id: 'split:omitted', split: { denominator: null, numerator: null, ratio: null } }
    const view = await provider(<PortfolioActivityScreen state={{ status: 'loaded', rows: [transaction, incompleteSplit, explicitNull, omittedNormalized, split] }} aggregate filters={{}} {...callbacks} />)
    expect(view.getAllByTestId('portfolio-activity-row')).toHaveLength(5)
    expect(view.getAllByText(/Ratio details unavailable · Stock split, read only/)).toHaveLength(3)
    expect(view.getByText(/4 for 1 · Stock split, read only/)).toBeOnTheScreen()
    const partialLabel = view.getAllByTestId('portfolio-activity-row')[1]?.props.accessibilityLabel as string
    expect(partialLabel).toContain('Ratio details unavailable')
    expect(partialLabel).toContain('Stock split, read only')
    expect(partialLabel).not.toContain('4 for')
    expect(view.getAllByTestId('portfolio-activity-row')[0]?.props.accessibilityLabel).toMatch(/^Buy, /)
  })

  it('has dedicated initial and cached 429 recovery without sign-out', async () => {
    const initial = await provider(<PortfolioActivityScreen state={{ status: 'rate-limited' }} aggregate filters={{}} {...callbacks} />)
    expect(initial.getByRole('alert')).toHaveTextContent(/too many requests/i)
    expect(initial.getByRole('button', { name: 'Try later' })).toBeOnTheScreen()
    expect(initial.queryByRole('button', { name: /sign out/i })).not.toBeOnTheScreen()
    const cached = await provider(<PortfolioActivityScreen state={{ status: 'rate-limited-cached', rows: [transaction] }} aggregate filters={{}} {...callbacks} />)
    expect(cached.getByTestId('portfolio-activity-row')).toBeOnTheScreen()
    expect(cached.getByRole('alert')).toHaveTextContent(/remains visible/i)
  })

  describe('transaction deletion', () => {
    afterEach(() => jest.restoreAllMocks())

    it('deletes a trade listed with several portfolios from the one it is in', async () => {
      const onDeleteTransaction = jest.fn().mockResolvedValue(undefined)
      jest.spyOn(Alert, 'alert').mockImplementation((_title, _message, buttons) => { buttons?.[1]?.onPress?.() })
      const view = await provider(<PortfolioActivityScreen state={{ status: 'loaded', rows: [{ ...transaction, portfolioId: 9 }] }} aggregate filters={{}} {...callbacks} onDeleteTransaction={onDeleteTransaction} />)
      await openRowMenu(view, 'Delete')
      expect(Alert.alert).toHaveBeenCalledWith('Delete this transaction?', expect.stringContaining('AAPL · Apple'), expect.anything(), expect.anything())
      await waitFor(() => expect(onDeleteTransaction).toHaveBeenCalledWith({ portfolioId: 9, transactionId: 41 }))
    })

    it('offers nothing on a trade whose portfolio is unknown, or to someone who can only read', async () => {
      const unknown = await provider(<PortfolioActivityScreen state={{ status: 'loaded', rows: [{ ...transaction, portfolioId: null }] }} aggregate filters={{}} {...callbacks} onDeleteTransaction={jest.fn()} onEditTransaction={jest.fn()} />)
      expect(unknown.queryByRole('button', { name: /^Actions for/ })).not.toBeOnTheScreen()
      await unknown.unmount()
      const readOnly = await provider(<PortfolioActivityScreen state={{ status: 'loaded', rows: [transaction] }} aggregate filters={{}} {...callbacks} />)
      expect(readOnly.queryByRole('button', { name: /^Actions for/ })).not.toBeOnTheScreen()
    })

    it('never offers deletion on a read-only stock split', async () => {
      const onDeleteTransaction = jest.fn()
      const view = await provider(<PortfolioActivityScreen state={{ status: 'loaded', rows: [split] }} aggregate={false} filters={{}} {...callbacks} onDeleteTransaction={onDeleteTransaction} />)
      expect(view.queryByRole('button', { name: /^Actions for/ })).not.toBeOnTheScreen()
    })

    it('deletes only after explicit confirmation, by the real transaction key', async () => {
      const onDeleteTransaction = jest.fn().mockResolvedValue(undefined)
      jest.spyOn(Alert, 'alert').mockImplementation((_title, _message, buttons) => { buttons?.[1]?.onPress?.() })
      const view = await provider(<PortfolioActivityScreen state={{ status: 'loaded', rows: [transaction] }} aggregate={false} filters={{}} {...callbacks} onDeleteTransaction={onDeleteTransaction} />)
      await openRowMenu(view, 'Delete')
      await waitFor(() => expect(onDeleteTransaction).toHaveBeenCalledWith({ portfolioId: 3, transactionId: 41 }))
    })

    it('does not delete when the confirmation is cancelled', async () => {
      const onDeleteTransaction = jest.fn().mockResolvedValue(undefined)
      jest.spyOn(Alert, 'alert').mockImplementation((_title, _message, buttons) => { buttons?.[0]?.onPress?.() })
      const view = await provider(<PortfolioActivityScreen state={{ status: 'loaded', rows: [transaction] }} aggregate={false} filters={{}} {...callbacks} onDeleteTransaction={onDeleteTransaction} />)
      await openRowMenu(view, 'Delete')
      expect(onDeleteTransaction).not.toHaveBeenCalled()
    })

    it('surfaces a scoped failure without disturbing the rest of the row', async () => {
      const onDeleteTransaction = jest.fn().mockRejectedValue(new Error('boom'))
      jest.spyOn(Alert, 'alert').mockImplementation((_title, _message, buttons) => { buttons?.[1]?.onPress?.() })
      const view = await provider(<PortfolioActivityScreen state={{ status: 'loaded', rows: [transaction] }} aggregate={false} filters={{}} {...callbacks} onDeleteTransaction={onDeleteTransaction} />)
      await openRowMenu(view, 'Delete')
      expect(await view.findByRole('alert')).toHaveTextContent(/could not be deleted/i)
      expect(view.getByText('AAPL')).toBeOnTheScreen()
    })
  })

  describe('transaction editing', () => {
    it('edits a trade listed with several portfolios in the one it is in, with the same form', async () => {
      const onEditTransaction = jest.fn().mockResolvedValue(undefined)
      const view = await provider(<PortfolioActivityScreen state={{ status: 'loaded', rows: [{ ...transaction, portfolioId: 9 }] }} aggregate filters={{}} {...callbacks} onEditTransaction={onEditTransaction} />)
      await openRowMenu(view, 'Edit')
      await fireEvent.changeText(view.getByLabelText('Unit price'), '9')
      await fireEvent.press(view.getByRole('button', { name: 'Save changes' }))
      await waitFor(() => expect(onEditTransaction).toHaveBeenCalledWith({ portfolioId: 9, transactionId: 41 }, { ...amounts, unitPrice: '9' }))
    })

    it('keeps an open form when the person can no longer edit, and offers no new one', async () => {
      const screenFor = (onEdit?: jest.Mock) => <PortfolioActivityScreen state={{ status: 'loaded', rows: [transaction] }} aggregate filters={{}} {...callbacks} onEditTransaction={onEdit} />
      const i18n = await initMobileI18n('en')
      const view = await render(<I18nextProvider i18n={i18n}>{screenFor(jest.fn())}</I18nextProvider>)
      await openRowMenu(view, 'Edit')
      expect(view.getByLabelText('Quantity')).toBeOnTheScreen()
      await view.rerender(<I18nextProvider i18n={i18n}>{screenFor()}</I18nextProvider>)
      expect(view.getByLabelText('Quantity')).toBeOnTheScreen()
      await fireEvent.press(view.getByRole('button', { name: 'Cancel' }))
      expect(view.queryByLabelText('Quantity')).not.toBeOnTheScreen()
      expect(view.queryByRole('button', { name: /^Actions for/ })).not.toBeOnTheScreen()
    })

    it('never offers editing on a read-only stock split', async () => {
      const view = await provider(<PortfolioActivityScreen state={{ status: 'loaded', rows: [split] }} aggregate={false} filters={{}} {...callbacks} onEditTransaction={jest.fn()} />)
      expect(view.queryByRole('button', { name: /^Actions for/ })).not.toBeOnTheScreen()
    })

    it('opens a form prefilled from the row and submits only the fields actually changed', async () => {
      const onEditTransaction = jest.fn().mockResolvedValue(undefined)
      const view = await provider(<PortfolioActivityScreen state={{ status: 'loaded', rows: [transaction] }} aggregate={false} filters={{}} {...callbacks} onEditTransaction={onEditTransaction} />)
      await openRowMenu(view, 'Edit')
      expect(view.getByLabelText('Quantity').props.value).toBe('2.5')
      expect(view.getByLabelText('Unit price').props.value).toBe('8.1')
      expect(view.getByLabelText('Transaction date').props.value).toBe('2026-07-19')
      expect(view.getByLabelText('Notes').props.value).toBe('')
      await fireEvent.changeText(view.getByLabelText('Quantity'), '5')
      await fireEvent.press(view.getByRole('button', { name: 'Save changes' }))
      await waitFor(() => expect(onEditTransaction).toHaveBeenCalledWith({ portfolioId: 3, transactionId: 41 }, { ...amounts, quantity: '5' }))
    })

    describe.each([
      ['Pacific/Auckland', '2026-07-19T12:00:00.000Z'],
      ['America/Sao_Paulo', '2026-07-19T00:00:00.000Z'],
      // Picked as 19 July in Madrid on the web app, before it saved trades at noon UTC.
      ['Europe/Madrid', '2026-07-18T22:00:00.000Z'],
    ])('in %s, a trade stored at %s', (zone, timestamp) => {
      inTimeZone(zone)

      it('shows and opens on 19 July, and is not moved by saving something else', async () => {
        const onEditTransaction = jest.fn().mockResolvedValue(undefined)
        const view = await provider(<PortfolioActivityScreen state={{ status: 'loaded', rows: [{ ...transaction, timestamp }] }} aggregate={false} filters={{}} {...callbacks} onEditTransaction={onEditTransaction} />)
        expect(view.getByTestId('portfolio-activity-row').props.accessibilityLabel).toContain('Jul 19, 2026')
        expect(view.getByText('19', { includeHiddenElements: true })).toBeOnTheScreen()
        await openRowMenu(view, 'Edit')
        expect(view.getByLabelText('Transaction date').props.value).toBe('2026-07-19')
        await fireEvent.changeText(view.getByLabelText('Quantity'), '5')
        await fireEvent.press(view.getByRole('button', { name: 'Save changes' }))
        await waitFor(() => expect(onEditTransaction).toHaveBeenCalledWith({ portfolioId: 3, transactionId: 41 }, { ...amounts, quantity: '5' }))
      })
    })

    it('reads the edited numbers in the app language and sends dot decimals', async () => {
      const onEditTransaction = jest.fn().mockResolvedValue(undefined)
      const view = await provider(<PortfolioActivityScreen state={{ status: 'loaded', rows: [transaction] }} aggregate={false} filters={{}} {...callbacks} onEditTransaction={onEditTransaction} />)
      await openRowMenu(view, 'Edit')
      await fireEvent.changeText(view.getByLabelText('Quantity'), '1,000')
      await fireEvent.changeText(view.getByLabelText('Unit price'), '1,234.5')
      await fireEvent.press(view.getByRole('button', { name: 'Save changes' }))
      await waitFor(() => expect(onEditTransaction).toHaveBeenCalledWith({ portfolioId: 3, transactionId: 41 }, { ...amounts, quantity: '1000', unitPrice: '1234.5' }))
      expect(view.queryByLabelText('Quantity')).toBeNull()
    })

    it('can edit notes on a transaction with a small price without resending the price', async () => {
      const withSmallPrice = { ...transaction, unitPrice: 1e-8 }
      const onEditTransaction = jest.fn().mockResolvedValue(undefined)
      const view = await provider(<PortfolioActivityScreen state={{ status: 'loaded', rows: [withSmallPrice] }} aggregate={false} filters={{}} {...callbacks} onEditTransaction={onEditTransaction} />)
      await openRowMenu(view, 'Edit')
      expect(view.getByLabelText('Unit price').props.value).toBe('0.00000001')
      await fireEvent.changeText(view.getByLabelText('Notes'), 'Small trade')
      await fireEvent.press(view.getByRole('button', { name: 'Save changes' }))
      await waitFor(() => expect(onEditTransaction).toHaveBeenCalledWith({ portfolioId: 3, transactionId: 41 }, { notes: 'Small trade' }))
    })

    const screenWith = (row: typeof transaction, onEditTransaction: jest.Mock) => <PortfolioActivityScreen state={{ status: 'loaded', rows: [row] }} aggregate={false} filters={{}} {...callbacks} onEditTransaction={onEditTransaction} />
    const openEdit = async (row: typeof transaction, onEditTransaction: jest.Mock) => {
      const i18n = await initMobileI18n('en')
      const inApp = (node: React.ReactNode) => <I18nextProvider i18n={i18n}>{node}</I18nextProvider>
      const view = await render(inApp(screenWith(row, onEditTransaction)))
      await openRowMenu(view, 'Edit')
      return { view, reload: (newer: typeof transaction) => view.rerender(inApp(screenWith(newer, onEditTransaction))) }
    }
    const saveEdit = (view: Awaited<ReturnType<typeof provider>>) => fireEvent.press(view.getByRole('button', { name: 'Save changes' }))

    it('puts back nothing that someone else changed while the form was open', async () => {
      const onEditTransaction = jest.fn().mockResolvedValue(undefined)
      const { view, reload } = await openEdit(transaction, onEditTransaction)
      await fireEvent.changeText(view.getByLabelText('Notes'), 'Mine')
      await reload({ ...transaction, quantity: 3, timestamp: '2026-07-10T12:00:00.000Z', unitPrice: 7 })
      await saveEdit(view)
      await waitFor(() => expect(onEditTransaction).toHaveBeenCalledWith({ portfolioId: 3, transactionId: 41 }, { notes: 'Mine' }))
    })

    it('saves a new price with the quantity and currency it was typed beside, whatever they have become', async () => {
      const onEditTransaction = jest.fn().mockResolvedValue(undefined)
      const { view, reload } = await openEdit(transaction, onEditTransaction)
      await fireEvent.changeText(view.getByLabelText('Unit price'), '9')
      await reload({ ...transaction, currency: 'USD', currencyKey: 2, notes: 'Theirs' as never, quantity: 3 })
      expect(view.getByLabelText('Quantity')).toHaveDisplayValue('2.5')
      await saveEdit(view)
      await waitFor(() => expect(onEditTransaction).toHaveBeenCalledWith({ portfolioId: 3, transactionId: 41 }, { ...amounts, unitPrice: '9' }))
    })

    it('keeps the sign of a quantity the form shows the size of', async () => {
      const onEditTransaction = jest.fn().mockResolvedValue(undefined)
      const { view } = await openEdit({ ...transaction, quantity: -2.5, type: 'WITHDRAWAL', typeLabel: 'Withdrawal' }, onEditTransaction)
      expect(view.getByLabelText('Quantity')).toHaveDisplayValue('2.5')
      await fireEvent.changeText(view.getByLabelText('Unit price'), '9')
      await saveEdit(view)
      await waitFor(() => expect(onEditTransaction).toHaveBeenCalledWith({ portfolioId: 3, transactionId: 41 }, { ...amounts, quantity: '-2.5', unitPrice: '9' }))
    })

    it('sends the same save again after one without an answer, and a value put back then too', async () => {
      const onEditTransaction = jest.fn().mockRejectedValueOnce(new ApiError('network')).mockRejectedValueOnce(new ApiError('network')).mockResolvedValue(undefined)
      const { view, reload } = await openEdit(transaction, onEditTransaction)
      await fireEvent.changeText(view.getByLabelText('Quantity'), '5')
      await saveEdit(view)
      await view.findByRole('alert')
      // It had arrived.
      await reload({ ...transaction, quantity: 5 })
      await saveEdit(view)
      await waitFor(() => expect(onEditTransaction).toHaveBeenCalledTimes(2))
      await waitFor(() => expect(view.getByRole('button', { name: 'Save changes' })).toBeEnabled())
      await fireEvent.changeText(view.getByLabelText('Quantity'), '2.5')
      await saveEdit(view)
      await waitFor(() => expect(onEditTransaction.mock.calls.map(([, draft]) => draft as unknown)).toEqual([{ ...amounts, quantity: '5' }, { ...amounts, quantity: '5' }, amounts]))
    })

    it('does not send a value put back after a refusal', async () => {
      const onEditTransaction = jest.fn().mockRejectedValueOnce(new ApiError('http', 400)).mockResolvedValue(undefined)
      const { view } = await openEdit(transaction, onEditTransaction)
      await fireEvent.changeText(view.getByLabelText('Quantity'), '5')
      await saveEdit(view)
      await view.findByRole('alert')
      await fireEvent.changeText(view.getByLabelText('Quantity'), '2.5')
      await fireEvent.changeText(view.getByLabelText('Notes'), 'Mine')
      await saveEdit(view)
      await waitFor(() => expect(onEditTransaction).toHaveBeenLastCalledWith({ portfolioId: 3, transactionId: 41 }, { notes: 'Mine' }))
    })

    describe.each([
      ['zero', { unitPrice: 0, originalCurrencyKey: null, originalUnitPrice: null }, '0', { unitPrice: '0', originalUnitPrice: null, originalCurrencyId: null }],
      ['below zero', { type: 'WITHDRAWAL', unitPrice: -50.5, originalUnitPrice: -60 }, '-50.5', { unitPrice: '-50.5', originalUnitPrice: '-60', originalCurrencyId: 2 }],
    ])('a stored price of %s', (_name, stored, shown, price) => {
      const row = { ...transaction, ...stored } as typeof transaction

      it('saves the notes and the date without the price', async () => {
        const onEditTransaction = jest.fn().mockResolvedValue(undefined)
        const { view } = await openEdit(row, onEditTransaction)
        expect(view.getByLabelText('Unit price')).toHaveDisplayValue(shown)
        expect(view.queryByText('Enter a valid unit price.')).not.toBeOnTheScreen()
        await fireEvent.changeText(view.getByLabelText('Notes'), 'Bonus')
        await fireEvent.changeText(view.getByLabelText('Transaction date'), '2026-07-01')
        await saveEdit(view)
        await waitFor(() => expect(onEditTransaction).toHaveBeenCalledWith({ portfolioId: 3, transactionId: 41 }, { notes: 'Bonus', transactionDate: '2026-07-01' }))
      })

      it.each([['left as it is', shown], ['emptied', '']])('goes with a changed quantity when it is %s', async (_how, typed) => {
        const onEditTransaction = jest.fn().mockResolvedValue(undefined)
        const { view } = await openEdit(row, onEditTransaction)
        await fireEvent.changeText(view.getByLabelText('Unit price'), typed)
        await fireEvent.changeText(view.getByLabelText('Quantity'), '5')
        await saveEdit(view)
        await waitFor(() => expect(onEditTransaction).toHaveBeenCalledWith({ portfolioId: 3, transactionId: 41 }, { ...amounts, ...price, quantity: '5' }))
        // What the form sends has to pass the request's own check as well.
        expect(freezePortfolioTransactionEdit(onEditTransaction.mock.calls[0]![1] as PortfolioTransactionEditDraft)).toMatchObject({ ...price, quantity: '5' })
      })
    })

    it.each(['0', '-3'])('takes a typed price of %s, as web does', async (typed) => {
      const onEditTransaction = jest.fn().mockResolvedValue(undefined)
      const { view } = await openEdit(transaction, onEditTransaction)
      await fireEvent.changeText(view.getByLabelText('Unit price'), typed)
      await saveEdit(view)
      await waitFor(() => expect(onEditTransaction).toHaveBeenCalledWith({ portfolioId: 3, transactionId: 41 }, { ...amounts, unitPrice: typed }))
    })

    it("holds a savings certificate to the API's price of 1, except one stored otherwise", async () => {
      const certificate = { ...transaction, name: 'Série F', quantity: 1000, ticker: 'CA-SERIE-F', unitPrice: 0 }
      const view = await provider(screenWith(certificate, jest.fn()))
      await fireEvent.press(view.getByRole('button', { name: 'Actions for CA-SERIE-F' }))
      await fireEvent.press(view.getByRole('menuitem', { name: 'Edit' }))
      const save = () => view.getByRole('button', { name: 'Save changes' })
      expect(save()).toBeEnabled()
      await fireEvent.changeText(view.getByLabelText('Unit price'), '-1')
      expect(save()).toBeDisabled()
      await fireEvent.changeText(view.getByLabelText('Unit price'), '1')
      expect(save()).toBeEnabled()
    })

    it('offers a minus where the price can be below zero', async () => {
      const { view } = await openEdit(transaction, jest.fn())
      expect(view.getByLabelText('Unit price').props.keyboardType).toBe('decimal-pad')
      await view.unmount()
      const { view: withdrawal } = await openEdit({ ...transaction, type: 'WITHDRAWAL' }, jest.fn())
      expect(withdrawal.getByLabelText('Unit price').props.keyboardType).toBe('numbers-and-punctuation')
    })

    it('closes without a request when nothing was changed', async () => {
      const onEditTransaction = jest.fn().mockResolvedValue(undefined)
      const { view } = await openEdit(transaction, onEditTransaction)
      await saveEdit(view)
      await waitFor(() => expect(view.queryByLabelText('Quantity')).not.toBeOnTheScreen())
      expect(onEditTransaction).not.toHaveBeenCalled()
    })

    it('shows an error and does not save a number it cannot read', async () => {
      const onEditTransaction = jest.fn().mockResolvedValue(undefined)
      const view = await provider(<PortfolioActivityScreen state={{ status: 'loaded', rows: [transaction] }} aggregate={false} filters={{}} {...callbacks} onEditTransaction={onEditTransaction} />)
      await openRowMenu(view, 'Edit')
      await fireEvent.changeText(view.getByLabelText('Unit price'), '1.2.3')
      expect(view.getByText('Enter a valid unit price.')).toBeOnTheScreen()
      expect(view.getByRole('button', { name: 'Save changes' })).toBeDisabled()
      await fireEvent.press(view.getByRole('button', { name: 'Save changes' }))
      expect(onEditTransaction).not.toHaveBeenCalled()
    })

    it('closes the form and discards the draft on cancel without submitting', async () => {
      const onEditTransaction = jest.fn().mockResolvedValue(undefined)
      const view = await provider(<PortfolioActivityScreen state={{ status: 'loaded', rows: [transaction] }} aggregate={false} filters={{}} {...callbacks} onEditTransaction={onEditTransaction} />)
      await openRowMenu(view, 'Edit')
      await fireEvent.changeText(view.getByLabelText('Quantity'), '999')
      await fireEvent.press(view.getByRole('button', { name: 'Cancel' }))
      expect(onEditTransaction).not.toHaveBeenCalled()
      expect(view.queryByLabelText('Quantity')).not.toBeOnTheScreen()
      expect(view.getByRole('button', { name: /^Actions for/ })).toBeOnTheScreen()
    })

    it('keeps the form open and shows a scoped failure on a rejected save', async () => {
      const onEditTransaction = jest.fn().mockRejectedValue(new Error('boom'))
      const view = await provider(<PortfolioActivityScreen state={{ status: 'loaded', rows: [transaction] }} aggregate={false} filters={{}} {...callbacks} onEditTransaction={onEditTransaction} />)
      await openRowMenu(view, 'Edit')
      await fireEvent.changeText(view.getByLabelText('Quantity'), '5')
      await fireEvent.press(view.getByRole('button', { name: 'Save changes' }))
      expect(await view.findByRole('alert')).toHaveTextContent(/could not be changed/i)
      expect(view.getByLabelText('Quantity')).toBeOnTheScreen()
    })

    it('sends an explicit null when notes are cleared, distinct from leaving notes untouched', async () => {
      const noted = { ...transaction, id: 'transaction:2', notes: 'Original note' }
      const onEditTransaction = jest.fn().mockResolvedValue(undefined)
      const view = await provider(<PortfolioActivityScreen state={{ status: 'loaded', rows: [noted] }} aggregate={false} filters={{}} {...callbacks} onEditTransaction={onEditTransaction} />)
      await openRowMenu(view, 'Edit')
      await fireEvent.changeText(view.getByLabelText('Notes'), '')
      await fireEvent.press(view.getByRole('button', { name: 'Save changes' }))
      await waitFor(() => expect(onEditTransaction).toHaveBeenCalledWith({ portfolioId: 3, transactionId: 41 }, { notes: '' }))
    })
  })
})

describe('editing a sale', () => {
  const sale = { ...transaction, amount: -20.25, quantity: -2.5, type: 'SELL', typeLabel: 'Sell' }
  const redemption = { ...sale, amount: -10_500.5, name: 'Certificado de Aforro — Série F', quantity: -10_000, ticker: 'CA-SERIE-F', unitPrice: 1 }
  const save = () => screen.getByRole('button', { name: 'Save changes' })
  const received = () => screen.getByLabelText('Amount received')

  async function edit(row: typeof sale) {
    const onEditTransaction = jest.fn().mockResolvedValue(undefined)
    const view = await provider(<PortfolioActivityScreen state={{ status: 'loaded', rows: [row] }} aggregate={false} portfolioId={3} filters={{}} {...callbacks} onEditTransaction={onEditTransaction} />)
    await fireEvent.press(view.getByRole('button', { name: `Actions for ${row.ticker}` }))
    await fireEvent.press(view.getByRole('menuitem', { name: 'Edit' }))
    /** What was sent, without the fields left out. */
    const sent = () => JSON.parse(JSON.stringify(onEditTransaction.mock.calls[0]?.[1] ?? null)) as unknown
    return { sent, view }
  }

  beforeEach(() => { mockEstimate.mockReset().mockImplementation((request) => ({ estimate: request ? Number(request.quantity) * 1.05 : null, isFetching: false, isUnsupported: false })) })

  // The API sends a sale's quantity negative.
  it('shows the shares sold as a plain quantity and saves its notes alone', async () => {
    const { sent, view } = await edit(sale)
    expect(view.getByLabelText('Quantity')).toHaveDisplayValue('2.5')
    await fireEvent.changeText(view.getByLabelText('Notes'), 'Rebalanced')
    await fireEvent.press(save())
    await waitFor(() => expect(sent()).toEqual({ notes: 'Rebalanced' }))
  })

  it('shows the principal and the amount received, and leaves both alone when only the notes change', async () => {
    const { sent, view } = await edit(redemption)
    expect(view.getByLabelText('Principal redeemed')).toHaveDisplayValue('10000')
    expect(received()).toHaveDisplayValue('10500.5')
    expect(view.queryByLabelText('Unit price')).toBeNull()
    await fireEvent.changeText(view.getByLabelText('Notes'), 'To the current account')
    await fireEvent.press(save())
    await waitFor(() => expect(sent()).toEqual({ notes: 'To the current account' }))
  })

  it('saves a new amount received with the principal it was paid for', async () => {
    const { sent } = await edit(redemption)
    await fireEvent.changeText(received(), '10,499.99')
    await fireEvent.press(save())
    await waitFor(() => expect(sent()).toEqual({ amountReceived: '10499.99', quantity: '10000', settlementCurrencyId: 1 }))
  })

  it('forgets the amount received when it is emptied', async () => {
    const { sent, view } = await edit(redemption)
    await fireEvent.changeText(received(), '')
    await fireEvent.press(save())
    await waitFor(() => expect(sent()).toEqual({ amountReceived: null, quantity: '10000', settlementCurrencyId: 1 }))
    expect(view).toBeTruthy()
  })

  it('fills the amount in again for a new principal, on screen, and sends the two together', async () => {
    const { sent, view } = await edit(redemption)
    await fireEvent.changeText(view.getByLabelText('Principal redeemed'), '4000')
    expect(save()).toBeDisabled()
    await waitFor(() => expect(received()).toHaveDisplayValue('4200'))
    await fireEvent.press(save())
    await waitFor(() => expect(sent()).toEqual({ amountReceived: '4200', quantity: '4000', settlementCurrencyId: 1 }))
  })

  it('says when the new principal is more than what is held with this redemption undone', async () => {
    const { view } = await edit(redemption)
    await fireEvent.changeText(view.getByLabelText('Principal redeemed'), '12000')
    expect(view.queryByText(/more than the/)).toBeNull()
    await fireEvent.changeText(view.getByLabelText('Principal redeemed'), '12001')
    expect(view.getByText(/more than the €12,000.00/)).toBeOnTheScreen()
  })

  it('says no gain is recorded when a new principal leaves the amount empty', async () => {
    mockEstimate.mockReturnValue({ estimate: null, isFetching: false, isUnsupported: false })
    const { sent, view } = await edit(redemption)
    await fireEvent.changeText(view.getByLabelText('Principal redeemed'), '4000')
    await waitFor(() => expect(save()).toBeEnabled())
    expect(received()).toHaveDisplayValue('')
    expect(view.getByText(/no gain is recorded/)).toBeOnTheScreen()
    await fireEvent.press(save())
    await waitFor(() => expect(sent()).toEqual({ amountReceived: null, quantity: '4000', settlementCurrencyId: 1 }))
  })

  it('leaves an amount that was never given empty, and its currency alone, until one is typed', async () => {
    const { sent, view } = await edit({ ...redemption, amount: -10_000, currency: 'USD', currencyKey: 2 })
    expect(received()).toHaveDisplayValue('')
    await fireEvent.changeText(view.getByLabelText('Notes'), 'Old one')
    await fireEvent.press(save())
    await waitFor(() => expect(sent()).toEqual({ notes: 'Old one' }))
  })

  it('moves an old redemption to euros with its amount received', async () => {
    const { sent } = await edit({ ...redemption, amount: -10_000, currency: 'USD', currencyKey: 2 })
    await fireEvent.changeText(received(), '10500.50')
    await fireEvent.press(save())
    await waitFor(() => expect(sent()).toEqual({ amountReceived: '10500.50', quantity: '10000', settlementCurrencyId: 1 }))
  })
})
