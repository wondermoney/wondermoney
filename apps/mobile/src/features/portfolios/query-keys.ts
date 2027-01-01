import { deviceTimeZone } from '@/lib/dates/transaction-date'

export const portfoliosKey = (epochId: number) => ['portfolios', epochId] as const
export const portfolioCurrenciesKey = (epochId: number) => ['portfolio-create', epochId, 'currencies'] as const
export const portfolioTransactionTypesKey = (epochId: number) => ['portfolio-transaction-create', epochId, 'transaction-types'] as const
export const portfolioCreateUnknownKey = (epochId: number) => ['portfolio-create', epochId, 'unknown-outcome'] as const
export const portfolioSettingsUnknownKey = (epochId: number, portfolioId: number) => ['portfolio-settings', epochId, portfolioId, 'unknown-outcome'] as const
/**
 * The Portfolios tab's member filter (a member's key or `shared`) is the last entry of an
 * aggregate read's key, so invalidating the read refreshes every member's.
 */
const memberTail = (member?: string) => (member === undefined ? [] as const : [member] as const)

export const aggregatePortfolioDashboardKey = (epochId: number, period: string = 'YTD', member?: string) => (
  ['portfolio-dashboard', epochId, 'aggregate', period, deviceTimeZone(), ...memberTail(member)] as const
)
/** Every period of the aggregate dashboard, for invalidation. */
export const aggregatePortfolioDashboardPrefix = (epochId: number) => (
  ['portfolio-dashboard', epochId, 'aggregate'] as const
)
export const aggregatePortfolioHoldingsKey = (epochId: number, member?: string) => (
  ['portfolio-holdings', epochId, 'aggregate', deviceTimeZone(), ...memberTail(member)] as const
)
export const portfolioAllocationKey = (epochId: number, portfolioId: number) => (
  ['portfolio-analytics', epochId, portfolioId, 'allocation'] as const
)
export const portfolioKey = (epochId: number, portfolioId: number) => (
  ['portfolio', epochId, portfolioId] as const
)
export const portfolioDashboardKey = (epochId: number, portfolioId: number, period: string = 'YTD') => (
  ['portfolio-dashboard', epochId, portfolioId, period, deviceTimeZone()] as const
)
export const portfolioHoldingsKey = (epochId: number, portfolioId: number) => (
  ['portfolio-holdings', epochId, portfolioId, deviceTimeZone()] as const
)
export const portfolioActivityKey = (epochId: number, portfolioId: number | 'aggregate', fromDate?: string, toDate?: string, ticker?: string, assetId?: number, type?: string | null, portfolio?: number) => (
  ['portfolio-activity', epochId, portfolioId, fromDate ?? null, toDate ?? null, ticker ?? null, assetId ?? null, type ?? null, portfolio ?? null, 50] as const
)
export const portfolioAnalyticsKey = (epochId: number, resource: 'allocation' | 'dividends' | 'metrics', member?: string) => (
  ['portfolio-analytics', epochId, resource, ...memberTail(member)] as const
)
/** The risk measures read the selected period, so each has its own entry. */
export const portfolioMetricsKey = (epochId: number, period: string, member?: string) => (
  ['portfolio-analytics', epochId, 'metrics', period, ...memberTail(member)] as const
)
export const portfolioDividendIncomeKey = (epochId: number, portfolioId: number) => (
  ['portfolio-analytics', epochId, portfolioId, 'dividend-income'] as const
)
/** Under `portfolio-analytics`: a trade can add or empty a holding. */
export const portfolioCalendarKey = (epochId: number, member?: string) => (
  ['portfolio-analytics', epochId, 'calendar', ...memberTail(member)] as const
)
/** Under `portfolio-analytics`, so a trade write refreshes it. The year a sale counts in follows the device's calendar. */
export const realizedGainsKey = (epochId: number, portfolioId: number | 'aggregate', year: number | null, member?: string) => (
  ['portfolio-analytics', epochId, portfolioId, 'realized-gains', year, deviceTimeZone(), ...memberTail(member)] as const
)
/** Every read of what sales made or lost: each sale names its portfolio, so a rename changes them. */
export const isRealizedGainsQuery = (queryKey: readonly unknown[], epochId: number): boolean => (
  queryKey[0] === 'portfolio-analytics' && queryKey[1] === epochId && queryKey[3] === 'realized-gains'
)
/** Under `portfolio-analytics`, so a trade write refreshes it with the portfolio's other figures. */
export const holdingTotalsKey = (epochId: number, portfolioId: number, financialAssetKey: number) => (
  ['portfolio-analytics', epochId, portfolioId, 'holding-totals', financialAssetKey] as const
)
/** Under `portfolio-analytics`, so a manual price, which changes what a trade does, refreshes it with the rest. */
export const holdingPriceHistoryKey = (epochId: number, financialAssetKey: number) => (
  ['portfolio-analytics', epochId, 'holding-prices', financialAssetKey] as const
)
export const holdingPriceOnDayKey = (epochId: number, financialAssetKey: number, date: string) => (
  [...holdingPriceHistoryKey(epochId, financialAssetKey), date] as const
)
/** Under `portfolio-analytics`, so a trade write asks for it again. */
export const redemptionEstimateKey = (epochId: number, request: unknown) => (
  ['portfolio-analytics', epochId, 'redemption-estimate', request] as const
)
export const portfolioPerformancePrefix = (epochId: number, portfolioId: number | 'aggregate') => ['portfolio-performance', epochId, portfolioId] as const
export const portfolioPerformanceKey = (epochId: number, portfolioId: number | 'aggregate', period: string, member?: string) => (
  [...portfolioPerformancePrefix(epochId, portfolioId), period, ...memberTail(member)] as const
)

const PORTFOLIO_CONTENT_QUERY_TAGS = new Set([
  'portfolios', 'portfolio', 'portfolio-dashboard', 'portfolio-holdings', 'portfolio-activity', 'portfolio-analytics', 'portfolio-performance',
])

/** Everything a transaction write can affect: quantities/values ripple through holdings, activity,
 * detail, dashboards, and analytics. Deliberately excludes the create/settings unknown-outcome
 * guard keys, which are reconciliation flags, not content. */
export const isPortfolioContentQueryForEpoch = (queryKey: readonly unknown[], epochId: number): boolean => (
  typeof queryKey[0] === 'string' && PORTFOLIO_CONTENT_QUERY_TAGS.has(queryKey[0]) && queryKey[1] === epochId
)

const TRADE_AFFECTED_REPORTS: ReadonlySet<unknown> = new Set(['portfolio-performance', 'net-worth-history'])

/**
 * What a trade (added, edited, deleted or imported) changes: the portfolio's own screens, net worth
 * with its history and member filters, and the reports built on holdings.
 */
export const isPortfolioTradeAffectedQuery = (queryKey: readonly unknown[], epochId: number): boolean => (
  isPortfolioContentQueryForEpoch(queryKey, epochId)
  || (queryKey[0] === 'net-worth' && queryKey[1] === epochId)
  || (queryKey[0] === 'reports' && queryKey[1] === epochId && TRADE_AFFECTED_REPORTS.has(queryKey[2]))
)

/** What is read from the stored history of the portfolios: their charts, returns and risk, and net worth over time. */
export const isPortfolioHistoryQuery = (queryKey: readonly unknown[], epochId: number): boolean => queryKey[1] === epochId && (
  queryKey[0] === 'portfolio-performance'
  || queryKey[0] === 'portfolio-dashboard'
  || (queryKey[0] === 'portfolio-analytics' && queryKey[2] === 'metrics')
  || (queryKey[0] === 'net-worth' && queryKey[2] === 'history')
  || (queryKey[0] === 'reports' && TRADE_AFFECTED_REPORTS.has(queryKey[2]))
)
