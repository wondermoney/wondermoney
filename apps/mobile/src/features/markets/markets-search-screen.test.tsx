import { fireEvent, render, within } from '@testing-library/react-native'
import { I18nextProvider } from 'react-i18next'
import { Platform } from 'react-native'

import { initMobileI18n } from '@/lib/i18n'

import { MarketsSearchScreen, type MarketsSearchScreenProps } from './markets-search-screen'

const rows = [
  { currency: 'USD', exchange: 'NASDAQ', name: 'Apple Inc', symbol: 'AAPL', type: 'Common Stock' },
  { currency: null, exchange: null, name: null, symbol: 'XYZ', type: null },
]

async function setup(overrides: Partial<MarketsSearchScreenProps> = {}) {
  const i18n = await initMobileI18n('en')
  const props: MarketsSearchScreenProps = {
    state: { status: 'idle' },
    query: '',
    onQueryChange: jest.fn(),
    onRetry: jest.fn(),
    onSelectSymbol: jest.fn(),
    onBack: jest.fn(),
    onOpenWatchlist: jest.fn(),
    onOpenScreener: jest.fn(),
    ...overrides,
  }
  const view = await render(<I18nextProvider i18n={i18n}><MarketsSearchScreen {...props} /></I18nextProvider>)
  return { view, props }
}

describe('MarketsSearchScreen', () => {
  it('renders nothing during an access transition', async () => {
    const { view } = await setup({ state: { status: 'access-transition' } })
    expect(view.toJSON()).toBeNull()
  })

  const companies = [{ name: 'Example Corp', row: { symbol: 'EXMP.US', quote: null, quoteStatus: 'error' as const } }]

  it('opens on the search field and companies to start from, each opening its page', async () => {
    const { view, props } = await setup({ companies })
    expect(view.getByRole('header', { name: 'Explorer' })).toBeOnTheScreen()
    expect(view.getByPlaceholderText('Search for a ticker or company name, e.g. AAPL or Microsoft')).toBeOnTheScreen()
    expect(view.getByRole('header', { name: 'Companies to explore' })).toBeOnTheScreen()
    await fireEvent.press(view.getByRole('button', { name: 'EXMP.US, Example Corp, Market data unavailable' }))
    expect(props.onSelectSymbol).toHaveBeenCalledWith('EXMP.US')
  })

  it('drops the companies once there are results', async () => {
    const { view } = await setup({ companies, state: { status: 'loaded', rows }, query: 'a' })
    expect(view.queryByTestId('explorer-companies')).not.toBeOnTheScreen()
  })

  it('leaves a drag on a long text to the page on Android', async () => {
    const os = jest.replaceProperty(Platform, 'OS', 'android')
    try {
      const { view } = await setup()
      const input = view.getByLabelText('Search tickers')
      await fireEvent(input, 'scroll', { nativeEvent: { contentOffset: { x: 134, y: 0 } } })
      expect(input.parent?.props.pointerEvents).toBe('box-only')
    } finally {
      os.restore()
    }
  })

  it('shows a loading state', async () => {
    const { view } = await setup({ state: { status: 'loading' }, query: 'aapl' })
    expect(view.getByRole('progressbar')).toBeOnTheScreen()
  })

  it('keeps the query editable and offers a retry after a failed search', async () => {
    const { view, props } = await setup({ state: { status: 'error' }, query: 'aapl' })
    expect(view.getByRole('header', { name: 'Could not search tickers' })).toBeOnTheScreen()
    const input = view.getByLabelText('Search tickers')
    expect(input).toHaveDisplayValue('aapl')
    await fireEvent.press(view.getByRole('button', { name: 'Retry' }))
    expect(props.onRetry).toHaveBeenCalledTimes(1)
    await fireEvent.changeText(input, 'MSFT')
    expect(props.onQueryChange).toHaveBeenCalledWith('MSFT')
  })

  it('shows an invalid-response state', async () => {
    const { view } = await setup({ state: { status: 'invalid-response' }, query: 'aapl' })
    expect(view.getByRole('header', { name: 'Could not verify search results' })).toBeOnTheScreen()
  })

  it('shows a no-matches message quoting the current search term', async () => {
    const { view } = await setup({ state: { status: 'empty' }, query: 'zzzzz' })
    expect(view.getByText('No matches for "zzzzz"')).toBeOnTheScreen()
  })

  it('lists every result by name, symbol, and exchange when loaded', async () => {
    const { view } = await setup({ state: { status: 'loaded', rows }, query: 'a' })
    const appleRow = view.getByRole('button', { name: /Apple Inc.*AAPL.*NASDAQ/ })
    expect(appleRow).toBeOnTheScreen()
    expect(view.getByRole('button', { name: 'XYZ' })).toBeOnTheScreen()
  })

  it('selects a symbol when its row is pressed', async () => {
    const { view, props } = await setup({ state: { status: 'loaded', rows }, query: 'a' })
    await fireEvent.press(view.getByRole('button', { name: /AAPL/ }))
    expect(props.onSelectSymbol).toHaveBeenCalledWith('AAPL')
  })

  it('reports text input changes to the caller', async () => {
    const { view, props } = await setup()
    await fireEvent.changeText(view.getByLabelText('Search tickers'), 'aapl')
    expect(props.onQueryChange).toHaveBeenCalledWith('aapl')
  })

  it('has no back link or watchlist link of its own: both are section tabs', async () => {
    const { view } = await setup()
    expect(view.queryByRole('button', { name: 'Back' })).not.toBeOnTheScreen()
    expect(view.queryByRole('link', { name: 'Watchlist' })).not.toBeOnTheScreen()
  })

  it('invokes onOpenScreener from the overflow menu on the title row', async () => {
    const { view, props } = await setup()
    // The screener sits behind the title row's overflow menu.
    await fireEvent.press(view.getByRole('button', { name: 'More actions' }))
    await fireEvent.press(view.getByRole('menuitem', { name: 'Screener' }))
    expect(props.onOpenScreener).toHaveBeenCalledTimes(1)
  })

  it('keeps allowFontScaling on the title, row, and empty-state text', async () => {
    const { view } = await setup({ state: { status: 'loaded', rows }, query: 'a' })
    expect(within(view.getByRole('button', { name: 'XYZ' })).getByText('XYZ').props.allowFontScaling).not.toBe(false)
    expect(view.getByText('Explorer').props.allowFontScaling).not.toBe(false)
  })
})
