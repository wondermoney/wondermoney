import { fireEvent, render, within } from '@testing-library/react-native'
import { I18nextProvider } from 'react-i18next'
import { StyleSheet } from 'react-native'

import { initMobileI18n } from '@/lib/i18n'

import { mapPortfolioDividendIncome } from './portfolio-activity-view-model'
import { PortfolioDetailScreen } from './portfolio-detail-screen'
import { DividendIncomeSection, PortfolioPositionsSection, PortfolioReturnsSection } from './portfolio-sections'
import { PortfoliosScreen } from './portfolios-screen'
import type { PortfolioDetailViewModel, PortfolioOverviewViewModel } from './portfolios-view-model'

const overview: PortfolioOverviewViewModel = { assetCount: 2, currency: 'EUR', periodReturn: 12.4, portfolioCount: 1, portfolios: [{ currency: 'EUR', description: null, gainPercent: -3.2, id: 3, name: 'Broker', nativeCurrency: 'USD', value: 120 }], totalGainLoss: -4, totalGainLossPercent: -3.2, totalValue: 120 }
const detail: PortfolioDetailViewModel = { assetCount: 1, currency: 'EUR', description: null, id: 3, name: 'Broker', nativeCurrency: 'USD', periodReturn: null, totalGainLoss: 0, totalGainLossPercent: 0, totalValue: 120, holdings: [{ allocation: null, averageBuyPrice: null, currency: 'EUR', currentPrice: null, currentValue: null, gain: null, gainPercent: null, id: 8, isInvalid: true, name: 'Example', quantity: -2, symbol: 'EXM', type: 'Stock' }] }
const performanceProps = { state: { status: 'loading' as const }, period: 'YTD' as const, onSelectPeriod: jest.fn() }

async function provider(node: React.ReactNode) {
  const i18n = await initMobileI18n('en')
  return render(<I18nextProvider i18n={i18n}>{node}</I18nextProvider>)
}

describe('portfolio screens', () => {
  it('shows API currencies and converts percentage points once', async () => {
    const select = jest.fn()
    const add = jest.fn()
    const create = jest.fn()
    const view = await provider(<PortfoliosScreen state={{ status: 'loaded', data: overview }} onCreatePortfolio={create} onAddTransaction={add} onRefresh={jest.fn()} onLogout={jest.fn()} onSelectPortfolio={select} />)
    expect(view.getAllByText(/€120\.00/).length).toBeGreaterThan(0)
    expect(view.getAllByText(/-3\.2%/).length).toBeGreaterThan(0)
    expect(view.queryByText(/-320/)).not.toBeOnTheScreen()
    await fireEvent.press(view.getByTestId('portfolio-row'))
    expect(select).toHaveBeenCalledWith(3)
    // A single portfolio goes directly to the entry form.
    await fireEvent.press(view.getByRole('button', { name: 'Add transaction' }))
    expect(add).toHaveBeenCalledWith(3)
    await fireEvent.press(view.getByRole('button', { name: 'More actions' }))
    await fireEvent.press(view.getByRole('menuitem', { name: 'Create portfolio' }))
    expect(create).toHaveBeenCalledTimes(1)
  })

  it('keeps a portfolio excluded from the aggregate dashboard openable, saying it is outside the totals instead of a weight', async () => {
    const select = jest.fn()
    const data: PortfolioOverviewViewModel = { ...overview, portfolios: [
      { currency: 'EUR', description: null, gainPercent: -3.2, id: 3, name: 'Broker', nativeCurrency: 'USD', value: 120, weight: 100 },
      { currency: 'EUR', description: null, excluded: true, gainPercent: 5, id: 4, name: 'Side pot', nativeCurrency: 'EUR', value: 80, weight: 0 },
    ] }
    const view = await provider(<PortfoliosScreen state={{ status: 'loaded', data }} onCreatePortfolio={jest.fn()} onAddTransaction={jest.fn()} onRefresh={jest.fn()} onLogout={jest.fn()} onSelectPortfolio={select} />)
    const [counted, sidePot] = view.getAllByTestId('portfolio-row')
    expect(within(sidePot!).getByText('Excluded from totals')).toBeOnTheScreen()
    expect(within(counted!).queryByText('Excluded from totals')).not.toBeOnTheScreen()
    await fireEvent.press(sidePot!)
    expect(select).toHaveBeenCalledWith(4)
  })

  it('leads with the value and what it has made, and drives the period and the add flow from the header', async () => {
    const two: PortfolioOverviewViewModel = { ...overview, realizedGains: 0, unrealizedGains: 18.5, totalGainLoss: 20, totalGainLossPercent: 21, periodReturn: 17.06, portfolioCount: 2, portfolios: [...overview.portfolios, { ...overview.portfolios[0]!, id: 4, name: 'Tech picks' }] }
    const period = jest.fn()
    const add = jest.fn()
    const view = await provider(<PortfoliosScreen state={{ status: 'loaded', data: two }} onSelectPeriod={period} onAddTransaction={add} onRefresh={jest.fn()} onLogout={jest.fn()} onSelectPortfolio={jest.fn()} />)
    const summary = view.getByTestId('portfolio-summary')
    expect(within(summary).getByLabelText('Total value, €120.00')).toBeOnTheScreen()
    expect(within(summary).getByText('in 2 portfolios')).toBeOnTheScreen()
    expect(within(view.getByTestId('portfolio-total-gain')).getByText('+21.0%')).toBeOnTheScreen()
    expect(within(view.getByTestId('portfolio-unrealized-gains')).getByText('Not sold yet')).toBeOnTheScreen()
    expect(within(view.getByTestId('portfolio-realized-gains')).getByText('From sales')).toBeOnTheScreen()
    // An API without the two period returns still has the simple one.
    expect(within(view.getByTestId('portfolio-time-weighted')).getByText('+17.06%')).toBeOnTheScreen()
    await fireEvent.press(view.getByRole('button', { name: 'More actions' }))
    await fireEvent.press(view.getByRole('menuitem', { name: /Timeframe/ }))
    await fireEvent.press(view.getByRole('radio', { name: '1 Month' }))
    expect(period).toHaveBeenCalledWith('1M')
    // Two portfolios: the same sheet lists them under "Add transaction".
    await fireEvent.press(view.getByRole('button', { name: 'Add transaction' }))
    expect(view.getByRole('header', { name: 'Add transaction' })).toBeOnTheScreen()
    await fireEvent.press(view.getByRole('menuitem', { name: 'Tech picks' }))
    expect(add).toHaveBeenCalledWith(4)
  })

  it('shows the period\'s time- and money-weighted returns, each explained, with the yearly rate marked', async () => {
    const i18n = await initMobileI18n('en')
    const data: PortfolioOverviewViewModel = { ...overview, periodReturns: { timeWeighted: 8.5, moneyWeighted: -1.25, moneyWeightedAnnualized: true, missingSnapshotDays: 3 } }
    const view = await provider(<PortfoliosScreen period="1Y" state={{ status: 'loaded', data }} onRefresh={jest.fn()} onLogout={jest.fn()} onSelectPortfolio={jest.fn()} />)
    const timeWeighted = view.getByTestId('portfolio-time-weighted')
    const moneyWeighted = view.getByTestId('portfolio-money-weighted')
    expect(within(timeWeighted).getByText('+8.50%')).toBeOnTheScreen()
    expect(within(timeWeighted).getByText(i18n.t('portfolioSections.timeWeightedHelp'))).toBeOnTheScreen()
    expect(within(moneyWeighted).getByText('-1.25%')).toBeOnTheScreen()
    expect(within(moneyWeighted).getByText(i18n.t('portfolioSections.moneyWeightedHelp'))).toBeOnTheScreen()
    expect(within(moneyWeighted).getByText(i18n.t('portfolioSections.moneyReturnedYearly'))).toBeOnTheScreen()
    expect(view.getByTestId('portfolio-missing-snapshots')).toHaveTextContent(i18n.t('portfolioSections.missingSnapshots', { count: 3 }))
  })

  it('says why a weighted return is missing, never a zero, and leaves the figures out for older APIs', async () => {
    const i18n = await initMobileI18n('en')
    const unmeasured: PortfolioDetailViewModel = { ...detail, periodReturns: { timeWeighted: null, moneyWeighted: null, moneyWeightedAnnualized: false, missingSnapshotDays: 0 } }
    const view = await provider(<PortfolioDetailScreen state={{ status: 'loaded', data: unmeasured }} performance={performanceProps} onBack={jest.fn()} onOpenActivity={jest.fn()} onRefresh={jest.fn()} onLogout={jest.fn()} />)
    for (const id of ['portfolio-time-weighted', 'portfolio-money-weighted']) {
      const cell = view.getByTestId(id)
      expect(within(cell).getByText(i18n.t('portfolioSections.needsHistory'))).toBeOnTheScreen()
      expect(within(cell).queryByText(/%/)).not.toBeOnTheScreen()
    }
    expect(view.queryByTestId('portfolio-missing-snapshots')).not.toBeOnTheScreen()

    const older = await provider(<PortfoliosScreen state={{ status: 'loaded', data: overview }} onRefresh={jest.fn()} onLogout={jest.fn()} onSelectPortfolio={jest.fn()} />)
    expect(within(older.getByTestId('portfolio-time-weighted')).getByText('+12.40%')).toBeOnTheScreen()
    expect(older.queryByTestId('portfolio-money-weighted')).not.toBeOnTheScreen()
  })

  it('keeps invalid holdings visible and every valuation unavailable rather than zero', async () => {
    const activity = jest.fn()
    const settings = jest.fn()
    const view = await provider(<PortfolioDetailScreen state={{ status: 'loaded', data: detail }} performance={performanceProps} onBack={jest.fn()} onOpenSettings={settings} onOpenActivity={activity} onRefresh={jest.fn()} onLogout={jest.fn()} />)
    const invalid = view.getByTestId('invalid-holding')
    expect(invalid).toBeOnTheScreen()
    expect(view.getByText('Needs attention')).toBeOnTheScreen()
    // Value and gain both read as missing (an em dash), never as a zero.
    expect(within(invalid).getAllByText('—')).toHaveLength(2)
    expect(within(invalid).queryByText(/€0\.00/)).not.toBeOnTheScreen()
    expect(invalid.props.accessibilityLabel).toMatch(/Current value Unavailable.*Gain or loss Unavailable/)
    await fireEvent.press(view.getByRole('button', { name: 'View activity' }))
    expect(activity).toHaveBeenCalledTimes(1)
    await fireEvent.press(view.getByRole('button', { name: 'More for this portfolio' }))
    await fireEvent.press(view.getByRole('menuitem', { name: 'Portfolio settings' }))
    expect(settings).toHaveBeenCalledTimes(1)
    const holdingTap = jest.fn()
    const withHolding = await provider(<PortfolioDetailScreen state={{ status: 'loaded', data: detail }} performance={performanceProps} onBack={jest.fn()} onOpenActivity={jest.fn()} onOpenHolding={holdingTap} onRefresh={jest.fn()} onLogout={jest.fn()} />)
    await fireEvent.press(withHolding.getByTestId('invalid-holding'))
    expect(holdingTap).toHaveBeenCalledWith(8)
  })

  it('lists each holding as one row: symbol and name, value right, gain or loss beneath', async () => {
    const priced = { ...detail, holdings: [{ allocation: 20.6, averageBuyPrice: 104.54, currency: 'EUR', currentPrice: 99.16, currentValue: 2578.16, gain: -139.75, gainPercent: -5.14, id: 11, isInvalid: false, name: 'Apple Inc.', quantity: 26, symbol: 'AAPL', type: 'Stock' }] }
    const open = jest.fn()
    const view = await provider(<PortfolioDetailScreen state={{ status: 'loaded', data: priced }} performance={performanceProps} onBack={jest.fn()} onOpenActivity={jest.fn()} onOpenHolding={open} onRefresh={jest.fn()} onLogout={jest.fn()} />)
    const row = view.getByTestId('holding-row')
    expect(within(row).getByText('AAPL')).toBeOnTheScreen()
    expect(within(row).getByText('Apple Inc.')).toBeOnTheScreen()
    expect(within(row).getByText('-€139.75  -5.1%')).toBeOnTheScreen()
    // Price, average cost and quantity belong to the holding screen the row opens.
    expect(within(row).queryByText(/99\.16|104\.54|Quantity/)).not.toBeOnTheScreen()
    await fireEvent.press(row)
    expect(open).toHaveBeenCalledWith(11)
  })

  it('keeps adding on the title action and the secondary actions behind the title row menu', async () => {
    const add = jest.fn()
    const settings = jest.fn()
    const importTransactions = jest.fn()
    const view = await provider(<PortfolioDetailScreen state={{ status: 'loaded', data: detail }} performance={performanceProps} onBack={jest.fn()} onOpenActivity={jest.fn()} onOpenAddTransaction={add} onOpenImport={importTransactions} onOpenSettings={settings} onRefresh={jest.fn()} onLogout={jest.fn()} />)
    const group = view.getByTestId('portfolio-secondary-actions')
    expect(within(group).getByRole('button', { name: 'View activity' })).toBeOnTheScreen()
    expect(within(group).queryByRole('button', { name: 'Import transactions' })).not.toBeOnTheScreen()
    // Settings and import are in the ⋮ menu, not on the title row or in the list.
    expect(view.queryByRole('button', { name: 'Portfolio settings' })).not.toBeOnTheScreen()
    await fireEvent.press(view.getByRole('button', { name: 'More for this portfolio' }))
    await fireEvent.press(view.getByRole('menuitem', { name: 'Import transactions' }))
    expect(importTransactions).toHaveBeenCalledTimes(1)
    await fireEvent.press(view.getByRole('button', { name: 'More for this portfolio' }))
    await fireEvent.press(view.getByRole('menuitem', { name: 'Portfolio settings' }))
    expect(settings).toHaveBeenCalledTimes(1)
    await fireEvent.press(view.getByTestId('portfolio-detail-add'))
    expect(add).toHaveBeenCalledTimes(1)
  })

  it('never shows the dividend-income section until a real state is supplied', async () => {
    const view = await provider(<PortfolioDetailScreen state={{ status: 'loaded', data: detail }} performance={performanceProps} onBack={jest.fn()} onOpenActivity={jest.fn()} onRefresh={jest.fn()} onLogout={jest.fn()} />)
    expect(view.queryByText('Dividends')).not.toBeOnTheScreen()
  })

  it('shows per-portfolio dividend income once loaded, and no section when there is none (as web)', async () => {
    const loaded = await provider(<PortfolioDetailScreen state={{ status: 'loaded', data: detail }} performance={performanceProps} dividendIncome={{ status: 'loaded', data: { currency: 'EUR', dividends: [{ symbol: 'AAPL', value: 4 }], totalDividends: 4 } }} onBack={jest.fn()} onOpenActivity={jest.fn()} onRefresh={jest.fn()} onLogout={jest.fn()} />)
    expect(loaded.getByText('Dividends')).toBeOnTheScreen()
    expect(loaded.getByLabelText(/dividends, €4\.00/i)).toBeOnTheScreen()
    expect(loaded.getByLabelText('AAPL, €4.00')).toBeOnTheScreen()

    const empty = await provider(<PortfolioDetailScreen state={{ status: 'loaded', data: detail }} performance={performanceProps} dividendIncome={{ status: 'loaded', data: { currency: 'EUR', dividends: [], totalDividends: 0 } }} onBack={jest.fn()} onOpenActivity={jest.fn()} onRefresh={jest.fn()} onLogout={jest.fn()} />)
    expect(empty.queryByText('Dividends')).not.toBeOnTheScreen()
  })

  it('says which dividends were left out of the total, even when none could be counted', async () => {
    const completeness = { currencyCode: 'EUR', isComplete: false, unconvertedTransactions: 1, unconvertedCurrencies: ['GBP'] }
    const partial = await provider(<PortfolioDetailScreen state={{ status: 'loaded', data: detail }} performance={performanceProps} dividendIncome={{ status: 'loaded', data: { currency: 'EUR', dividends: [{ symbol: 'AAPL', value: 4 }], totalDividends: 4, completeness } }} onBack={jest.fn()} onOpenActivity={jest.fn()} onRefresh={jest.fn()} onLogout={jest.fn()} />)
    expect(partial.getByTestId('dividend-income-unconverted')).toHaveTextContent(/1 transaction in GBP is left out/)
    partial.unmount()

    const allLeftOut = await provider(<PortfolioDetailScreen state={{ status: 'loaded', data: detail }} performance={performanceProps} dividendIncome={{ status: 'loaded', data: { currency: 'EUR', dividends: [], totalDividends: 0, completeness } }} onBack={jest.fn()} onOpenActivity={jest.fn()} onRefresh={jest.fn()} onLogout={jest.fn()} />)
    expect(allLeftOut.getByText('Dividends')).toBeOnTheScreen()
    expect(allLeftOut.getByTestId('dividend-income-unconverted')).toBeOnTheScreen()
  })

  it('never lets a loading or failed dividend read hold up the rest of the page', async () => {
    const loading = await provider(<PortfolioDetailScreen state={{ status: 'loaded', data: detail }} performance={performanceProps} dividendIncome={{ status: 'loading' }} onBack={jest.fn()} onOpenActivity={jest.fn()} onRefresh={jest.fn()} onLogout={jest.fn()} />)
    expect(loading.getAllByText('Holdings').length).toBeGreaterThan(0)

    const error = await provider(<PortfolioDetailScreen state={{ status: 'loaded', data: detail }} performance={performanceProps} dividendIncome={{ status: 'error' }} onBack={jest.fn()} onOpenActivity={jest.fn()} onRefresh={jest.fn()} onLogout={jest.fn()} />)
    expect(error.queryByText('Dividends')).not.toBeOnTheScreen()
    expect(error.getAllByText('Holdings').length).toBeGreaterThan(0)
  })

  const allocation = { byAssetClass: [], unclassifiedHoldings: [], byAsset: [{ percentage: 60, type: 'AAPL', value: 60 }, { percentage: 40, type: 'VWCE', value: 40 }], bySector: [{ percentage: 60, type: 'Technology', value: 60 }, { percentage: 40, type: 'Other', value: 40 }], byType: [{ percentage: 60, type: 'Stock', value: 60 }, { percentage: 40, type: 'ETF', value: 40 }] }

  it('draws what is held as one bar, colours each holding by it, and names the parts by sector', async () => {
    const held = (id: number, symbol: string, currentValue: number | null) => ({ ...detail.holdings[0]!, id, isInvalid: false, name: `${symbol} plc`, symbol, currentValue, gain: 1, gainPercent: 2 })
    const view = await provider(<PortfolioPositionsSection allocation={{ status: 'loaded', data: allocation }} holdings={{ status: 'loaded', data: [held(3, 'NEW', null), held(2, 'VWCE', 40), held(1, 'AAPL', 60)] }} locale="en" onOpen={jest.fn()} />)
    expect(view.getByTestId('portfolio-allocation').props.accessibilityLabel).toBe('AAPL, 60.0%; VWCE, 40.0%')
    // Largest first, in step with the bar.
    expect(view.getAllByText(/ plc$/).map((name) => name.props.children)).toEqual(['AAPL plc', 'VWCE plc', 'NEW plc'])
    // One with no price yet has no part in the bar, so no colour.
    expect(view.getAllByTestId('holding-color')).toHaveLength(2)
    await fireEvent.press(view.getByRole('tab', { name: 'By sector' }))
    expect(view.getByTestId('portfolio-allocation').props.accessibilityLabel).toBe('Technology, 60.0%; Other, 40.0%')
    expect(view.queryByTestId('holding-color')).not.toBeOnTheScreen()
  })

  const risk = { annualYield: null, assetAllocation: {}, currentValue: 100, maxDrawdown: null, readiness: { allocation: { status: 'ready' as const }, holdings: { status: 'ready' as const }, performance: { status: 'ready' as const }, riskMetrics: { status: 'ready' as const } }, riskLevel: null, sharpeRatio: null, totalReturn: 0, volatility: null }

  it('says why each withheld measure is missing, never a zero, and what a year of history adds', async () => {
    const view = await provider(<PortfolioReturnsSection figures={overview} locale="en" metrics={{ status: 'loaded', data: { metrics: risk } }} periodLabel="1 Month" />)
    expect(view.getByText('Return and risk')).toBeOnTheScreen()
    expect(view.getByText('Needs 3 months of price history')).toBeOnTheScreen()
    expect(view.getByText(/appear after a year of history/)).toBeOnTheScreen()
    expect(view.queryByText('Sharpe ratio')).not.toBeOnTheScreen()
    expect(view.queryByText(/0\.0%/)).not.toBeOnTheScreen()
  })

  it('shows the largest fall as a loss, beside the measures it has', async () => {
    const view = await provider(<PortfolioReturnsSection figures={overview} locale="en" metrics={{ status: 'loaded', data: { metrics: { ...risk, maxDrawdown: 4.2, riskLevel: 'Medium', sharpeRatio: 1.234 } } }} periodLabel="1 Month" />)
    expect(view.getByText('-4.2%')).toBeOnTheScreen()
    expect(view.getByText('1.23')).toBeOnTheScreen()
    expect(view.getByText('Medium')).toBeOnTheScreen()
  })

  it('lists dividends largest first and never invents a currency', async () => {
    const byAsset = [{ financialAssetKey: 1, symbol: 'AAPL', totalDividends: 4 }, { financialAssetKey: 2, symbol: 'MSFT', totalDividends: 9 }]
    const view = await provider(<DividendIncomeSection data={mapPortfolioDividendIncome({ byAsset, totalDividends: 13 }, 'EUR')} locale="en" />)
    expect(view.getByLabelText(/dividends, €13\.00/i)).toBeOnTheScreen()
    expect(view.getAllByLabelText(/^(AAPL|MSFT), /).map((row) => row.props.accessibilityLabel)).toEqual(['MSFT, €9.00', 'AAPL, €4.00'])
    const noCurrency = await provider(<DividendIncomeSection data={mapPortfolioDividendIncome({ byAsset, totalDividends: 13 }, 'eur')} locale="en" />)
    expect(noCurrency.getAllByText(/currency unavailable/).length).toBeGreaterThan(0)
  })

  it('shows a member with no portfolios empty figures, not the first-portfolio prompt', async () => {
    const view = await provider(<PortfoliosScreen state={{ status: 'loaded', data: { ...overview, householdHasPortfolios: true, portfolioCount: 0, portfolios: [], totalValue: 0 } }} onRefresh={jest.fn()} onLogout={jest.fn()} onSelectPortfolio={jest.fn()} />)
    expect(view.queryByText('No portfolios available')).not.toBeOnTheScreen()
    await fireEvent.press(view.getByTestId('portfolio-more'))
    expect(view.getByRole('menuitem', { name: /Timeframe/ })).toBeOnTheScreen()
  })

  it('keeps empty states informational and suppresses all chrome during access transition', async () => {
    const empty = await provider(<PortfoliosScreen state={{ status: 'loaded', data: { ...overview, portfolioCount: 0, portfolios: [] } }} onCreatePortfolio={jest.fn()} onRefresh={jest.fn()} onLogout={jest.fn()} onSelectPortfolio={jest.fn()} />)
    expect(empty.getByText('No portfolios available')).toBeOnTheScreen()
    expect(empty.getByText('€24,680.50')).toBeOnTheScreen()
    expect(empty.getByText('Example allocation')).toBeOnTheScreen()
    expect(empty.getByText('AAPL')).toBeOnTheScreen()
    expect(empty.getByRole('button', { name: 'Create portfolio' })).toBeOnTheScreen()
    expect(empty.queryByText(/add|import|settings|delete/i)).not.toBeOnTheScreen()
    // The inner preview block is a background-step, not a second border
    // nested inside the outer empty-state card (No-Nesting rule). See
    // DESIGN_HISTORY.md's Known Cross-Platform Gaps.
    const previewBlock = empty.getByText('Total value preview').parent
    expect(StyleSheet.flatten(previewBlock?.props.style).borderWidth).toBeFalsy()
    const transition = await provider(<PortfolioDetailScreen state={{ status: 'access-transition' }} performance={performanceProps} onBack={jest.fn()} onOpenActivity={jest.fn()} onRefresh={jest.fn()} onLogout={jest.fn()} />)
    expect(transition.toJSON()).toBeNull()
  })

  it('offers someone who can only read nothing that changes a portfolio', async () => {
    const overviewView = await provider(<PortfoliosScreen state={{ status: 'loaded', data: overview }} onRefresh={jest.fn()} onLogout={jest.fn()} onSelectPortfolio={jest.fn()} />)
    expect(overviewView.queryByTestId('portfolio-add')).toBeNull()
    await fireEvent.press(overviewView.getByTestId('portfolio-more'))
    expect(overviewView.queryByRole('menuitem', { name: 'Create portfolio' })).toBeNull()
    await overviewView.unmount()
    const detailView = await provider(<PortfolioDetailScreen state={{ status: 'loaded', data: { ...detail, holdings: [] } }} performance={performanceProps} onBack={jest.fn()} onOpenActivity={jest.fn()} onRefresh={jest.fn()} onLogout={jest.fn()} />)
    expect(detailView.queryByRole('button', { name: 'Add transaction' })).toBeNull()
    expect(detailView.queryByTestId('portfolio-detail-more')).toBeNull()
    await detailView.unmount()
    const none = await provider(<PortfoliosScreen state={{ status: 'loaded', data: { ...overview, portfolioCount: 0, portfolios: [] } }} onRefresh={jest.fn()} onLogout={jest.fn()} onSelectPortfolio={jest.fn()} />)
    expect(none.queryByRole('button', { name: 'Create portfolio' })).toBeNull()
  })

  it('keeps the sales and closed positions of a portfolio sold in full', async () => {
    const data = { byYear: [{ year: 2025 }], closedPositions: [{ costBasis: 100, financialAssetKey: 8, financialAssetLogoUrl: null, financialAssetName: 'Tesla', lastSaleDate: '2025-11-03T00:00:00.000Z', proceeds: 70, quantity: 1, realizedGain: -30, sales: 1, symbol: 'TSLA' }], currencyCode: 'EUR', disposals: [], totals: { costBasis: 100, proceeds: 70, realizedGain: -30, sales: 1 } }
    const gains = { lifetime: { status: 'loaded' as const, data }, selected: { status: 'loaded' as const, data }, years: [2025], year: null, outdated: false, onSelectYear: jest.fn(), onRetry: jest.fn() }
    const view = await provider(<PortfolioDetailScreen gains={gains} state={{ status: 'loaded', data: { ...detail, holdings: [] } }} performance={performanceProps} onBack={jest.fn()} onOpenActivity={jest.fn()} onRefresh={jest.fn()} onLogout={jest.fn()} />)
    expect(view.getByTestId('portfolio-realized')).toBeOnTheScreen()
    expect(view.getByTestId('portfolio-closed-position')).toBeOnTheScreen()
  })
  it('offers the sales as a file on the overview and on one portfolio', async () => {
    const sale = { costBasis: 100, currencyCode: 'EUR', date: '2025-11-03T00:00:00.000Z', financialAssetName: 'Tesla', holdingPeriodStart: null, portfolioName: 'Broker', proceeds: 70, quantity: 1, realizedGain: -30, symbol: 'TSLA', transactionKey: 1 }
    const report = { status: 'loaded' as const, data: { byYear: [{ year: 2025 }], closedPositions: [], currencyCode: 'EUR', disposals: [sale], totals: { costBasis: 100, proceeds: 70, realizedGain: -30, sales: 1 } } }
    const gains = { lifetime: report, selected: report, years: [2025], year: null, outdated: false, onSelectYear: jest.fn(), onRetry: jest.fn() }
    const loading = { status: 'loading' as const }
    const sections = { metrics: loading, performance: loading, allocation: loading, dividends: loading, holdings: loading, calendar: loading, dividendsAvailable: false, onRetryCalendar: jest.fn(), gains }
    const all = await provider(<PortfoliosScreen sections={sections} state={{ status: 'loaded', data: overview }} onRefresh={jest.fn()} onLogout={jest.fn()} onSelectPortfolio={jest.fn()} />)
    expect(within(all.getByTestId('portfolio-realized')).getByRole('button', { name: 'Export CSV' })).toBeOnTheScreen()
    await all.unmount()
    const one = await provider(<PortfolioDetailScreen gains={gains} state={{ status: 'loaded', data: detail }} performance={performanceProps} onBack={jest.fn()} onOpenActivity={jest.fn()} onRefresh={jest.fn()} onLogout={jest.fn()} />)
    expect(within(one.getByTestId('portfolio-realized')).getByRole('button', { name: 'Export CSV' })).toBeOnTheScreen()
  })
})
