import { render, within } from '@testing-library/react-native'
import { I18nextProvider } from 'react-i18next'

import { initMobileI18n } from '@/lib/i18n'

import { HoldingDetailScreen } from './holding-detail-screen'
import { PortfolioDetailScreen } from './portfolio-detail-screen'
import { aggregateDashboardResponseSchema, createPortfolioDashboardEndpoint, portfolioHoldingsResponseSchema } from './portfolios-contract'
import { PortfoliosScreen } from './portfolios-screen'
import { mapHoldings, mapPortfolioOverview, type HoldingViewModel, type PortfolioDetailViewModel, type PortfolioOverviewViewModel } from './portfolios-view-model'

const missingGbp = { currencyCode: 'EUR', isComplete: false, unconvertedCurrencies: ['GBP'], unconvertedTransactions: 1 }
const holding: HoldingViewModel = {
  allocation: 100, averageBuyPrice: 100, currency: 'EUR', currentPrice: 110, currentValue: 110,
  gain: 10, gainPercent: 10, id: 8, isInvalid: false, name: 'Example ETF', quantity: 1, symbol: 'EXM', type: 'ETF',
}
const overview: PortfolioOverviewViewModel = { assetCount: 2, currency: 'EUR', periodReturn: 1, portfolioCount: 1, portfolios: [], realizedGains: 5, totalGainLoss: 10, totalGainLossPercent: 10, totalValue: 110, unrealizedGains: 5 }
const detail: PortfolioDetailViewModel = { assetCount: 2, currency: 'EUR', description: null, id: 3, name: 'Broker', nativeCurrency: 'EUR', periodReturn: null, realizedGains: 5, totalGainLoss: 10, totalGainLossPercent: 10, totalValue: 110, unrealizedGains: 5, holdings: [holding] }
const detailProps = { performance: { state: { status: 'loading' as const }, period: 'YTD' as const, onSelectPeriod: jest.fn() }, onBack: jest.fn(), onOpenActivity: jest.fn(), onRefresh: jest.fn(), onLogout: jest.fn() }
const overviewProps = { analyticsState: { status: 'idle' as const }, onEnableAnalytics: jest.fn(), onRetryAnalytics: jest.fn(), onOpenActivity: jest.fn(), onCreatePortfolio: jest.fn(), onRefresh: jest.fn(), onLogout: jest.fn(), onSelectPortfolio: jest.fn() }
const summary = { assetCount: 2, currency: 'EUR', lastUpdated: '2026-10-20T10:00:00.000Z', periodLabel: 'YTD', periodReturn: null, portfolioCount: 1, realizedGains: 0, totalGainLoss: 200, totalGainLossPercent: 25, totalValue: 1000, unrealizedGains: 200 }

async function renderIn(locale: string, node: React.ReactNode) {
  const i18n = await initMobileI18n(locale)
  return { i18n, view: await render(<I18nextProvider i18n={i18n}>{node}</I18nextProvider>) }
}

describe('a holding with no current price', () => {
  it('asks the API whether the dashboard figures are whole', () => {
    expect(new URLSearchParams(createPortfolioDashboardEndpoint(7).path.split('?')[1]).get('include')?.split(',')).toContain('completeness')
  })

  it.each(['en', 'pt-PT', 'es', 'it', 'fr', 'de'])('makes the gains and the period return unknown, and says why (%s)', async (locale) => {
    const { i18n, view } = await renderIn(locale, <PortfolioDetailScreen state={{ status: 'loaded', data: { ...detail, missingPrice: true } }} {...detailProps} />)

    expect(within(view.getByTestId('portfolio-total-gain')).getByText(i18n.t('portfolioSections.gainUnknown'))).toBeOnTheScreen()
    expect(view.getByTestId('portfolio-total-gain')).not.toHaveTextContent(/\d/)
    for (const testID of ['portfolio-unrealized-gains', 'portfolio-time-weighted']) {
      expect(within(view.getByTestId(testID)).getByText(i18n.t('portfolioSections.noCurrentPrice'))).toBeOnTheScreen()
    }
    // The realized gain needs no current price.
    expect(within(view.getByTestId('portfolio-realized-gains')).queryByText(i18n.t('portfolioSections.noCurrentPrice'))).not.toBeOnTheScreen()
  })

  it('reads a portfolio row\'s gain as unknown, never a loss', async () => {
    const dashboard = aggregateDashboardResponseSchema.parse({
      portfolios: [{ currency: 'EUR', excluded: false, gainPercent: -23.1, isComplete: false, name: 'Shares', portfolioKey: 1, value: 1000, weight: 100 }],
      summary: { ...summary, isComplete: false },
    })
    const data = mapPortfolioOverview({ portfolios: [] }, dashboard)
    expect(data).toMatchObject({ missingPrice: true, portfolios: [{ gainPercent: null }] })

    const { view } = await renderIn('en', <PortfoliosScreen state={{ status: 'loaded', data }} {...overviewProps} />)
    expect(view.getByTestId('portfolio-row').props.accessibilityLabel).not.toContain('23')
  })
})

describe('a trade with no exchange rate into the viewer\'s currency', () => {
  it('makes the overview\'s gains unknown and names the currency', async () => {
    const { view } = await renderIn('en', <PortfoliosScreen state={{ status: 'loaded', data: { ...overview, costCompleteness: missingGbp } }} {...overviewProps} />)

    expect(within(view.getByTestId('portfolio-total-gain')).getByText("The gain can't be worked out yet")).toBeOnTheScreen()
    expect(view.getByTestId('portfolio-cost-unconverted')).toHaveTextContent(/GBP/)
  })

  it('leaves the holding\'s cost and gains unknown, and says why on its detail', async () => {
    const response = portfolioHoldingsResponseSchema.parse({
      holdings: [{
        allocation: 100, averageBuyPrice: 93.33, completeness: missingGbp, currency: 'EUR', currentPrice: 150, currentValue: 2250,
        financialAssetKey: 8, financialAssetName: 'Example ETF', financialAssetSymbol: 'EXM', financialAssetType: 'ETF',
        quantity: 15, realizedGains: null, unrealizedGains: null, unrealizedGainsPercentage: null,
      }],
    })
    const [mapped] = mapHoldings(response)
    expect(mapped).toMatchObject({ averageBuyPrice: null, costCompleteness: missingGbp, gain: null, realizedGain: null })

    const { view } = await renderIn('en', <HoldingDetailScreen state={{ status: 'loaded', holding: mapped!, activity: [], refreshing: false }} onBack={jest.fn()} onRefresh={jest.fn()} onLogout={jest.fn()} />)
    expect(view.getByTestId('holding-cost-unconverted')).toHaveTextContent(/GBP/)
    expect(view.queryByText(/93[.,]33/)).not.toBeOnTheScreen()
  })

  it('keeps the cost of an open position whose only unconverted buy was sold, and leaves the realized gain unknown', async () => {
    const response = portfolioHoldingsResponseSchema.parse({
      holdings: [{
        allocation: 100, averageBuyPrice: 110, completeness: { ...missingGbp, isComplete: true, unconvertedCurrencies: [], unconvertedTransactions: 0 }, currency: 'EUR', currentPrice: 150, currentValue: 1500,
        financialAssetKey: 8, financialAssetName: 'Example ETF', financialAssetSymbol: 'EXM', financialAssetType: 'ETF',
        quantity: 10, realizedCompleteness: missingGbp, realizedGains: null, unrealizedGains: 400, unrealizedGainsPercentage: 36.4,
      }],
    })
    const [mapped] = mapHoldings(response)
    expect(mapped).toMatchObject({ averageBuyPrice: 110, gain: 400, realizedGain: null })

    const { view } = await renderIn('en', <HoldingDetailScreen state={{ status: 'loaded', holding: mapped!, activity: [], refreshing: false }} onBack={jest.fn()} onRefresh={jest.fn()} onLogout={jest.fn()} />)
    expect(view.getByTestId('holding-cost-unconverted')).toHaveTextContent(/GBP/)
  })

  it('shows the distinct trades read by open and realized gains together', async () => {
    const response = portfolioHoldingsResponseSchema.parse({ holdings: [{
      allocation: 100, averageBuyPrice: 93.33, averageUnitCost: null, completeness: missingGbp,
      realizedCompleteness: { ...missingGbp, unconvertedCurrencies: ['GBP', 'JPY'], unconvertedTransactions: 3 },
      gainsCompleteness: { ...missingGbp, unconvertedCurrencies: ['CAD', 'GBP', 'JPY'], unconvertedTransactions: 4 },
      currency: 'EUR', currentPrice: 150, currentValue: 2250,
      financialAssetKey: 8, financialAssetName: 'Example ETF', financialAssetSymbol: 'EXM', financialAssetType: 'ETF',
      quantity: 15, realizedGains: null, unrealizedGains: null, unrealizedGainsPercentage: null,
    }] })
    const [mapped] = mapHoldings(response)
    const { view } = await renderIn('en', <HoldingDetailScreen state={{ status: 'loaded', holding: mapped!, activity: [], refreshing: false }} onBack={jest.fn()} onRefresh={jest.fn()} onLogout={jest.fn()} />)
    expect(view.getByTestId('holding-cost-unconverted')).toHaveTextContent(/4/)
    expect(view.getByTestId('holding-cost-unconverted')).toHaveTextContent(/CAD/)
    expect(view.getByTestId('holding-cost-unconverted')).toHaveTextContent(/JPY/)
  })

  it('hides only the part of the gains a missing rate reaches', async () => {
    const whole = { ...missingGbp, isComplete: true, unconvertedCurrencies: [], unconvertedTransactions: 0 }
    const openOnly = await renderIn('en', <PortfolioDetailScreen state={{ status: 'loaded', data: { ...detail, costCompleteness: missingGbp, realizedCompleteness: whole, unrealizedCompleteness: missingGbp } }} {...detailProps} />)
    expect(within(openOnly.view.getByTestId('portfolio-unrealized-gains')).getByText('—')).toBeOnTheScreen()
    expect(within(openOnly.view.getByTestId('portfolio-realized-gains')).queryByText('—')).not.toBeOnTheScreen()

    const salesOnly = await renderIn('en', <PortfolioDetailScreen state={{ status: 'loaded', data: { ...detail, costCompleteness: missingGbp, realizedCompleteness: missingGbp, unrealizedCompleteness: whole } }} {...detailProps} />)
    expect(within(salesOnly.view.getByTestId('portfolio-realized-gains')).getByText('—')).toBeOnTheScreen()
    expect(within(salesOnly.view.getByTestId('portfolio-unrealized-gains')).queryByText('—')).not.toBeOnTheScreen()
  })

  it('shows no note when every trade converted', async () => {
    const { view } = await renderIn('en', <PortfoliosScreen state={{ status: 'loaded', data: { ...overview, costCompleteness: { ...missingGbp, isComplete: true, unconvertedCurrencies: [], unconvertedTransactions: 0 } } }} {...overviewProps} />)

    expect(view.queryByTestId('portfolio-cost-unconverted')).not.toBeOnTheScreen()
  })
})
