import { inTimeZone } from '@/test/time-zone'
import {
  aggregateDashboardResponseSchema,
  aggregatePortfolioDashboardEndpoint,
  createAggregatePortfolioDashboardEndpoint,
  individualDashboardResponseSchema,
  createCreatePortfolioTransactionEndpoint,
  createDeletePortfolioTransactionEndpoint,
  createEditPortfolioTransactionEndpoint,
  createHoldingTotalsEndpoint,
  createPortfolioDashboardEndpoint,
  createPortfolioDividendIncomeEndpoint,
  createPortfolioEndpoint,
  createPortfolioHoldingsEndpoint,
  createPortfolioActivityEndpoint,
  createPortfolioSettingsEndpoint,
  createPortfolioTransactionResponseSchema,
  createPortfolioWriteEndpoint,
  freezePortfolioTransactionCreate,
  freezePortfolioTransactionEdit,
  isManuallyCreatableTransactionType,
  parsePortfolioId,
  parsePortfolioActivityFilters,
  portfolioActivityResponseSchema,
  portfolioAllocationResponseSchema,
  portfolioDividendIncomeResponseSchema,
  portfolioMetricsResponseSchema,
  portfolioHoldingsResponseSchema,
  portfolioCreateWriteSchema,
  portfolioCurrenciesEndpoint,
  portfolioCurrenciesResponseSchema,
  portfolioSettingsWriteSchema,
  portfolioResponseSchema,
  portfoliosResponseSchema,
  portfolioSettingsResponseSchema,
  portfolioTargetAllocationsEqual,
  portfolioTransactionTypesEndpoint,
  portfolioTransactionTypesResponseSchema,
  PORTFOLIO_ALLOCATION_PRESETS,
  createPortfolioPerformanceEndpoint,
  portfolioPerformanceResponseSchema,
  aggregatePortfolioHoldingsEndpoint,
  createAggregateDividendIncomeEndpoint,
  createAggregatePortfolioHoldingsEndpoint,
  createPortfolioAllocationAggregateEndpoint,
  createPortfolioMetricsEndpoint,
  portfolioFromDate,
  portfolioAllocationEndpoint,
  portfolioDividendIncomeEndpoint,
  portfolioMetricsEndpoint,
  createPortfolioCalendarEndpoint,
  createRealizedGainsEndpoint,
  portfolioCalendarResponseSchema,
  realizedGainsResponseSchema,
} from './portfolios-contract'

const invalidHolding = {
  allocation: null,
  averageBuyPrice: 0,
  currency: 'EUR',
  currentPrice: null,
  currentValue: null,
  financialAssetKey: 8,
  financialAssetName: 'Example asset',
  financialAssetSymbol: 'EXM',
  financialAssetType: 'Stock',
  invalidReason: 'NEGATIVE_UNITS',
  isInvalid: true,
  quantity: -2,
  relatedTransactionKeys: [4],
  unrealizedGains: null,
  unrealizedGainsPercentage: null,
}

const timezone = `timezone=${encodeURIComponent(Intl.DateTimeFormat().resolvedOptions().timeZone)}`

describe('portfolio endpoint contracts', () => {
  it('uses the five exact read paths and fixed YTD query', () => {
    expect(createPortfolioEndpoint(7).path).toBe('/v1/portfolio/7')
    expect(createPortfolioDashboardEndpoint(7, '1M').path).toContain('period=1M&')
    expect(createPortfolioDashboardEndpoint(7).path).toBe(`/v1/portfolio/7/dashboard?period=YTD&include=feeConversion,periodReturns,completeness&${timezone}`)
    expect(createPortfolioHoldingsEndpoint(7).path).toBe(`/v1/portfolio/7/holdings?${timezone}`)
    expect(createPortfolioDividendIncomeEndpoint(7).path).toBe('/v1/portfolio/7/dividend-income')
    expect(() => createPortfolioDividendIncomeEndpoint(0)).toThrow()
    expect(createHoldingTotalsEndpoint(7, 8).path).toBe('/v1/portfolio/holding/8/totals?portfolioId=7')
    expect(() => createHoldingTotalsEndpoint(7, 0)).toThrow()
    expect(() => createHoldingTotalsEndpoint(0, 8)).toThrow()
    expect(parsePortfolioId('7')).toBe(7)
    expect(parsePortfolioId('0')).toBeNull()
    expect(parsePortfolioId(['7'])).toBeNull()
  })

  it('keeps create and settings writes strict and non-destructive', () => {
    expect(portfolioCurrenciesEndpoint).toMatchObject({ method: 'GET', path: '/v1/account/currencies' })
    expect(createPortfolioWriteEndpoint).toMatchObject({ method: 'POST', path: '/v1/portfolio', successStatuses: [201] })
    expect(createPortfolioSettingsEndpoint(7)).toMatchObject({ method: 'PUT', path: '/v1/portfolio/7', successStatuses: [200] })
    expect(portfolioCreateWriteSchema.parse({ name: '  Long term  ', currencyId: 151 })).toEqual({ name: 'Long term', currencyId: 151 })
    expect(portfolioCreateWriteSchema.safeParse({ name: ' ', currencyId: 151 }).success).toBe(false)
    expect(portfolioCreateWriteSchema.safeParse({ name: 'x'.repeat(256), currencyId: 151 }).success).toBe(false)
    expect(portfolioCreateWriteSchema.safeParse({ name: 'Fund', currencyId: 0 }).success).toBe(false)
    expect(portfolioCurrenciesResponseSchema.safeParse({ currencies: [{ currencyKey: 151, code: 'EUR', description: 'Euro' }] }).success).toBe(true)
    expect(portfolioCurrenciesResponseSchema.parse({ currencies: [{ currencyKey: 151, code: 'EUR', description: 'Euro', broker: true }] })).toEqual({ currencies: [{ currencyKey: 151, code: 'EUR', description: 'Euro' }] })
    expect(portfolioSettingsWriteSchema.parse({ name: '  Renamed ', description: null })).toEqual({ name: 'Renamed', description: null })
    expect(portfolioSettingsWriteSchema.parse({ benchmarkSymbol: '  SPY  ' })).toEqual({ benchmarkSymbol: 'SPY' })
    expect(portfolioSettingsWriteSchema.parse({ excluded: true })).toEqual({ excluded: true })
    expect(portfolioSettingsResponseSchema.parse({ portfolio: { portfolioKey: 7, name: 'Renamed', description: null, currencyKey: { code: 'EUR' }, benchmarkSymbol: 'SPY', excluded: false, targetAllocation: { STOCK: 80 } } })).toEqual({ portfolio: { portfolioKey: 7, name: 'Renamed', description: null, currencyKey: { code: 'EUR' }, benchmarkSymbol: 'SPY', excluded: false, targetAllocation: { STOCK: 80 } } })
    for (const body of [{}, { currencyId: 151 }, { targetAllocation: {} }, { benchmarkSymbol: 'x'.repeat(21) }]) expect(portfolioSettingsWriteSchema.safeParse(body).success).toBe(false)
  })

  it('reads a portfolio\'s account link as the viewer may see it, and a malformed one as none', () => {
    const base = { portfolioKey: 7, name: 'Future', currencyKey: { code: 'EUR' } }
    expect(portfolioResponseSchema.parse({ portfolio: { ...base, accountLink: { accountKey: 3, accountName: 'Broker', mode: 'cash_only' } } }).portfolio.accountLink).toEqual({ accountKey: 3, accountName: 'Broker', mode: 'cash_only' })
    expect(portfolioResponseSchema.parse({ portfolio: { ...base, accountLink: { accountKey: 3, mode: 'includes_holdings' } } }).portfolio.accountLink).toEqual({ accountKey: 3, accountName: null, mode: 'includes_holdings' })
    expect(portfolioResponseSchema.parse({ portfolio: { ...base, accountLink: null } }).portfolio.accountLink).toBeNull()
    expect(portfolioResponseSchema.parse({ portfolio: base }).portfolio.accountLink).toBeUndefined()
    expect(portfolioResponseSchema.parse({ portfolio: { ...base, accountLink: { accountKey: 3, mode: 'everything' } } }).portfolio.accountLink).toBeNull()
    const summary = { ...base, appuserCurrencyCode: 'EUR', balance: 10 }
    expect(portfoliosResponseSchema.parse({ portfolios: [{ ...summary, accountLink: { accountKey: 3, accountName: null, mode: 'cash_only' } }] }).portfolios[0].accountLink).toEqual({ accountKey: 3, accountName: null, mode: 'cash_only' })
  })

  it('writes a link or an unlink, and nothing looser', () => {
    expect(portfolioSettingsWriteSchema.parse({ accountLink: { accountId: 3, mode: 'cash_only' } })).toEqual({ accountLink: { accountId: 3, mode: 'cash_only' } })
    expect(portfolioSettingsWriteSchema.parse({ accountLink: null })).toEqual({ accountLink: null })
    for (const accountLink of [{ accountId: 3 }, { accountId: 0, mode: 'cash_only' }, { accountId: 3, mode: 'all' }, { accountId: 3, mode: 'cash_only', accountName: 'Broker' }]) {
      expect(portfolioSettingsWriteSchema.safeParse({ accountLink }).success).toBe(false)
    }
  })

  it('validates target allocation writes against the fixed asset-class set', () => {
    expect(portfolioSettingsWriteSchema.parse({ targetAllocation: { 'Equities': 60, 'Fixed Income': 40 } })).toEqual({ targetAllocation: { 'Equities': 60, 'Fixed Income': 40 } })
    expect(portfolioSettingsWriteSchema.parse({ targetAllocation: null })).toEqual({ targetAllocation: null })
    expect(portfolioSettingsWriteSchema.safeParse({ targetAllocation: { 'Real Estate': 100 } }).success).toBe(false)
    expect(portfolioSettingsWriteSchema.safeParse({ targetAllocation: { 'Equities': -1 } }).success).toBe(false)
    expect(PORTFOLIO_ALLOCATION_PRESETS.balanced).toEqual({ 'Equities': 60, 'Fixed Income': 30, 'Cash & Equivalents': 10 })
    for (const preset of Object.values(PORTFOLIO_ALLOCATION_PRESETS)) expect(portfolioSettingsWriteSchema.safeParse({ targetAllocation: preset }).success).toBe(true)
  })

  it('builds the individual performance path with the given period, defaulting to YTD', () => {
    expect(createPortfolioPerformanceEndpoint(7, '1M')).toMatchObject({ method: 'GET', path: '/v1/portfolio/7/performance?period=1M' })
    expect(createPortfolioPerformanceEndpoint(7)).toMatchObject({ method: 'GET', path: '/v1/portfolio/7/performance?period=YTD' })
    expect(() => createPortfolioPerformanceEndpoint(0, 'YTD')).toThrow()
  })

  it('sends the member filter on the household chart only: one portfolio has one owner', () => {
    expect(createPortfolioPerformanceEndpoint(null, '1M').path).toBe('/v1/portfolio/performance?period=1M')
    expect(createPortfolioPerformanceEndpoint(null, '1M', '12').path).toBe('/v1/portfolio/performance?period=1M&memberKeys=12')
    expect(createPortfolioPerformanceEndpoint(null, 'YTD', 'shared').path).toBe('/v1/portfolio/performance?period=YTD&memberKeys=shared')
    expect(createPortfolioPerformanceEndpoint(7, 'YTD', '12').path).toBe('/v1/portfolio/7/performance?period=YTD')
  })

  it('sends the member filter on every household read of the tab, and nothing without one', () => {
    expect(createAggregatePortfolioDashboardEndpoint('1M', '12').path).toBe(`/v1/portfolio/dashboard?period=1M&include=feeConversion,periodReturns,completeness&memberKeys=12&${timezone}`)
    expect(createAggregatePortfolioDashboardEndpoint('1M').path).toBe(`/v1/portfolio/dashboard?period=1M&include=feeConversion,periodReturns,completeness&${timezone}`)
    expect(createPortfolioAllocationAggregateEndpoint('shared').path).toBe('/v1/portfolio/allocation?memberKeys=shared')
    expect(createAggregatePortfolioHoldingsEndpoint('12').path).toBe(`/v1/portfolio/holdings?memberKeys=12&${timezone}`)
    expect(createAggregateDividendIncomeEndpoint('12').path).toBe('/v1/portfolio/dividend-income?memberKeys=12')
    expect(createPortfolioMetricsEndpoint('12', '2026-01-01').path).toBe('/v1/portfolio/metrics?fromDate=2026-01-01&memberKeys=12')
    expect(createPortfolioMetricsEndpoint('12').path).toBe('/v1/portfolio/metrics?memberKeys=12')
    expect([portfolioAllocationEndpoint, aggregatePortfolioHoldingsEndpoint, portfolioDividendIncomeEndpoint, portfolioMetricsEndpoint].map((endpoint) => endpoint.path))
      .toEqual(['/v1/portfolio/allocation', `/v1/portfolio/holdings?${timezone}`, '/v1/portfolio/dividend-income', '/v1/portfolio/metrics'])
  })

  it('asks for the sales of one portfolio or of the member filter\'s, by year on the device\'s calendar', () => {
    expect(createRealizedGainsEndpoint(null, null).path).toBe(`/v1/portfolio/realized-gains?${timezone}`)
    expect(createRealizedGainsEndpoint(null, 2025, '12').path).toBe(`/v1/portfolio/realized-gains?year=2025&memberKeys=12&${timezone}`)
    expect(createRealizedGainsEndpoint(7, 2025, '12').path).toBe(`/v1/portfolio/realized-gains?portfolioId=7&year=2025&${timezone}`)
    expect(() => createRealizedGainsEndpoint(0, null)).toThrow()
    expect(createPortfolioCalendarEndpoint().path).toBe('/v1/portfolio/calendar')
    expect(createPortfolioCalendarEndpoint('shared').path).toBe('/v1/portfolio/calendar?memberKeys=shared')
  })

  it('reads a sale whose gain is unknown as unknown, and refuses one without its proceeds', () => {
    const totals = { costBasis: 0, proceeds: 0, realizedGain: 0, sales: 0 }
    const sale = { costBasis: null, currencyCode: 'USD', date: '2025-03-01T00:00:00.000Z', financialAssetKey: 8, financialAssetName: 'Apple', holdingPeriodStart: null, portfolioKey: 3, portfolioName: 'Broker', proceeds: 120, quantity: 1, realizedGain: null, symbol: 'AAPL', transactionKey: 4 }
    const report = { byAsset: [], byYear: [{ ...totals, year: 2025 }], closedPositions: [], completeness: { currencyCode: 'EUR', isComplete: false, unconvertedTransactions: 1, unconvertedCurrencies: ['USD'] }, currencyCode: 'EUR', disposals: [sale], totals, year: null }
    expect(realizedGainsResponseSchema.parse(report).disposals[0]).toMatchObject({ costBasis: null, realizedGain: null, proceeds: 120, currencyCode: 'USD' })
    expect(realizedGainsResponseSchema.safeParse({ ...report, disposals: [{ ...sale, proceeds: null }] }).success).toBe(false)
    expect(realizedGainsResponseSchema.safeParse({ ...report, disposals: [{ ...sale, date: 'soon' }] }).success).toBe(false)
  })

  it('reads only the day and symbol of a scheduled dividend', () => {
    expect(portfolioCalendarResponseSchema.parse({ dividends: [{ amount: '0.26', currency: 'USD', date: '2027-02-10', symbol: 'AAPL' }], earnings: [] })).toEqual({ dividends: [{ date: '2027-02-10', symbol: 'AAPL' }] })
  })

  it('reads how far the dividends could be checked, and never takes an unknown answer for a full one', () => {
    const read = (dividendsStatus: string) => portfolioCalendarResponseSchema.parse({ dividends: [], dividendsStatus }).dividendsStatus
    expect(['complete', 'partial', 'failed'].map(read)).toEqual(['complete', 'partial', 'failed'])
    expect(read('later')).toBe('partial')
  })

  it('starts a period on the reader\'s own calendar day, and never past the end of a month', () => {
    const now = new Date(2027, 2, 31, 23, 30)
    expect(portfolioFromDate('1M', now)).toBe('2027-02-28')
    expect(portfolioFromDate('6M', now)).toBe('2026-09-30')
    expect(portfolioFromDate('1Y', now)).toBe('2026-03-31')
    expect(portfolioFromDate('YTD', now)).toBe('2027-01-01')
    expect(portfolioFromDate('ALL', now)).toBeUndefined()
  })

  it('parses a full performance response and strips fields the API adds', () => {
    const response = {
      dataPoints: [{ date: '2026-07-01', value: 1000 }],
      normalizedDataPoints: [{ date: '2026-07-01', value: 0 }],
      benchmarkDataPoints: [{ date: '2026-07-01', value: 500 }],
      normalizedBenchmarkDataPoints: [{ date: '2026-07-01', value: 0 }],
      benchmarkSymbol: 'SPY',
      benchmarkStatus: 'ready',
      portfolioHistoryStatus: 'ready',
      minDataPointsForComparison: 2,
      period: 'YTD',
      readiness: { performance: { status: 'ready' }, benchmark: { status: 'ready' } },
    }
    expect(portfolioPerformanceResponseSchema.parse(response)).toEqual(response)
    expect(portfolioPerformanceResponseSchema.safeParse({ dataPoints: [], minDataPointsForComparison: 2, period: 'YTD' }).success).toBe(true)
    expect(portfolioPerformanceResponseSchema.parse({ ...response, extra: true })).toEqual(response)
    const unknownStatuses = portfolioPerformanceResponseSchema.parse({ ...response, benchmarkStatus: 'rebasing', portfolioHistoryStatus: 'backfilling' })
    expect(unknownStatuses).toMatchObject({ benchmarkStatus: 'unknown', portfolioHistoryStatus: null })
    expect(portfolioPerformanceResponseSchema.safeParse({ ...response, dataPoints: [{ date: '2026/07/01', value: 1000 }] }).success).toBe(false)
  })

  it('reads the money put in or taken out on a value day, and still parses days and APIs without it', () => {
    const base = { minDataPointsForComparison: 2, period: 'YTD' }
    const dataPoints = [
      { date: '2026-07-01', value: 1000 },
      { date: '2026-07-02', value: 1500, netContribution: 500 },
      { date: '2026-07-03', value: 1200, netContribution: -300 },
      { date: '2026-07-04', value: 1200, netContribution: null },
    ]
    // The time-weighted series may skip a day it could not measure.
    const normalizedDataPoints = [{ date: '2026-07-01', value: 0 }, { date: '2026-07-02', value: 0 }, { date: '2026-07-04', value: 0.5 }]
    const parsed = portfolioPerformanceResponseSchema.parse({ ...base, dataPoints, normalizedDataPoints })
    expect(parsed.dataPoints.map((point) => point.netContribution)).toEqual([undefined, 500, -300, null])
    expect(parsed.normalizedDataPoints).toEqual(normalizedDataPoints)
    expect(portfolioPerformanceResponseSchema.parse({ ...base, dataPoints: [{ date: '2026-07-01', value: 1000, netContribution: 5, extra: 1 }] }).dataPoints[0]).toEqual({ date: '2026-07-01', value: 1000, netContribution: 5 })
    expect(portfolioPerformanceResponseSchema.safeParse({ ...base, dataPoints: [{ date: '2026-07-01', value: 1000, netContribution: '500' }] }).success).toBe(false)
  })

  it('compares target allocations by asset-class membership and percentage, not key order', () => {
    expect(portfolioTargetAllocationsEqual(null, null)).toBe(true)
    expect(portfolioTargetAllocationsEqual(null, { 'Equities': 100 })).toBe(false)
    expect(portfolioTargetAllocationsEqual({ 'Equities': 60, 'Fixed Income': 40 }, { 'Fixed Income': 40, 'Equities': 60 })).toBe(true)
    expect(portfolioTargetAllocationsEqual({ 'Equities': 60 }, { 'Equities': 60, 'Fixed Income': 40 })).toBe(false)
    expect(portfolioTargetAllocationsEqual({ 'Equities': 60 }, { 'Equities': 61 })).toBe(false)
  })

  it('accepts invalid holdings only with explicit null valuations', () => {
    expect(portfolioHoldingsResponseSchema.parse({ holdings: [invalidHolding] }).holdings[0]?.isInvalid).toBe(true)
    expect(portfolioHoldingsResponseSchema.safeParse({ holdings: [{ ...invalidHolding, currentValue: 0 }] }).success).toBe(false)
    expect(portfolioHoldingsResponseSchema.safeParse({ holdings: [{ ...invalidHolding, unrealizedGains: 0 }] }).success).toBe(false)
  })

  it('reads a holding\'s realized gain, and a server that sends none as no figure', () => {
    const valid = { allocation: 100, averageBuyPrice: 90, currency: 'EUR', currentPrice: 110, currentValue: 1100, financialAssetKey: 9, financialAssetName: 'Example fund', financialAssetSymbol: 'EXF', financialAssetType: 'Fund', quantity: 10, unrealizedGains: 200, unrealizedGainsPercentage: 22.2 }
    expect(portfolioHoldingsResponseSchema.parse({ holdings: [{ ...valid, realizedGains: -12.5 }] }).holdings[0]?.realizedGains).toBe(-12.5)
    expect(portfolioHoldingsResponseSchema.parse({ holdings: [{ ...valid, realizedGains: 0 }] }).holdings[0]?.realizedGains).toBe(0)
    expect(portfolioHoldingsResponseSchema.parse({ holdings: [valid] }).holdings[0]?.realizedGains).toBeUndefined()
    expect(portfolioHoldingsResponseSchema.parse({ holdings: [{ ...invalidHolding, realizedGains: null }] }).holdings[0]?.realizedGains).toBeNull()
    expect(portfolioHoldingsResponseSchema.safeParse({ holdings: [{ ...invalidHolding, realizedGains: 5 }] }).success).toBe(false)
  })

  it('keeps parsing holdings when the API adds fields or an invalid reason this build does not know', () => {
    const parsed = portfolioHoldingsResponseSchema.parse({ holdings: [{ ...invalidHolding, invalidReason: 'MISSING_PRICE', sector: 'Tech' }] }).holdings[0]
    expect(parsed).toMatchObject({ isInvalid: true, invalidReason: 'MISSING_PRICE' })
    expect(parsed).not.toHaveProperty('sector')
  })

  it('reads a savings certificate that names its trades, as servers up to v1.37.0 send it', () => {
    const certificate = { allocation: 100, averageBuyPrice: 1, currency: 'EUR', currentPrice: null, currentValue: 1050, financialAssetKey: 9, financialAssetName: 'Certificado', financialAssetSymbol: 'CA-SERIE-F', financialAssetType: 'Savings Certificate', quantity: 1000, relatedTransactionKeys: [4], unrealizedGains: 50, unrealizedGainsPercentage: 5 }
    const [parsed] = portfolioHoldingsResponseSchema.parse({ holdings: [certificate] }).holdings
    expect(parsed).toMatchObject({ currentValue: 1050 })
    expect(parsed).not.toHaveProperty('relatedTransactionKeys')
  })

  it('reads an activity item type this build does not know as a transaction row', () => {
    const parsed = portfolioActivityResponseSchema.parse({ transactions: [{ itemType: 'CORPORATE_ACTION', transactionKey: 9, transactionDate: '2026-07-18T00:00:00.000Z', extra: 1 }] }).transactions[0]
    expect(parsed).toMatchObject({ itemType: 'TRANSACTION', transactionKey: 9 })
    expect(parsed).not.toHaveProperty('extra')
  })

  it('accepts a holding flagged for a fee that could not be converted', () => {
    const flagged = { ...invalidHolding, feeConversionIncomplete: true }
    expect(portfolioHoldingsResponseSchema.parse({ holdings: [flagged] }).holdings[0]?.feeConversionIncomplete).toBe(true)
    expect(portfolioHoldingsResponseSchema.parse({ holdings: [invalidHolding] }).holdings[0]?.feeConversionIncomplete).toBeUndefined()
  })

  it('strips fields the API adds and accepts every requested period label', () => {
    const summary = { assetCount: 1, currency: 'EUR', lastUpdated: '2026-07-19T10:00:00.000Z', periodLabel: 'YTD', periodReturn: 12.4, portfolioCount: 1, realizedGains: 0, totalGainLoss: 4, totalGainLossPercent: 2, totalValue: 204, unrealizedGains: 4 }
    expect(aggregateDashboardResponseSchema.safeParse({ portfolios: [], summary }).success).toBe(true)
    expect(aggregateDashboardResponseSchema.parse({ portfolios: [], summary: { ...summary, extra: true } }).summary).toEqual(summary)
    // The label echoes the requested period ('1M' … 'ALL'); only a missing one is rejected.
    expect(aggregateDashboardResponseSchema.safeParse({ portfolios: [], summary: { ...summary, periodLabel: 'ALL' } }).success).toBe(true)
    expect(aggregateDashboardResponseSchema.safeParse({ portfolios: [], summary: { ...summary, periodLabel: '' } }).success).toBe(false)
  })

  it('asks both dashboards for the opt-in fee and period-return fields, for whichever period is shown', () => {
    for (const path of [aggregatePortfolioDashboardEndpoint.path, createAggregatePortfolioDashboardEndpoint('1Y').path, createPortfolioDashboardEndpoint(7).path]) {
      const include = new URLSearchParams(path.split('?')[1]).get('include')?.split(',')
      expect(include).toEqual(expect.arrayContaining(['feeConversion', 'periodReturns']))
    }
    expect(new URLSearchParams(createAggregatePortfolioDashboardEndpoint('1Y').path.split('?')[1]).get('period')).toBe('1Y')
  })

  it('reads the period\'s time- and money-weighted returns, and still parses a summary without them', () => {
    const summary = { assetCount: 1, currency: 'EUR', lastUpdated: '2026-07-19T10:00:00.000Z', periodLabel: '1Y', periodReturn: 12.4, realizedGains: 0, totalGainLoss: 4, totalGainLossPercent: 2, totalValue: 204, unrealizedGains: 4 }
    const periodReturns = { timeWeighted: 10.25, moneyWeighted: null, moneyWeightedAnnualized: true, missingSnapshotDates: ['2026-03-02'] }
    const quickStats = { bestPerformer: null, biggestPosition: null, holdingsCount: 1, worstPerformer: null }
    expect(aggregateDashboardResponseSchema.parse({ portfolios: [], summary: { ...summary, portfolioCount: 1, periodReturns } }).summary.periodReturns).toEqual(periodReturns)
    expect(individualDashboardResponseSchema.parse({ quickStats, summary: { ...summary, periodReturns: { ...periodReturns, extra: 1 } } }).summary.periodReturns).toEqual(periodReturns)
    // Older APIs send no block at all.
    expect(aggregateDashboardResponseSchema.parse({ portfolios: [], summary: { ...summary, portfolioCount: 1 } }).summary.periodReturns).toBeUndefined()
    expect(individualDashboardResponseSchema.parse({ quickStats, summary }).summary.periodReturns).toBeUndefined()
    // A malformed block drops the figures, never the whole dashboard.
    const malformed = individualDashboardResponseSchema.safeParse({ quickStats, summary: { ...summary, periodReturns: { timeWeighted: 'high' } } })
    expect(malformed.success).toBe(true)
    expect(malformed.data?.summary.periodReturns).toBeUndefined()
  })

  it('normalizes normal transaction numbers and decimal strings without inventing missing values', () => {
    const base = { financialAssetKey: { financialAssetKey: 8, name: 'Apple', symbol: 'AAPL' }, financialTransactionTypeKey: { financialTransactionTypeKey: 1, name: 'BUY' }, portfolioKey: { name: 'Broker', portfolioKey: 3 }, settlementCurrencyKey: { code: 'EUR', currencyKey: 1 }, transactionDate: '2026-07-19T10:00:00.000Z', transactionKey: 9 }
    const numeric = portfolioActivityResponseSchema.parse({ transactions: [{ ...base, quantity: 2.5, settlementAmount: 20.25 }] }).transactions[0]
    const decimal = portfolioActivityResponseSchema.parse({ transactions: [{ ...base, itemType: 'TRANSACTION', quantity: '2.500', settlementAmount: '20.25', feeAmount: null }] }).transactions[0]
    expect(numeric).toMatchObject({ itemType: 'TRANSACTION', quantity: 2.5, settlementAmount: 20.25 })
    expect(decimal).toMatchObject({ itemType: 'TRANSACTION', quantity: 2.5, settlementAmount: 20.25, feeAmount: null })
    expect(portfolioActivityResponseSchema.parse({ transactions: [{ transactionKey: null, transactionDate: null }] }).transactions[0]).toMatchObject({ itemType: 'TRANSACTION', transactionKey: null, transactionDate: null })
    expect(portfolioActivityResponseSchema.safeParse({ transactions: [{ ...base, settlementAmount: 'NaN' }] }).success).toBe(false)
    expect(portfolioActivityResponseSchema.safeParse({ transactions: [{ ...base, quantity: Infinity }] }).success).toBe(false)
  })

  it('accepts nullish stock-split ratio fields without hiding valid activity', () => {
    const split = { denominator: 1, editable: false, financialAssetKey: { financialAssetKey: 8, name: 'Apple', symbol: 'AAPL' }, id: 'stock-split:1:3:8', itemType: 'STOCK_SPLIT', numerator: 4, portfolioKey: { name: 'Broker', portfolioKey: 3 }, splitRatio: 4, transactionDate: '2026-07-19T00:00:00.000Z' }
    expect(portfolioActivityResponseSchema.parse({ transactions: [split] }).transactions[0]).toMatchObject({ itemType: 'STOCK_SPLIT', editable: false, numerator: 4, denominator: 1 })
    expect(portfolioActivityResponseSchema.safeParse({ transactions: [{ ...split, editable: true }] }).success).toBe(false)
    const normal = { transactionDate: '2026-07-18T00:00:00.000Z', transactionKey: 9 }
    const explicitNull = { ...split, id: 'stock-split:null', numerator: null, denominator: null, splitRatio: null }
    const omitted = { editable: false, financialAssetKey: split.financialAssetKey, id: 'stock-split:omitted', itemType: 'STOCK_SPLIT', portfolioKey: split.portfolioKey, transactionDate: split.transactionDate }
    const partials = [
      { ...split, id: 'stock-split:numerator-only', denominator: undefined, splitRatio: undefined },
      { ...split, id: 'stock-split:denominator-only', numerator: undefined, splitRatio: null },
      { ...split, id: 'stock-split:ratio-missing', splitRatio: undefined },
    ]
    const parsed = portfolioActivityResponseSchema.parse({ transactions: [normal, explicitNull, omitted, ...partials] })
    expect(parsed.transactions).toHaveLength(6)
    expect(parsed.transactions[0]).toMatchObject({ itemType: 'TRANSACTION', transactionKey: 9 })
    expect(parsed.transactions[1]).toMatchObject({ itemType: 'STOCK_SPLIT', numerator: null, denominator: null, splitRatio: null })
    expect(parsed.transactions[2]).toMatchObject({ itemType: 'STOCK_SPLIT' })
    expect(parsed.transactions[2]).not.toHaveProperty('numerator')
  })

  it.each([
    ['zero numerator', { numerator: 0 }],
    ['negative denominator', { denominator: -1 }],
    ['zero split ratio', { splitRatio: 0 }],
    ['infinite numerator', { numerator: Infinity }],
    ['NaN denominator', { denominator: Number.NaN }],
    ['string ratio', { splitRatio: '4' }],
  ])('rejects malformed present stock-split values: %s', (_label, invalid) => {
    const split = { denominator: 1, editable: false, financialAssetKey: { financialAssetKey: 8, name: 'Apple', symbol: 'AAPL' }, id: 'stock-split:1:3:8', itemType: 'STOCK_SPLIT', numerator: 4, portfolioKey: { name: 'Broker', portfolioKey: 3 }, splitRatio: 4, transactionDate: '2026-07-19T00:00:00.000Z' }
    expect(portfolioActivityResponseSchema.safeParse({ transactions: [{ ...split, ...invalid }] }).success).toBe(false)
  })

  it('serializes a fixed limit and only validated explicit date filters', () => {
    expect(createPortfolioActivityEndpoint(null).path).toBe('/v1/portfolio/transactions?limit=50')
    expect(createPortfolioActivityEndpoint(7, { fromDate: '2026-07-01T00:00:00.000Z', toDate: '2026-07-31T23:59:59.999Z' }, {}, 'UTC').path).toBe('/v1/portfolio/7/transactions?limit=50&fromDate=2026-07-01T00%3A00%3A00.000Z&toDate=2026-07-31T23%3A59%3A59.999Z&timezone=UTC')
    expect(parsePortfolioActivityFilters('bad', undefined)).toBeNull()
    expect(parsePortfolioActivityFilters('2026-07-01T10:00:00.500Z', '2026-07-01T10:00:00Z')).toBeNull()
    expect(parsePortfolioActivityFilters('2026-07-01T10:00:00Z', '2026-07-01T10:00:00.000Z')).not.toBeNull()
    expect(parsePortfolioActivityFilters(['2026-07-01T00:00:00.000Z'], undefined)).toBeNull()
  })

  it('keeps analytics contracts tolerant of additions and nullable risk explicit', () => {
    const allocation = portfolioAllocationResponseSchema.parse({
      byType: [{ percentage: 12.5, type: 'Stock', value: 100 }],
      byAssetClass: [{ percentage: 12.5, type: 'Equities', value: 100 }],
      unclassifiedHoldings: [{ name: 'Mystery asset', value: 10 }],
      driftRows: [{ assetClass: 'Equities', currentPct: 12.5, targetPct: 20, driftPts: -7.5 }],
      guidanceText: null,
    })
    expect(allocation.byType[0]?.percentage).toBe(12.5)
    expect(allocation.unclassifiedHoldings[0]?.name).toBe('Mystery asset')
    expect(portfolioDividendIncomeResponseSchema.parse({ byAsset: [{ financialAssetKey: 8, symbol: 'AAPL', totalDividends: 4 }], totalDividends: 4 }).totalDividends).toBe(4)
    const response = { metrics: { annualYield: null, assetAllocation: {}, currentValue: 100, maxDrawdown: null, readiness: { allocation: { status: 'ready' }, holdings: { status: 'ready' }, performance: { status: 'insufficient_history' }, riskMetrics: { status: 'insufficient_history' } }, riskLevel: null, sharpeRatio: null, totalReturn: 0, volatility: null } }
    expect(portfolioMetricsResponseSchema.parse(response).metrics.riskLevel).toBeNull()
    expect(portfolioMetricsResponseSchema.parse({ ...response, metrics: { ...response.metrics, extra: true } })).toEqual(response)
    const unknown = portfolioMetricsResponseSchema.parse({ metrics: { ...response.metrics, riskLevel: 'Extreme', readiness: { allocation: { status: 'stale' }, holdings: { status: 'ready' }, performance: { status: 'backfilling' }, riskMetrics: { status: 'backfilling' } } } }).metrics
    expect(unknown.riskLevel).toBeNull()
    expect(unknown.readiness).toEqual({ allocation: { status: 'unknown' }, holdings: { status: 'ready' }, performance: { status: 'insufficient_history' }, riskMetrics: { status: 'insufficient_history' } })
  })

  it('pins the transaction DELETE to a bodiless 204 contract and rejects invalid ids', () => {
    expect(createDeletePortfolioTransactionEndpoint(7, 41)).toMatchObject({ method: 'DELETE', path: '/v1/portfolio/7/transaction/41', successStatuses: [204] })
    for (const [portfolioId, transactionId] of [[0, 41], [7, 0], [7, -1]] as const) expect(() => createDeletePortfolioTransactionEndpoint(portfolioId, transactionId)).toThrow()
  })

  it('pins the transaction PUT to a bodiless 200 contract and rejects invalid ids', () => {
    expect(createEditPortfolioTransactionEndpoint(7, 41)).toMatchObject({ method: 'PUT', path: '/v1/portfolio/7/transaction/41', successStatuses: [200] })
    for (const [portfolioId, transactionId] of [[0, 41], [7, 0], [7, -1]] as const) expect(() => createEditPortfolioTransactionEndpoint(portfolioId, transactionId)).toThrow()
  })

  describe('freezePortfolioTransactionEdit', () => {
    const now = new Date(2026, 7, 11, 12)

    it('includes only the fields that were actually touched', () => {
      expect(freezePortfolioTransactionEdit({ quantity: ' 3.5 ' }, now)).toEqual({ quantity: '3.5' })
      expect(freezePortfolioTransactionEdit({ unitPrice: '182.10' }, now)).toEqual({ unitPrice: '182.10' })
      expect(freezePortfolioTransactionEdit({ transactionDate: '2026-08-01' }, now)).toEqual({ transactionDate: '2026-08-01T12:00:00.000Z' })
    })

    it('treats an explicit empty-string notes edit as clearing it to null, distinct from not touching notes at all', () => {
      expect(freezePortfolioTransactionEdit({ notes: '' }, now)).toEqual({ notes: null })
      expect(freezePortfolioTransactionEdit({ notes: '  New note  ' }, now)).toEqual({ notes: 'New note' })
      expect(freezePortfolioTransactionEdit({ quantity: '1' }, now)).not.toHaveProperty('notes')
    })

    it('rejects a future transaction date, matching web', () => {
      expect(() => freezePortfolioTransactionEdit({ transactionDate: '2026-08-12' }, now)).toThrow()
      expect(freezePortfolioTransactionEdit({ transactionDate: '2026-08-11' }, now)).toEqual({ transactionDate: '2026-08-11T12:00:00.000Z' })
    })

    describe('a range of days', () => {
      inTimeZone('Pacific/Auckland')

      it('is sent with the calendar it was picked in', () => {
        expect(createPortfolioActivityEndpoint(null, { toDate: '2026-12-24T10:59:59.999Z' }).path).toBe('/v1/portfolio/transactions?limit=50&toDate=2026-12-24T10%3A59%3A59.999Z&timezone=Pacific%2FAuckland')
        expect(createPortfolioActivityEndpoint(null).path).toBe('/v1/portfolio/transactions?limit=50')
      })
    })

    describe.each([
      ['Europe/Madrid', '2026-08-10T22:30:00.000Z', '2026-08-11', '2026-08-12'],
      ['Pacific/Kiritimati', '2026-08-10T10:30:00.000Z', '2026-08-11', '2026-08-12'],
      ['Europe/Lisbon', '2026-08-11T08:30:00.000Z', '2026-08-11', '2026-08-12'],
      // Still the 10th in Honolulu, though the 11th in UTC.
      ['Pacific/Honolulu', '2026-08-11T06:00:00.000Z', '2026-08-10', '2026-08-11'],
    ])('in %s at %s', (zone, at, today, tomorrow) => {
      inTimeZone(zone)

      it('saves a trade dated today as that day, and refuses tomorrow', () => {
        const create = { assetSymbol: 'AAPL', financialTransactionTypeId: 1, settlementCurrencyId: 2, quantity: '1', unitPrice: '1', notes: '' }
        expect(freezePortfolioTransactionEdit({ transactionDate: today }, new Date(at))).toEqual({ transactionDate: `${today}T12:00:00.000Z` })
        expect(freezePortfolioTransactionCreate({ ...create, transactionDate: today }, new Date(at)).transactionDate).toBe(`${today}T12:00:00.000Z`)
        expect(() => freezePortfolioTransactionEdit({ transactionDate: tomorrow }, new Date(at))).toThrow()
      })
    })

    it('rejects an empty or malformed quantity and a malformed unit price', () => {
      expect(() => freezePortfolioTransactionEdit({ quantity: '0' }, now)).toThrow()
      expect(() => freezePortfolioTransactionEdit({ quantity: '1-' }, now)).toThrow()
      expect(() => freezePortfolioTransactionEdit({ unitPrice: '1-' }, now)).toThrow()
      expect(() => freezePortfolioTransactionEdit({ unitPrice: 'abc' }, now)).toThrow()
    })

    it.each(['0', '-50.25'])('sends a unit price of %s, as web does', (unitPrice) => {
      expect(freezePortfolioTransactionEdit({ quantity: '5', unitPrice }, now)).toEqual({ quantity: '5', unitPrice })
    })

    it('sends the amounts of a trade together, a stored sign included', () => {
      expect(freezePortfolioTransactionEdit({ unitPrice: '-2', originalUnitPrice: '-3', originalCurrencyId: 2 }, now)).toEqual({ unitPrice: '-2', originalUnitPrice: '-3', originalCurrencyId: 2 })
      expect(freezePortfolioTransactionEdit({ quantity: '-1', unitPrice: '2', settlementCurrencyId: 1, originalUnitPrice: '3', originalCurrencyId: 2 }, now)).toEqual({ quantity: '-1', unitPrice: '2', settlementCurrencyId: 1, originalUnitPrice: '3', originalCurrencyId: 2 })
      expect(freezePortfolioTransactionEdit({ unitPrice: '2', originalUnitPrice: null, originalCurrencyId: null }, now)).toEqual({ unitPrice: '2', originalUnitPrice: null, originalCurrencyId: null })
    })

    it('rejects a draft where nothing was actually changed', () => {
      expect(() => freezePortfolioTransactionEdit({}, now)).toThrow()
      expect(() => freezePortfolioTransactionEdit({ quantity: '  ' }, now)).toThrow()
    })
  })

  it('builds the transaction-create POST contract and the transaction-types GET contract', () => {
    expect(createCreatePortfolioTransactionEndpoint(7)).toMatchObject({ method: 'POST', path: '/v1/portfolio/7/transaction', successStatuses: [201] })
    expect(() => createCreatePortfolioTransactionEndpoint(0)).toThrow()
    expect(portfolioTransactionTypesEndpoint).toMatchObject({ method: 'GET', path: '/v1/portfolio/transaction-types' })
    expect(portfolioTransactionTypesResponseSchema.parse({ transactionTypes: [{ financialTransactionTypeKey: 1, name: 'BUY' }] })).toEqual({ transactionTypes: [{ financialTransactionTypeKey: 1, name: 'BUY' }] })
    expect(createPortfolioTransactionResponseSchema.parse({ transaction: { transactionKey: 99, extra: 'ignored' } })).toEqual({ transactionId: 99 })
  })

  it('allows manually recording dividends alongside trades', () => {
    expect(isManuallyCreatableTransactionType('BUY')).toBe(true)
    expect(isManuallyCreatableTransactionType('SELL')).toBe(true)
    expect(isManuallyCreatableTransactionType('DIVIDEND')).toBe(true)
    expect(isManuallyCreatableTransactionType('dividend')).toBe(true)
  })

  describe('freezePortfolioTransactionCreate', () => {
    const now = new Date(2026, 7, 11, 12)
    const draft = {
      assetSymbol: 'AAPL', financialTransactionTypeId: 3, notes: '', quantity: '10', settlementCurrencyId: 2, transactionDate: '2026-08-01', unitPrice: '150.25',
    }

    it('builds the write payload from a fully-filled draft, omitting blank notes', () => {
      expect(freezePortfolioTransactionCreate(draft, now)).toEqual({
        assetSymbol: 'AAPL', financialTransactionTypeId: 3, quantity: '10', settlementCurrencyId: 2, transactionDate: '2026-08-01T12:00:00.000Z', unitPrice: '150.25',
      })
    })

    it.each(['0', '-50.25'])('takes a unit price of %s, as web does', (unitPrice) => {
      expect(freezePortfolioTransactionCreate({ ...draft, unitPrice }, now)).toMatchObject({ unitPrice })
    })

    it('carries what a certificate redemption paid', () => {
      expect(freezePortfolioTransactionCreate({ ...draft, amountReceived: '10500.50' }, now)).toMatchObject({ amountReceived: '10500.50' })
      expect(() => freezePortfolioTransactionCreate({ ...draft, amountReceived: '0' }, now)).toThrow()
      expect(freezePortfolioTransactionEdit({ amountReceived: '10500.50', settlementCurrencyId: 1 }, now)).toEqual({ amountReceived: '10500.50', settlementCurrencyId: 1 })
      expect(freezePortfolioTransactionEdit({ amountReceived: null }, now)).toEqual({ amountReceived: null })
    })

    it('keeps a trimmed, non-blank note', () => {
      expect(freezePortfolioTransactionCreate({ ...draft, notes: '  Bought the dip  ' }, now)).toMatchObject({ notes: 'Bought the dip' })
    })

    it('requires a transaction type and a settlement currency', () => {
      expect(() => freezePortfolioTransactionCreate({ ...draft, financialTransactionTypeId: null }, now)).toThrow()
      expect(() => freezePortfolioTransactionCreate({ ...draft, settlementCurrencyId: null }, now)).toThrow()
    })

    it('rejects a blank asset symbol, a quantity of zero, an unreadable price and a future date', () => {
      expect(() => freezePortfolioTransactionCreate({ ...draft, assetSymbol: '  ' }, now)).toThrow()
      expect(() => freezePortfolioTransactionCreate({ ...draft, quantity: '0' }, now)).toThrow()
      expect(() => freezePortfolioTransactionCreate({ ...draft, unitPrice: 'abc' }, now)).toThrow()
      expect(() => freezePortfolioTransactionCreate({ ...draft, transactionDate: '2026-08-12' }, now)).toThrow()
    })
  })
})

it('reads the complete traded asset catalog and addresses activity filters by identity', () => {
  const assets = [{ financialAssetKey: 8, symbol: 'SAME', exchange: 'XNAS', name: null, logoUrl: null }, { financialAssetKey: 9, symbol: 'SAME', exchange: 'XLON' }];
  expect(portfolioActivityResponseSchema.parse({ transactions: [], total: 0, assets }).assets).toEqual(assets);
  expect(createPortfolioActivityEndpoint(3, {}, { assetId: 9, type: 'OFFER', portfolio: 3 }).path).toBe('/v1/portfolio/3/transactions?limit=50&assetId=9&type=OFFER&portfolio=3');
  expect(() => createPortfolioActivityEndpoint(null, {}, { assetId: 0 })).toThrow();
});
