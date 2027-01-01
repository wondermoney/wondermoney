import { fireEvent, render, waitFor } from '@testing-library/react-native'
import { I18nextProvider } from 'react-i18next'
import { Alert } from 'react-native'

import { ApiError } from '@/lib/api/errors'
import { initMobileI18n } from '@/lib/i18n'

import { HoldingDetailRoute } from './holding-detail-route'

const mockReplace = jest.fn()
const mockSignOut = jest.fn()
let mockParams: Record<string, string | string[] | undefined> = {}

const metadata = { portfolio: { portfolioKey: 3, name: 'Broker', description: null, currencyKey: { code: 'EUR' } } }
const dashboard = { quickStats: { bestPerformer: null, biggestPosition: null, holdingsCount: 1, worstPerformer: null }, summary: { assetCount: 1, currency: 'EUR', lastUpdated: '2026-07-19T10:00:00.000Z', periodLabel: 'YTD', periodReturn: null, realizedGains: 0, totalGainLoss: 0, totalGainLossPercent: 0, totalValue: 1100, unrealizedGains: 0 } }
const rawHolding = { allocation: 12.5, averageBuyPrice: 90, currency: 'EUR', currentPrice: 110, currentValue: 1100, financialAssetKey: 8, financialAssetName: 'Apple Inc.', financialAssetSymbol: 'AAPL', financialAssetType: 'Stock', quantity: 10, realizedGains: 48.75, unrealizedGains: 200, unrealizedGainsPercentage: 22.2 }
const holdings = { holdings: [rawHolding] }
// The API filters the activity by the holding's ticker.
const activityResponse = { total: 1, transactions: [
  { financialAssetKey: { financialAssetKey: 8, name: 'Apple Inc.', symbol: 'AAPL' }, financialTransactionTypeKey: { financialTransactionTypeKey: 1, name: 'BUY' }, portfolioKey: { name: 'Broker', portfolioKey: 3 }, quantity: 10, settlementAmount: 1100, transactionDate: '2026-07-20T00:00:00.000Z', transactionKey: 1 },
] }
const mockUseActivity = jest.fn()
const mockUseTotals = jest.fn()
const totalsResponse = { completeness: { currencyCode: 'USD', isComplete: true, unconvertedCurrencies: [], unconvertedTransactions: 0 }, currencyCode: 'USD', dividendsReceived: 7, firstTransactionDate: '2026-07-20T00:00:00.000Z', lastTransactionDate: '2026-07-20T00:00:00.000Z', netInvested: 1100, totalBought: 1100, totalSold: 0, transactionCount: 1 }
let mockTotals: { data?: unknown; isError?: boolean; refetch: jest.Mock } = { data: totalsResponse, refetch: jest.fn() }

let mockDetail: { data?: unknown; isAccessTransition: boolean; isInitialLoading: boolean; isInvalidId: boolean; isNotFound: boolean; isRefreshing: boolean; refetch: jest.Mock } = {
  data: { dashboard, holdings, metadata }, isAccessTransition: false, isInitialLoading: false, isInvalidId: false, isNotFound: false, isRefreshing: false, refetch: jest.fn(),
}
let mockActivity: { data?: unknown; hasMore?: boolean; isLoadMoreError?: boolean; isAccessTransition: boolean; isInitialLoading: boolean; isRefreshing: boolean; loadMore?: jest.Mock; refetch: jest.Mock } = {
  data: activityResponse, isAccessTransition: false, isInitialLoading: false, isRefreshing: false, refetch: jest.fn(),
}

jest.mock('expo-router', () => ({ useLocalSearchParams: () => mockParams, useRouter: () => ({ replace: mockReplace }) }))
jest.mock('@/components/providers/product-runtime-provider', () => ({ useProductRuntime: () => ({ signOut: mockSignOut }) }))
const mockDelete = jest.fn()
const mockEdit = jest.fn()
let mockAccess: 'allowed' | 'refused' = 'allowed'
jest.mock('@/features/household/use-write-access', () => ({ useHouseholdWriteAccess: () => ({ access: mockAccess, refetch: jest.fn() }) }))
jest.mock('./use-delete-portfolio-transaction', () => ({ ...jest.requireActual('./use-delete-portfolio-transaction'), useDeletePortfolioTransaction: () => ({ mutateAsync: mockDelete }) }))
jest.mock('./use-edit-portfolio-transaction', () => ({ ...jest.requireActual('./use-edit-portfolio-transaction'), useEditPortfolioTransaction: () => ({ mutateAsync: mockEdit }) }))
jest.mock('./use-portfolio-currencies', () => ({ usePortfolioCurrencies: () => ({}) }))
jest.mock('./use-held-certificates', () => ({ useHeldCertificates: () => ({ certificates: [] }) }))
jest.mock('./redemption-amount', () => ({ RedemptionAmountRow: () => null, useOverRedeemedMessage: () => null, useRedemptionAmount: () => ({}) }))
jest.mock('./use-portfolio-detail', () => ({ usePortfolioDetail: () => mockDetail }))
jest.mock('./use-holding-totals', () => ({ useHoldingTotals: (...args: unknown[]) => { mockUseTotals(...args); return mockTotals } }))
const mockUsePrices = jest.fn()
let mockPrices: { data?: unknown; error?: unknown; isError: boolean; isFetching: boolean; isLoading: boolean; refetch: jest.Mock }
jest.mock('./use-holding-prices', () => ({ useHoldingPriceHistory: (...args: unknown[]) => { mockUsePrices(...args); return mockPrices } }))
jest.mock('./use-portfolio-activity', () => ({ usePortfolioActivity: (...args: unknown[]) => { mockUseActivity(...args); return mockActivity } }))

async function renderRoute() {
  const i18n = await initMobileI18n('en')
  return render(<I18nextProvider i18n={i18n}><HoldingDetailRoute /></I18nextProvider>)
}

describe('HoldingDetailRoute', () => {
  beforeEach(() => {
    mockReplace.mockReset(); mockSignOut.mockReset(); mockUseActivity.mockReset(); mockUseTotals.mockReset(); mockDelete.mockReset().mockResolvedValue(undefined); mockEdit.mockReset().mockResolvedValue(undefined); mockAccess = 'allowed'
    mockTotals = { data: totalsResponse, refetch: jest.fn() }
    mockUsePrices.mockReset()
    mockPrices = { data: { currency: 'USD', prices: [] }, error: null, isError: false, isFetching: false, isLoading: false, refetch: jest.fn() }
    mockParams = { portfolioId: '3', assetId: '8' }
    mockDetail = { data: { dashboard, holdings, metadata }, isAccessTransition: false, isInitialLoading: false, isInvalidId: false, isNotFound: false, isRefreshing: false, refetch: jest.fn() }
    mockActivity = { data: activityResponse, isAccessTransition: false, isInitialLoading: false, isRefreshing: false, refetch: jest.fn() }
  })

  it('finds the matching holding by asset id and asks the API for its ticker\'s activity', async () => {
    const view = await renderRoute()
    expect(view.getByText('AAPL')).toBeOnTheScreen()
    expect(view.getByText('Buy')).toBeOnTheScreen()
    expect(mockUseActivity).toHaveBeenLastCalledWith(3, {}, { assetId: 8, enabled: true })
  })

  it('shows the holding\'s totals from the API, in the currency it summed them in', async () => {
    const view = await renderRoute()
    expect(mockUseTotals).toHaveBeenLastCalledWith(3, 8, { enabled: true })
    expect(view.getByLabelText('Total bought, $1,100.00')).toBeOnTheScreen()
    expect(view.getByLabelText('Dividends received, $7.00')).toBeOnTheScreen()
  })

  it('shows the holding without totals while they are not there', async () => {
    mockTotals = { data: undefined, refetch: jest.fn() }
    const view = await renderRoute()
    expect(view.getByText('AAPL')).toBeOnTheScreen()
    expect(view.queryByLabelText(/Total bought/)).not.toBeOnTheScreen()
  })

  it('lets the user retry just the holding totals after they fail to load', async () => {
    mockTotals = { data: undefined, isError: true, refetch: jest.fn() }
    const view = await renderRoute()
    expect(view.getByText('AAPL')).toBeOnTheScreen()
    await fireEvent.press(view.getByRole('button', { name: 'Retry' }))
    expect(mockTotals.refetch).toHaveBeenCalledTimes(1)
    expect(mockActivity.refetch).not.toHaveBeenCalled()
    expect(mockDetail.refetch).not.toHaveBeenCalled()
  })

  it('labels cached totals after a refresh fails and lets the user retry just the totals', async () => {
    mockTotals = { data: totalsResponse, isError: true, refetch: jest.fn() }
    const view = await renderRoute()
    expect(view.getByLabelText('Total bought, $1,100.00')).toBeOnTheScreen()
    expect(view.getByText('Could not refresh the holding totals. Showing the last loaded totals.')).toBeOnTheScreen()
    await fireEvent.press(view.getByRole('button', { name: 'Retry' }))
    expect(mockTotals.refetch).toHaveBeenCalledTimes(1)
    expect(mockDetail.refetch).not.toHaveBeenCalled()
  })

  it('keeps the holding value visible while the trades are still loading', async () => {
    mockActivity = { ...mockActivity, data: undefined, isInitialLoading: true }
    const view = await renderRoute()
    expect(view.getByText('AAPL')).toBeOnTheScreen()
    expect(view.getByText('Loading portfolio activity')).toBeOnTheScreen()
    expect(view.queryByText('No transactions for this holding yet')).toBeNull()
  })

  it('keeps the holding visible and lets the user retry a failed activity read', async () => {
    mockActivity.data = undefined
    const view = await renderRoute()
    expect(view.getByText('AAPL')).toBeOnTheScreen()
    expect(view.queryByText('No transactions for this holding yet')).not.toBeOnTheScreen()
    await fireEvent.press(view.getByRole('button', { name: 'Retry' }))
    expect(mockActivity.refetch).toHaveBeenCalledTimes(1)
    expect(mockDetail.refetch).not.toHaveBeenCalled()
  })

  const tradeMenu = { name: 'Actions for Buy, Jul 20, 2026' }
  const confirmDelete = () => jest.spyOn(Alert, 'alert').mockImplementation((_title, _message, buttons) => buttons?.[1]?.onPress?.())

  it("edits a trade in the holding's portfolio", async () => {
    const view = await renderRoute()
    await fireEvent.press(view.getByRole('button', tradeMenu))
    await fireEvent.press(view.getByText('Edit'))
    await fireEvent.changeText(view.getByLabelText('Quantity'), '12')
    await fireEvent.press(view.getByRole('button', { name: 'Save changes' }))
    await waitFor(() => expect(mockEdit).toHaveBeenCalledWith({ portfolioId: 3, transactionId: 1, draft: { originalCurrencyId: null, originalUnitPrice: null, quantity: '12' } }))
  })

  it.each([
    ['the only trade, then leaves the holding that is gone', 1, true],
    ['one trade of several, and stays', 2, false],
  ])('deletes %s', async (_what, trades, leaves) => {
    const [first] = activityResponse.transactions
    mockActivity = { ...mockActivity, data: { total: trades, transactions: Array.from({ length: trades }, (_, index) => ({ ...first, transactionKey: index + 1 })) } }
    const alert = confirmDelete()
    const view = await renderRoute()
    await fireEvent.press(view.getAllByRole('button', tradeMenu)[0]!)
    await fireEvent.press(view.getByText('Delete'))
    await waitFor(() => expect(mockDelete).toHaveBeenCalledWith({ portfolioId: 3, transactionId: 1 }))
    expect(alert).toHaveBeenCalledWith('Delete this transaction?', expect.stringContaining('AAPL'), expect.anything(), expect.anything())
    expect(mockReplace).toHaveBeenCalledTimes(leaves ? 1 : 0)
    alert.mockRestore()
  })

  it('shows the price history of a security, to set a price in', async () => {
    const view = await renderRoute()
    expect(mockUsePrices).toHaveBeenLastCalledWith(8, { enabled: true })
    expect(view.getByText('Price history')).toBeOnTheScreen()
    expect(view.getByRole('button', { name: 'Set price' })).toBeOnTheScreen()
  })

  it('offers no price to someone who can only read', async () => {
    mockAccess = 'refused'
    const view = await renderRoute()
    expect(view.getByText('Price history')).toBeOnTheScreen()
    expect(view.queryByRole('button', { name: 'Set price' })).toBeNull()
  })

  it.each([
    ['cash', { financialAssetType: 'Cash' }],
    ['a currency', { financialAssetSymbol: 'CURRENCY_EUR' }],
    ['a savings certificate', { financialAssetType: 'Savings Certificate' }],
  ])('has no price history for %s', async (_what, change) => {
    mockDetail = { ...mockDetail, data: { dashboard, holdings: { holdings: [{ ...rawHolding, ...change }] }, metadata } }
    const view = await renderRoute()
    expect(mockUsePrices).toHaveBeenLastCalledWith(8, { enabled: false })
    expect(view.queryByText('Price history')).toBeNull()
  })

  it('leaves the price history out on a server that has none', async () => {
    mockPrices = { ...mockPrices, data: undefined, error: new ApiError('http', 404), isError: true }
    const view = await renderRoute()
    expect(view.queryByText('Price history')).toBeNull()
    expect(view.getByText('AAPL')).toBeOnTheScreen()
  })

  it('offers someone who can only read no edit or delete', async () => {
    mockAccess = 'refused'
    const view = await renderRoute()
    expect(view.getByText('Buy')).toBeOnTheScreen()
    expect(view.queryByRole('button', tradeMenu)).toBeNull()
  })

  it('retries the portfolio without reading activity or totals before the holding is known', async () => {
    mockDetail.data = undefined
    mockActivity.data = undefined
    const view = await renderRoute()
    await fireEvent.press(view.getByRole('button', { name: 'Retry' }))
    expect(mockDetail.refetch).toHaveBeenCalledTimes(1)
    expect(mockActivity.refetch).not.toHaveBeenCalled()
    expect(mockTotals.refetch).not.toHaveBeenCalled()
  })

  it('holds the activity read until the holding is known', async () => {
    mockParams = { portfolioId: '3', assetId: '99' }
    await renderRoute()
    expect(mockUseActivity).toHaveBeenLastCalledWith(3, {}, { assetId: undefined, enabled: false })
  })

  it('loads the next page of the holding\'s activity on demand', async () => {
    const loadMore = jest.fn()
    mockActivity = { ...mockActivity, hasMore: true, loadMore }
    const view = await renderRoute()
    await fireEvent.press(view.getByRole('button', { name: 'Load more' }))
    expect(loadMore).toHaveBeenCalledTimes(1)
    expect(view.queryByRole('alert')).not.toBeOnTheScreen()
  })

  it('says so when the next page of the holding\'s activity fails, keeping the rows and the button', async () => {
    mockActivity = { ...mockActivity, hasMore: true, isLoadMoreError: true, loadMore: jest.fn() }
    const view = await renderRoute()
    expect(view.getByRole('alert')).toHaveTextContent(/could not load more activity/i)
    expect(view.getByText('Buy')).toBeOnTheScreen()
    expect(view.getByRole('button', { name: 'Load more' })).toBeOnTheScreen()
  })

  it('shows the holding\'s realized gain from the holdings response', async () => {
    const view = await renderRoute()
    expect(view.getByLabelText('Realized gain, +€48.75')).toBeOnTheScreen()
  })

  it('leaves the realized gain out when an older server does not send it', async () => {
    const { realizedGains: _omitted, ...olderHolding } = rawHolding
    mockDetail = { ...mockDetail, data: { dashboard, holdings: { holdings: [olderHolding] }, metadata } }
    const view = await renderRoute()
    expect(view.getByText('AAPL')).toBeOnTheScreen()
    expect(view.queryByLabelText(/^Realized gain/)).not.toBeOnTheScreen()
  })

  it('reports not-found for a malformed asset id without waiting on queries', async () => {
    mockParams = { portfolioId: '3', assetId: '0' }
    const view = await renderRoute()
    expect(view.getByText('Holding not found')).toBeOnTheScreen()
  })

  it('reports not-found when the asset id does not match any holding in this portfolio', async () => {
    mockParams = { portfolioId: '3', assetId: '99' }
    const view = await renderRoute()
    expect(view.getByText('Holding not found')).toBeOnTheScreen()
  })

  it('shows a page loading state while the holding itself is still pending', async () => {
    mockDetail = { ...mockDetail, data: undefined, isInitialLoading: true }
    const view = await renderRoute()
    expect(view.getByRole('progressbar')).toBeOnTheScreen()
  })
})
