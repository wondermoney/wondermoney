import { fireEvent, render } from '@testing-library/react-native'
import { I18nextProvider } from 'react-i18next'
import { Platform } from 'react-native'

import { initMobileI18n } from '@/lib/i18n'
import { themeTokens } from '@/theme/tokens'

import { PortfolioTickerSearchField } from './portfolio-ticker-search-field'

// Debounce + request behavior belongs to useTickerSearch's own test (use-ticker-search.test.tsx);
// this field only needs to render whatever that hook reports, matching how markets-search-route
// mocks the same hook for its own tests.
const mockUseTickerSearch = jest.fn()
jest.mock('@/features/markets/use-ticker-search', () => ({
  useTickerSearch: (term: string) => mockUseTickerSearch(term),
}))

const palette = themeTokens.colors.light
const appleResult = { currency: 'USD', exchange: 'NASDAQ', name: 'Apple Inc', symbol: 'AAPL', type: 'stock' }

async function renderField(onSelect: jest.Mock) {
  const i18n = await initMobileI18n('en')
  return render(
    <I18nextProvider i18n={i18n}>
      <PortfolioTickerSearchField label="Search for a ticker" palette={palette} onSelect={onSelect} />
    </I18nextProvider>,
  )
}

describe('PortfolioTickerSearchField', () => {
  beforeEach(() => mockUseTickerSearch.mockReset())

  it('queries as the user types and reports the picked result, clearing the field', async () => {
    mockUseTickerSearch.mockReturnValue({ data: { results: [appleResult] }, isFetching: false })
    const onSelect = jest.fn()
    const view = await renderField(onSelect)

    await fireEvent.changeText(view.getByLabelText('Search for a ticker'), 'aapl')
    expect(mockUseTickerSearch).toHaveBeenLastCalledWith('aapl')

    await fireEvent.press(view.getByRole('button', { name: 'Apple Inc, AAPL, NASDAQ, USD' }))
    expect(onSelect).toHaveBeenCalledWith(appleResult)
    expect(view.getByLabelText('Search for a ticker')).toHaveProp('value', '')
  })

  it('leaves a drag on a long text to the page on Android', async () => {
    const os = jest.replaceProperty(Platform, 'OS', 'android')
    try {
      mockUseTickerSearch.mockReturnValue({ data: undefined, isFetching: false })
      const view = await renderField(jest.fn())
      const input = view.getByLabelText('Search for a ticker')
      await fireEvent(input, 'scroll', { nativeEvent: { contentOffset: { x: 134, y: 0 } } })
      expect(input.parent?.props.pointerEvents).toBe('box-only')
    } finally {
      os.restore()
    }
  })

  it('shows a loading indicator while a search is in flight', async () => {
    mockUseTickerSearch.mockReturnValue({ data: undefined, isFetching: true })
    const view = await renderField(jest.fn())
    await fireEvent.changeText(view.getByLabelText('Search for a ticker'), 'aapl')
    expect(view.getByRole('progressbar')).toHaveTextContent('Searching…')
  })

  it('shows a no-results message once a search comes back empty', async () => {
    mockUseTickerSearch.mockReturnValue({ data: { results: [] }, isFetching: false })
    const view = await renderField(jest.fn())
    await fireEvent.changeText(view.getByLabelText('Search for a ticker'), 'zzz')
    expect(view.getByText('No matching tickers found')).toBeOnTheScreen()
  })

  it('shows what a typed ticker stands for on a server without market data, and picks only what is pressed', async () => {
    const airbus = { currency: 'EUR', exchange: 'XPAR', financialAssetId: 7, isin: 'NL0000235190', name: 'Airbus SE', symbol: 'AIR.PA', type: 'Stock' }
    mockUseTickerSearch.mockReturnValue({ data: { results: [airbus] }, isFetching: false, isUnavailable: true })
    const onSelect = jest.fn()
    const view = await renderField(onSelect)
    expect(view.queryByText(/no market data/)).toBeNull()

    await fireEvent.changeText(view.getByLabelText('Search for a ticker'), 'air')
    expect(view.getByText(/no market data set up.*AAPL or VWCE\.DE/)).toBeOnTheScreen()
    expect(view.getByText('AIR.PA · XPAR · EUR')).toBeOnTheScreen()
    expect(onSelect).not.toHaveBeenCalled()
    await fireEvent.press(view.getByRole('button', { name: 'Airbus SE, AIR.PA, XPAR, EUR' }))
    expect(onSelect).toHaveBeenCalledWith(airbus)
  })

  it.each([
    ['unknown', "This server doesn't know this ticker and has no market data to look it up."],
    ['failed', "Couldn't look up this ticker. Try again."],
  ])('says why there is nothing to pick when the lookup ended as %s', async (lookupProblem, message) => {
    mockUseTickerSearch.mockReturnValue({ data: undefined, isFetching: false, isUnavailable: true, lookupProblem })
    const view = await renderField(jest.fn())
    await fireEvent.changeText(view.getByLabelText('Search for a ticker'), 'nopex')
    expect(view.getByText(message)).toBeOnTheScreen()
    expect(view.queryByRole('button')).toBeNull()
    expect(view.queryByText('No matching tickers found')).toBeNull()
  })

  it('shows neither loading nor empty state before the user has typed anything', async () => {
    mockUseTickerSearch.mockReturnValue({ data: undefined, isFetching: false })
    const view = await renderField(jest.fn())
    expect(view.queryByText('No matching tickers found')).toBeNull()
    expect(view.queryByRole('progressbar')).toBeNull()
  })
})
