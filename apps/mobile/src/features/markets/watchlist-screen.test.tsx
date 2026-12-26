import { fireEvent, render, within } from '@testing-library/react-native'
import { I18nextProvider } from 'react-i18next'

import { initMobileI18n } from '@/lib/i18n'

import { WatchlistScreen, type WatchlistScreenProps } from './watchlist-screen'

const loadedQuote = {
  change: 1.23,
  changePercent: 0.45,
  currency: 'USD',
  marketState: 'open' as const,
  name: 'Apple Inc',
  price: 232.5,
  source: { asOf: '2026-08-10T10:00:00.000Z', provider: 'eodhd' as const },
  symbol: 'AAPL',
  timestamp: '2026-08-10T10:00:00.000Z',
  volume: 1_000_000,
}

const rows = [
  { symbol: 'AAPL', quote: loadedQuote, quoteStatus: 'loaded' as const },
  { symbol: 'ZZZZ', quote: null, quoteStatus: 'error' as const },
  { symbol: 'MSFT', quote: null, quoteStatus: 'loading' as const },
]

async function setup(overrides: Partial<WatchlistScreenProps> = {}) {
  const i18n = await initMobileI18n('en')
  const props: WatchlistScreenProps = {
    state: { status: 'loaded', rows },
    onBack: jest.fn(),
    onRetry: jest.fn(),
    onSelectSymbol: jest.fn(),
    onRemove: jest.fn(),
    removingSymbol: null,
    ...overrides,
  }
  const view = await render(<I18nextProvider i18n={i18n}><WatchlistScreen {...props} /></I18nextProvider>)
  return { view, props }
}

describe('WatchlistScreen', () => {
  it('keeps cached rows visible and offers a retry when refreshing the ticker list failed', async () => {
    const { view, props } = await setup({ state: { status: 'loaded', rows }, refreshFailed: true })
    expect(view.getByTestId('watchlist-row-AAPL')).toBeOnTheScreen()
    await fireEvent.press(view.getByRole('button', { name: 'Retry' }))
    expect(props.onRetry).toHaveBeenCalledTimes(1)
  })

  it('offers a separate retry when a quote failed', async () => {
    const onRetryQuotes = jest.fn()
    const { view, props } = await setup({ state: { status: 'loaded', rows }, onRetryQuotes })
    await fireEvent.press(view.getByRole('button', { name: 'Retry unavailable quotes' }))
    expect(onRetryQuotes).toHaveBeenCalledTimes(1)
    expect(props.onRetry).not.toHaveBeenCalled()
  })

  it.each([
    ['JPY', 3250.5, 0.5, '¥3,250.5', '+¥0.5'],
    ['JPY', 0.000012, -0.000001, '¥0.000012', '-¥0.000001'],
    ['EUR', 232.5, 1.23, '€232.50', '+€1.23'],
    ['KWD', 1.234, 0.005, 'KWD 1.234', '+KWD 0.005'],
    [null, 0.000012, 0.000001, '0.000012', '+0.000001'],
  ])('shows a %s price of %d with the decimals the market quotes', async (currency, price, change, shownPrice, shownChange) => {
    const { view } = await setup({ state: { status: 'loaded', rows: [{ ...rows[0]!, quote: { ...loadedQuote, change, changePercent: null, currency, price } }] } })
    const texts = within(view.getByTestId('watchlist-row-AAPL')).getAllByText(/\d/).map((node) => String(node.props.children).replace(/\u00a0/g, ' ')).filter((text) => text !== '1D')
    expect(texts).toEqual([shownPrice, shownChange])
  })

  it("leads each row with the ticker's logo when known, else its letters", async () => {
    const { view } = await setup({ state: { status: 'loaded', rows: [{ ...rows[0]!, logoUrl: 'https://cdn.example/aapl.png' }, rows[1]!] } })
    const hidden = { includeHiddenElements: true }
    expect(view.getByTestId('watchlist-mark-AAPL-image', hidden)).toBeOnTheScreen()
    expect(view.queryByTestId('watchlist-mark-ZZZZ-image', hidden)).not.toBeOnTheScreen()
    expect(view.getByText('ZZ', hidden)).toBeOnTheScreen()
  })

  it('renders nothing during an access transition', async () => {
    const { view } = await setup({ state: { status: 'access-transition' } })
    expect(view.toJSON()).toBeNull()
  })

  it('shows a loading state', async () => {
    const { view } = await setup({ state: { status: 'loading' } })
    expect(view.getByRole('progressbar')).toBeOnTheScreen()
  })

  it('shows a scoped error state with a working retry action', async () => {
    const { view, props } = await setup({ state: { status: 'error' } })
    expect(view.getByRole('header', { name: 'Could not load watchlist' })).toBeOnTheScreen()
    await fireEvent.press(view.getByRole('button', { name: 'Retry' }))
    expect(props.onRetry).toHaveBeenCalledTimes(1)
  })

  it('shows an invalid-response state with a working retry action', async () => {
    const { view } = await setup({ state: { status: 'invalid-response' } })
    expect(view.getByRole('header', { name: 'Could not verify watchlist data' })).toBeOnTheScreen()
    expect(view.getByRole('button', { name: 'Retry' })).toBeOnTheScreen()
  })

  it('shows a distinct, friendly empty state (not error copy)', async () => {
    const { view } = await setup({ state: { status: 'empty' } })
    expect(view.getByText('No tickers yet')).toBeOnTheScreen()
    expect(view.getByText(/tap the star to add it here/)).toBeOnTheScreen()
    expect(view.queryByText('Could not load watchlist')).not.toBeOnTheScreen()
  })

  it('sends the empty state to the Explorer, falling back to back navigation', async () => {
    const onOpenExplorer = jest.fn()
    const { view } = await setup({ state: { status: 'empty' }, onOpenExplorer })
    await fireEvent.press(view.getByRole('button', { name: 'Go to Explorer' }))
    expect(onOpenExplorer).toHaveBeenCalledTimes(1)
    const fallback = await setup({ state: { status: 'empty' } })
    await fireEvent.press(fallback.view.getByRole('button', { name: 'Go to Explorer' }))
    expect(fallback.props.onBack).toHaveBeenCalledTimes(1)
  })

  it('shows the company name and the day change beside a 1D label, as web does', async () => {
    const { view } = await setup()
    const row = view.getByTestId('watchlist-row-AAPL')
    expect(within(row).getByText('Apple Inc')).toBeOnTheScreen()
    expect(within(row).getByText('1D')).toBeOnTheScreen()
    expect(within(row).getByText('+0.45%')).toBeOnTheScreen()
  })

  it('lists every watchlisted symbol when loaded, with a loaded row showing price and signed change', async () => {
    const { view } = await setup()
    const appleRow = view.getByRole('button', { name: /AAPL.*\$232\.50.*\+\$1\.23/ })
    expect(appleRow).toBeOnTheScreen()
  })

  it('shows a price in the currency the security is listed in', async () => {
    const euroQuote = { ...loadedQuote, currency: 'EUR', name: 'Example AG', symbol: 'EXMP' }
    const { view } = await setup({ state: { status: 'loaded', rows: [{ symbol: 'EXMP', quote: euroQuote, quoteStatus: 'loaded' }] } })
    expect(within(view.getByTestId('watchlist-row-EXMP')).getByText('€232.50')).toBeOnTheScreen()
  })

  it('shows the bare price, with no currency symbol, when the listing currency is unknown', async () => {
    const unknownQuote = { ...loadedQuote, currency: null, name: null, symbol: 'EXMP' }
    const { view } = await setup({ state: { status: 'loaded', rows: [{ symbol: 'EXMP', quote: unknownQuote, quoteStatus: 'loaded' }] } })
    expect(within(view.getByTestId('watchlist-row-EXMP')).getByText('232.50')).toBeOnTheScreen()
  })

  it('keeps a symbol visible and tappable even when its quote failed to load (degraded row)', async () => {
    const { view } = await setup()
    expect(view.getByRole('button', { name: /^ZZZZ/ })).toBeOnTheScreen()
    expect(view.getByText('Market data unavailable')).toBeOnTheScreen()
  })

  it('keeps a symbol visible while its quote is still loading, without showing stale or error copy', async () => {
    const { view } = await setup()
    expect(view.getByRole('button', { name: 'MSFT' })).toBeOnTheScreen()
    expect(within(view.getByTestId('watchlist-row-MSFT')).queryByText('Market data unavailable')).not.toBeOnTheScreen()
  })

  it('shows the last close with its day when the source has no live price', async () => {
    const { view } = await setup({ state: { status: 'loaded', rows: [{
      ...rows[0]!,
      lastClose: { close: 200, changePercent: -1.5, date: '2026-08-07' },
      quote: { ...loadedQuote, change: null, changePercent: null, price: null },
    }] } })
    const row = within(view.getByTestId('watchlist-row-AAPL'))
    expect(row.getByText('$200.00')).toBeOnTheScreen()
    expect(row.getByText('-1.50%')).toBeOnTheScreen()
    expect(row.getByText('Last close · Aug 7')).toBeOnTheScreen()
  })

  it('selects a symbol when its row is pressed', async () => {
    const { view, props } = await setup()
    await fireEvent.press(view.getByRole('button', { name: /^AAPL/ }))
    expect(props.onSelectSymbol).toHaveBeenCalledWith('AAPL')
  })

  it('removes a symbol when its remove action is pressed, independently of navigating that row', async () => {
    const { view, props } = await setup()
    const row = view.getByTestId('watchlist-row-AAPL')
    await fireEvent.press(within(row).getByRole('button', { name: 'Remove AAPL from watchlist' }))
    expect(props.onRemove).toHaveBeenCalledWith('AAPL')
    expect(props.onSelectSymbol).not.toHaveBeenCalled()
  })

  it('disables other remove actions until the current removal finishes', async () => {
    const { view } = await setup({ removingSymbol: 'AAPL' })
    const appleRow = view.getByTestId('watchlist-row-AAPL')
    const zzzzRow = view.getByTestId('watchlist-row-ZZZZ')
    expect(within(appleRow).getByRole('button', { name: 'Remove AAPL from watchlist' })).toBeDisabled()
    expect(within(zzzzRow).getByRole('button', { name: 'Remove ZZZZ from watchlist' })).toBeDisabled()
  })

  it('shows a daily percentage even when price and amount change are unavailable', async () => {
    const { view } = await setup({
      state: { status: 'loaded', rows: [{ ...rows[0]!, quote: { ...loadedQuote, price: null, change: null } }] },
    })
    expect(view.getByText('+0.45%')).toBeOnTheScreen()
  })

  it('shows a failed removal alongside the ticker and allows retrying it', async () => {
    const { view, props } = await setup({ failedRemoval: 'AAPL' })
    expect(view.getByText(/Could not remove AAPL/)).toBeOnTheScreen()
    await fireEvent.press(view.getByRole('button', { name: 'Remove AAPL from watchlist' }))
    expect(props.onRemove).toHaveBeenCalledWith('AAPL')
  })

  it('has no back link of its own: Watchlist is a section tab', async () => {
    const { view } = await setup()
    expect(view.queryByRole('button', { name: 'Back' })).not.toBeOnTheScreen()
  })

  it('keeps allowFontScaling on the title and row text', async () => {
    const { view } = await setup()
    expect(view.getByText('Watchlist').props.allowFontScaling).not.toBe(false)
    expect(view.getByText('AAPL').props.allowFontScaling).not.toBe(false)
  })
})
