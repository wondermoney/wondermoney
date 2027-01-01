import { z } from 'zod'

import { amountsCompletenessSchema } from '@/lib/api/completeness'
import { ApiError } from '@/lib/api/errors'
import { keyedWriteEndpoint, readEndpoint, tolerantEnum, writeEndpoint } from '@/lib/api/runtime-schema'
import { deviceTimeZone, localCalendarDay, onDeviceCalendar } from '@/lib/dates/transaction-date'

import { PORTFOLIO_ACCOUNT_BALANCE_MODES } from './portfolio-account-link'

const currencyCodeSchema = z.string().regex(/^[A-Z]{3}$/)
const finite = z.number().finite()
const finiteNullable = finite.nullable()
const decimalString = z.string().regex(/^-?(?:0|[1-9]\d*)(?:\.\d+)?$/)
const finiteDecimalWire = z.union([finite, decimalString]).transform((value) => typeof value === 'number' ? value : Number(value))
const nullableDecimal = finiteDecimalWire.nullable().optional()
const nullableText = z.string().nullable().optional()
const nullablePositiveId = z.number().int().positive().nullable().optional()
const positiveSafeId = z.number().int().positive().max(Number.MAX_SAFE_INTEGER)

/**
 * The portfolio's link to the account that holds it, as this viewer may see it: null when there is
 * none or its account is private to the other member. Absent from older APIs; a malformed link
 * reads as none rather than failing the portfolio.
 */
const portfolioAccountLinkSchema = z.object({
  accountKey: z.number().int().positive(),
  accountName: z.string().nullable().optional().transform((value) => value ?? null),
  mode: z.enum(PORTFOLIO_ACCOUNT_BALANCE_MODES),
}).nullish().catch(null)

const portfolioSummarySchema = z.object({
  accountLink: portfolioAccountLinkSchema,
  appuserCurrencyCode: currencyCodeSchema,
  balance: finite,
  /** The broker it was last imported from; absent on older servers and hand-kept portfolios. */
  broker: z.object({ displayName: z.string(), name: z.string() }).nullable().optional().catch(null),
  currencyKey: z.object({ code: currencyCodeSchema }),
  description: z.string().nullable().optional(),
  name: z.string(),
  portfolioKey: z.number().int().positive(),
})

export const portfoliosResponseSchema = z.object({
  portfolios: z.array(portfolioSummarySchema),
})

/**
 * Time- and money-weighted returns over the requested period, in percentage points (10 = +10%).
 * Sent only when the request asks with include=periodReturns. A null figure cannot be measured;
 * `moneyWeighted` is yearly when `moneyWeightedAnnualized` (periods of a year or more), otherwise the
 * rate over the period itself. `missingSnapshotDates` are days whose value was carried over from
 * the day before.
 */
const periodReturnsSchema = z.object({
  missingSnapshotDates: z.array(z.string()),
  moneyWeighted: finiteNullable,
  moneyWeightedAnnualized: z.boolean(),
  timeWeighted: finiteNullable,
})

const dashboardSummarySchema = z.object({
  assetCount: z.number().int().nonnegative(),
  currency: currencyCodeSchema,
  // Assets with a trade fee the API could not convert (counted as zero). Sent only when the
  // request asks with include=feeConversion and the list is non-empty; covers fully sold assets.
  feeConversionIncompleteAssetKeys: z.array(z.number().int().positive()).optional(),
  lastUpdated: z.iso.datetime(),
  // The period the figures cover ('YTD', '1M', … 'ALL'); the API echoes the requested period.
  periodLabel: z.string().min(1),
  periodReturn: finiteNullable,
  // Optional (older APIs do not send it); a malformed block hides the figures, not the dashboard.
  periodReturns: periodReturnsSchema.optional().catch(undefined),
  // Sent only when asked with include=completeness. False: a holding has no current price, so the
  // period return is null and the gains leave it out; they read as unknown.
  isComplete: z.boolean().optional().catch(undefined),
  // Sent only when asked with include=completeness: the trades no exchange rate converts into
  // `currency`. Not whole: the gains leave their holdings out and read as unknown.
  completeness: amountsCompletenessSchema.optional().catch(undefined),
  // With `completeness`: the parts it leaves short, realized (sales) and unrealized (open positions).
  realizedCompleteness: amountsCompletenessSchema.optional().catch(undefined),
  unrealizedCompleteness: amountsCompletenessSchema.optional().catch(undefined),
  portfolioCount: z.number().int().nonnegative().optional(),
  realizedGains: finite,
  totalGainLoss: finite,
  totalGainLossPercent: finite,
  totalValue: finite,
  unrealizedGains: finite,
})

const portfolioBreakdownSchema = z.object({
  currency: currencyCodeSchema,
  // Switched to "Exclude from aggregate dashboard": listed, outside the totals, weight 0. Absent on older APIs.
  excluded: z.boolean().optional(),
  gainPercent: finite,
  // False when a holding has no current price or its cost misses an exchange rate: `gainPercent`
  // is then unknown. Absent on older APIs.
  isComplete: z.boolean().optional().catch(undefined),
  name: z.string(),
  portfolioKey: z.number().int().positive(),
  value: finite,
  weight: finite,
})

export const aggregateDashboardResponseSchema = z.object({
  portfolios: z.array(portfolioBreakdownSchema),
  summary: dashboardSummarySchema.extend({
    portfolioCount: z.number().int().nonnegative(),
  }),
})

const portfolioMetadataSchema = z.object({
  accountLink: portfolioAccountLinkSchema,
  benchmarkSymbol: z.string().nullable().optional(),
  currencyKey: z.object({ code: currencyCodeSchema }),
  description: z.string().nullable().optional(),
  excluded: z.boolean().optional(),
  name: z.string(),
  portfolioKey: z.number().int().positive(),
  targetAllocation: z.record(z.string(), finite).nullable().optional(),
})

export const portfolioResponseSchema = z.object({ portfolio: portfolioMetadataSchema })

const performerSchema = z.object({ change: finite, ticker: z.string() })
export const individualDashboardResponseSchema = z.object({
  quickStats: z.object({
    bestPerformer: performerSchema.nullable(),
    biggestPosition: z.object({ ticker: z.string(), weight: finite }).nullable(),
    holdingsCount: z.number().int().nonnegative(),
    worstPerformer: performerSchema.nullable(),
  }),
  summary: dashboardSummarySchema.omit({ portfolioCount: true }),
})

const holdingBase = z.object({
  allocation: finiteNullable,
  // Reads as unknown when `completeness.isComplete` is false.
  averageBuyPrice: finite,
  averageUnitCost: finiteNullable.optional(),
  gainsCompleteness: amountsCompletenessSchema.optional().catch(undefined),
  // The buys the open position holds that no exchange rate converts into `currency`: not whole, the
  // unrealized gain is null and the average buy price unknown. Optional so older APIs still parse.
  completeness: amountsCompletenessSchema.optional().catch(undefined),
  // The same for the trades its sales' gains read: not whole, `realizedGains` is null.
  realizedCompleteness: amountsCompletenessSchema.optional().catch(undefined),
  currency: currencyCodeSchema,
  currentPrice: finiteNullable,
  currentValue: finiteNullable,
  // Sent only when a fee of this asset had no usable exchange rate and was counted as zero;
  // optional so older APIs still parse.
  feeConversionIncomplete: z.boolean().optional(),
  financialAssetCurrencyCode: currencyCodeSchema.nullable().optional(),
  financialAssetEsgScore: z.union([finite, z.string()]).nullable().optional(),
  financialAssetKey: z.number().int().positive(),
  financialAssetLogoUrl: z.string().nullable().optional(),
  financialAssetName: z.string(),
  financialAssetSymbol: z.string(),
  financialAssetType: z.string(),
  portfolioKey: z.number().int().positive().optional(),
  portfolioName: z.string().optional(),
  // Sent (true) only when the price is the last stored one, because the market-data provider no
  // longer knows the symbol; optional so older APIs still parse.
  priceStale: z.boolean().optional(),
  quantity: finite,
  // Lifetime realized gain of the asset's sales, in the user's currency; 0 when never sold.
  // Optional so older APIs, which do not send it, still parse.
  realizedGains: finiteNullable.optional(),
  // Sent (true) only when the market-data provider does not recognise the symbol and there is no
  // price at all, so none is pending; optional so older APIs still parse.
  symbolUnrecognised: z.boolean().optional(),
  unrealizedGains: finiteNullable,
  unrealizedGainsPercentage: finiteNullable,
})

// `relatedTransactionKeys` belongs to an invalid holding. Servers up to v1.37.0 also send it on a
// savings certificate, where it is stripped like any field this build doesn't read.
const validHoldingSchema = holdingBase.extend({
  invalidReason: z.never().optional(),
  isInvalid: z.literal(false).optional(),
})

const invalidHoldingSchema = holdingBase.extend({
  allocation: z.null(),
  currentPrice: z.null(),
  currentValue: z.null(),
  // Only isInvalid drives the UI; a reason this build doesn't know (today: 'NEGATIVE_UNITS') must
  // not fail the whole holdings list.
  invalidReason: z.string().min(1),
  isInvalid: z.literal(true),
  relatedTransactionKeys: z.array(z.number().int().positive()),
  realizedGains: z.null().optional(),
  unrealizedGains: z.null(),
  unrealizedGainsPercentage: z.null(),
})

const portfolioHoldingSchema = z.union([invalidHoldingSchema, validHoldingSchema])
export const portfolioHoldingsResponseSchema = z.object({
  holdings: z.array(portfolioHoldingSchema),
})

export type PortfoliosResponseDto = z.infer<typeof portfoliosResponseSchema>
export type AggregateDashboardResponseDto = z.infer<typeof aggregateDashboardResponseSchema>
export type PortfolioResponseDto = z.infer<typeof portfolioResponseSchema>
export type IndividualDashboardResponseDto = z.infer<typeof individualDashboardResponseSchema>
export type PortfolioHoldingsResponseDto = z.infer<typeof portfolioHoldingsResponseSchema>

export const portfolioCurrencySchema = z.object({
  currencyKey: positiveSafeId,
  code: currencyCodeSchema,
  description: z.string().trim().min(1).max(255),
})
export const portfolioCurrenciesResponseSchema = z.object({ currencies: z.array(portfolioCurrencySchema) })
export const portfolioCreateWriteSchema = z.object({
  name: z.string().trim().min(1).max(255),
  currencyId: positiveSafeId,
}).strict()
const portfolioCreateResponseSchema = z.object({
  portfolio: z.object({ portfolioKey: positiveSafeId }).passthrough(),
}).transform(({ portfolio }) => ({ portfolioId: portfolio.portfolioKey }))
// Fixed by the server's asset_class table (core/api's asset-class-rollup seed); target allocation keys
// outside this set are rejected server-side, so the write contract enumerates them explicitly.
export const PORTFOLIO_TARGET_ASSET_CLASSES = ['Equities', 'Fixed Income', 'Cash & Equivalents', 'Alternatives', 'Crypto'] as const
export type PortfolioTargetAssetClass = typeof PORTFOLIO_TARGET_ASSET_CLASSES[number]
const targetAssetClassSet: ReadonlySet<string> = new Set(PORTFOLIO_TARGET_ASSET_CLASSES)
export const PORTFOLIO_TARGET_ASSET_CLASS_I18N_KEYS: Readonly<Record<PortfolioTargetAssetClass, string>> = {
  'Equities': 'equities',
  'Fixed Income': 'fixedIncome',
  'Cash & Equivalents': 'cashEquivalents',
  'Alternatives': 'alternatives',
  'Crypto': 'crypto',
}

const portfolioTargetAllocationWriteSchema = z.record(z.string(), finite.min(0))
  .refine((value) => Object.keys(value).every((key) => targetAssetClassSet.has(key)), 'Unknown asset class.')
  .refine((value) => Object.keys(value).length > 0, 'At least one asset class is required.')
  .nullable()

// Matches web's preset table (lib/portfolio/allocation-presets.ts): a preset replaces the full
// target allocation with exactly these three classes, leaving Alternatives/Crypto unset.
export const PORTFOLIO_ALLOCATION_PRESETS = {
  conservative: { 'Equities': 30, 'Fixed Income': 60, 'Cash & Equivalents': 10 },
  balanced: { 'Equities': 60, 'Fixed Income': 30, 'Cash & Equivalents': 10 },
  growth: { 'Equities': 80, 'Fixed Income': 15, 'Cash & Equivalents': 5 },
} as const satisfies Record<string, Readonly<Partial<Record<PortfolioTargetAssetClass, number>>>>

export function portfolioTargetAllocationsEqual(
  a: Readonly<Record<string, number>> | null | undefined,
  b: Readonly<Record<string, number>> | null | undefined,
): boolean {
  const left = a ?? null
  const right = b ?? null
  if (left === null || right === null) return left === right
  const leftKeys = Object.keys(left)
  const rightKeys = Object.keys(right)
  if (leftKeys.length !== rightKeys.length) return false
  return leftKeys.every((key) => right[key] === left[key])
}

/** Link to an account the viewer can see, or null to unlink. */
export const portfolioAccountLinkWriteSchema = z.object({
  accountId: positiveSafeId,
  mode: z.enum(PORTFOLIO_ACCOUNT_BALANCE_MODES),
}).strict().nullable()

export const portfolioSettingsWriteSchema = z.object({
  accountLink: portfolioAccountLinkWriteSchema.optional(),
  name: z.string().trim().min(1).max(255).optional(),
  description: z.string().max(500).nullable().optional(),
  benchmarkSymbol: z.string().trim().max(20).nullable().optional(),
  excluded: z.boolean().optional(),
  targetAllocation: portfolioTargetAllocationWriteSchema.optional(),
}).strict().refine((value) => (
  value.accountLink !== undefined
  || value.name !== undefined
  || value.description !== undefined
  || value.benchmarkSymbol !== undefined
  || value.excluded !== undefined
  || value.targetAllocation !== undefined
), 'At least one changed field is required.')
export const portfolioSettingsResponseSchema = z.object({ portfolio: portfolioMetadataSchema })

export type PortfolioCurrencyDto = z.infer<typeof portfolioCurrencySchema>
export type PortfolioCreateWrite = z.infer<typeof portfolioCreateWriteSchema>
export type PortfolioSettingsWrite = z.infer<typeof portfolioSettingsWriteSchema>

const transactionCurrencySchema = z.object({
  code: currencyCodeSchema.nullable().optional(),
  currencyKey: nullablePositiveId,
}).nullable().optional()

const transactionAssetSchema = z.object({
  esgScore: z.union([finite, decimalString]).nullable().optional(),
  financialAssetKey: nullablePositiveId,
  logoUrl: nullableText,
  name: nullableText,
  symbol: nullableText,
}).nullable().optional()

const transactionPortfolioSchema = z.object({
  name: nullableText,
  portfolioKey: nullablePositiveId,
}).nullable().optional()

const transactionTypeSchema = z.object({
  financialTransactionTypeKey: nullablePositiveId,
  name: nullableText,
}).nullable().optional()

const normalPortfolioTransactionWireSchema = z.object({
  appuserCurrencyExchangeRate: nullableDecimal,
  appuserSettlementAmount: nullableDecimal,
  appuserUnitAmount: nullableDecimal,
  feeAmount: nullableDecimal,
  feeCurrencyKey: transactionCurrencySchema,
  financialAssetExchangeKey: z.unknown().nullable().optional(),
  financialAssetKey: transactionAssetSchema,
  financialBrokerKey: z.object({ financialBrokerKey: nullablePositiveId, name: nullableText }).nullable().optional(),
  financialTransactionTypeKey: transactionTypeSchema,
  // Any item type other than a stock split, including one this build doesn't know, renders as a
  // transaction row (every field here is optional). A malformed stock split must still fail
  // rather than slip through as a transaction.
  itemType: z.string().refine((value) => value !== 'STOCK_SPLIT').optional(),
  notes: nullableText,
  originalAmount: nullableDecimal,
  originalCurrencyKey: transactionCurrencySchema,
  originalUnitAmount: nullableDecimal,
  portfolioKey: transactionPortfolioSchema,
  quantity: nullableDecimal,
  settlementAmount: nullableDecimal,
  settlementCurrencyKey: transactionCurrencySchema,
  settlementExchangeRate: nullableDecimal,
  settlementUnitAmount: nullableDecimal,
  transactionDate: z.iso.datetime().nullable().optional(),
  transactionKey: nullablePositiveId,
}).transform((row) => ({ ...row, itemType: 'TRANSACTION' as const }))

const stockSplitWireSchema = z.object({
  denominator: finite.positive().nullish(),
  editable: z.literal(false),
  financialAssetKey: z.object({
    esgScore: finite.nullable().optional(),
    financialAssetKey: z.number().int().positive(),
    logoUrl: nullableText,
    name: nullableText,
    symbol: nullableText,
  }),
  id: z.string().min(1),
  itemType: z.literal('STOCK_SPLIT'),
  numerator: finite.positive().nullish(),
  portfolioKey: z.object({ name: nullableText, portfolioKey: z.number().int().positive() }),
  splitRatio: finite.positive().nullish(),
  transactionDate: z.iso.datetime(),
})

export const portfolioActivityAssetSchema = z.object({
  financialAssetKey: z.number().int().positive(),
  symbol: z.string(),
  name: nullableText,
  logoUrl: nullableText,
  exchange: nullableText,
})

export const portfolioActivityResponseSchema = z.object({
  assets: z.array(portfolioActivityAssetSchema).optional(),
  // A page of activity: `nextCursor` asks for the next one (null on the last) and `total` counts
  // every page's rows, on the first page only. An API older than paging sends neither, and its
  // one page is all there is.
  nextCursor: z.string().min(1).max(64).nullable().optional(),
  total: z.number().int().nonnegative().nullable().optional(),
  transactions: z.array(z.union([stockSplitWireSchema, normalPortfolioTransactionWireSchema])),
})

const allocationItemSchema = z.object({ percentage: finite, type: z.string(), value: finite })
const assetClassDriftSchema = z.object({
  assetClass: z.string(),
  currentPct: finite,
  targetPct: finite,
  driftPts: finite,
})
const unclassifiedHoldingSchema = z.object({ name: z.string(), value: finite })
export const portfolioAllocationResponseSchema = z.object({
  byAsset: z.array(allocationItemSchema).optional(),
  byAssetClass: z.array(allocationItemSchema),
  bySector: z.array(allocationItemSchema).optional(),
  byType: z.array(allocationItemSchema),
  driftRows: z.array(assetClassDriftSchema).optional(),
  guidanceText: z.string().nullable().optional(),
  unclassifiedHoldings: z.array(unclassifiedHoldingSchema),
})
/** A date as the API sends it: an instant, or a calendar day alone. */
const wireDate = z.string().refine((value) => !Number.isNaN(Date.parse(value)), 'A date is required.')

/** The holdings' scheduled dividends. The provider's other fields are not read. */
export const portfolioCalendarResponseSchema = z.object({
  dividends: z.array(z.object({ date: wireDate, symbol: z.string().min(1) })),
  // How far the holdings could be checked: `complete` with no dividends means none is announced,
  // `failed` says nothing. Absent on an older server; an unknown value must not read as a full check.
  dividendsStatus: tolerantEnum(['complete', 'partial', 'failed'], 'partial').optional(),
})
export type PortfolioCalendarDto = z.infer<typeof portfolioCalendarResponseSchema>

const realizedTotalsSchema = z.object({
  costBasis: finite,
  proceeds: finite,
  realizedGain: finite,
  sales: z.number().int().nonnegative(),
})
/** One sale, in `currencyCode`: the viewer's, or its own when no exchange rate converts it. */
const realizedDisposalSchema = z.object({
  // Null when the sale reads a trade no exchange rate converts.
  costBasis: finiteNullable,
  currencyCode: currencyCodeSchema.nullable(),
  date: wireDate,
  // Sent (true) only when a fee behind the sale could not be converted and counted as zero.
  feeConversionIncomplete: z.boolean().optional(),
  financialAssetName: z.string(),
  // The purchase date of the oldest lot the sale used.
  holdingPeriodStart: wireDate.nullable(),
  portfolioName: z.string(),
  // After the sale's own fee.
  proceeds: finite,
  quantity: finite,
  realizedGain: finiteNullable,
  symbol: z.string(),
  transactionKey: z.number().int().positive(),
})
/** An asset sold out of every portfolio asked about, with its lifetime result. */
const closedPositionSchema = realizedTotalsSchema.extend({
  financialAssetKey: z.number().int().positive(),
  financialAssetLogoUrl: z.string().nullable(),
  financialAssetName: z.string(),
  lastSaleDate: wireDate,
  quantity: finite,
  symbol: z.string(),
})
/**
 * `disposals` and `totals` cover the year asked for, all of them without one; `byYear` and
 * `closedPositions` always cover the whole history. A sale no rate converts is listed in its own
 * currency and left out of the totals, which `completeness` says.
 */
export const realizedGainsResponseSchema = z.object({
  byYear: z.array(z.object({ year: z.number().int() })),
  closedPositions: z.array(closedPositionSchema),
  completeness: amountsCompletenessSchema.optional().catch(undefined),
  currencyCode: currencyCodeSchema,
  disposals: z.array(realizedDisposalSchema),
  totals: realizedTotalsSchema,
})
export type RealizedGainsDto = z.infer<typeof realizedGainsResponseSchema>
export type RealizedDisposalDto = RealizedGainsDto['disposals'][number]
export type ClosedPositionDto = RealizedGainsDto['closedPositions'][number]
// The totals are in the viewer's currency, which `completeness` names; a dividend with no exchange
// rate is left out of them and counted there.
export const portfolioDividendIncomeResponseSchema = z.object({
  byAsset: z.array(z.object({ financialAssetKey: z.number().int().positive(), symbol: z.string(), totalDividends: finite })),
  totalDividends: finite,
  completeness: amountsCompletenessSchema.optional(),
})
// What a holding's trades add up to, summed by the API over every trade in the viewer's currency
// (`currencyCode`); a trade with no exchange rate is left out of the amounts and counted in
// `completeness`.
export const holdingTotalsResponseSchema = z.object({
  completeness: amountsCompletenessSchema,
  currencyCode: z.string(),
  dividendsReceived: finite,
  firstTransactionDate: z.string().nullable(),
  lastTransactionDate: z.string().nullable(),
  netInvested: finite,
  totalBought: finite,
  totalSold: finite,
  transactionCount: z.number().int().nonnegative(),
})
/** What a day's price came from; a market-data provider this build doesn't know isn't named. */
const holdingPriceProviderSchema = tolerantEnum(['coingecko', 'eodhd', 'stooq'], null).nullable()
/** A security's daily prices, in its own currency (null when the catalogue has none). */
export const holdingPriceHistoryResponseSchema = z.object({
  currency: z.string().nullable(),
  prices: z.array(z.object({
    /** `YYYY-MM-DD`. */
    date: z.string(),
    price: finite,
    provider: holdingPriceProviderSchema,
    source: z.enum(['manual', 'market']),
  })),
})
/** One day's price: `override` is the household's manual price for exactly that day. */
export const holdingPriceOnDayResponseSchema = z.object({
  currency: z.string().nullable(),
  date: z.string(),
  override: z.object({ note: z.string().nullable(), price: finite }).nullable(),
  /** The price in effect, which may come from an earlier manual price. */
  price: finiteNullable,
  source: z.enum(['manual', 'market']).nullable(),
})
// Values this build doesn't know read as "not ready yet", which the screens already handle.
const historyStatusSchema = tolerantEnum(['empty', 'insufficient_history', 'ready'], 'insufficient_history')
export const portfolioMetricsResponseSchema = z.object({
  metrics: z.object({
    annualYield: finiteNullable,
    assetAllocation: z.record(z.string(), finite),
    currentValue: finite,
    maxDrawdown: finiteNullable,
    readiness: z.object({
      allocation: z.object({ status: tolerantEnum(['ready'], 'unknown') }),
      holdings: z.object({ status: tolerantEnum(['ready'], 'unknown') }),
      performance: z.object({ status: historyStatusSchema }),
      riskMetrics: z.object({ status: tolerantEnum(['insufficient_history', 'ready'], 'insufficient_history') }),
    }),
    // A risk level this build doesn't know reads as null ("unavailable").
    riskLevel: tolerantEnum(['High', 'Low', 'Medium'], null).nullable(),
    sharpeRatio: finiteNullable,
    totalReturn: finite,
    totalReturnIncomplete: z.boolean().optional(),
    volatility: finiteNullable,
  }),
})

export type PortfolioActivityDto = z.infer<typeof portfolioActivityResponseSchema>
export type PortfolioActivityItemDto = PortfolioActivityDto['transactions'][number]
export type PortfolioAllocationDto = z.infer<typeof portfolioAllocationResponseSchema>
export type PortfolioDividendIncomeDto = z.infer<typeof portfolioDividendIncomeResponseSchema>
export type HoldingTotalsDto = z.infer<typeof holdingTotalsResponseSchema>
export type HoldingPriceHistoryDto = z.infer<typeof holdingPriceHistoryResponseSchema>
export type HoldingPricePointDto = HoldingPriceHistoryDto['prices'][number]
export type PortfolioMetricsDto = z.infer<typeof portfolioMetricsResponseSchema>

export const portfoliosEndpoint = readEndpoint({
  method: 'GET', path: '/v1/portfolio', schema: portfoliosResponseSchema,
})
export const portfolioCurrenciesEndpoint = readEndpoint({
  method: 'GET', path: '/v1/account/currencies', schema: portfolioCurrenciesResponseSchema,
})
export const createPortfolioWriteEndpoint = keyedWriteEndpoint({
  method: 'POST', path: '/v1/portfolio', schema: portfolioCreateResponseSchema, successStatuses: [201],
})
// The API sends opt-in dashboard fields only when asked. Older builds shipped strict schemas
// that rejected unknown fields, so this keeps them parsing the summary.
const DASHBOARD_INCLUDE = 'include=feeConversion,periodReturns,completeness'
/** What a server older than `completeness` knows: it refused any other name with a 400. */
export const LEGACY_DASHBOARD_INCLUDE = 'include=feeConversion,periodReturns'

/**
 * Reads a dashboard with the opt-in fields (`read`). A server that refuses it with a 400 predates
 * `completeness`: it is asked again without it (`readLegacy`), and the figures then carry no
 * completeness, read as whole, as before.
 */
export async function readDashboard<T>(read: () => Promise<T>, readLegacy: () => Promise<T>): Promise<T> {
  try {
    return await read()
  } catch (error) {
    if (error instanceof ApiError && error.code === 'http' && error.status === 400) return readLegacy()
    throw error
  }
}
/**
 * A household read's path with the Portfolios tab's member filter: `member` (a member's key or
 * `shared`) keeps the portfolios that member owns, a former member's under Shared. Without one the
 * path is unchanged, so an unfiltered read is the same as before the filter existed.
 */
const withMember = (path: string, member?: string) => (member === undefined ? path : `${path}${path.includes('?') ? '&' : '?'}${new URLSearchParams({ memberKeys: member }).toString()}`)

export const createAggregatePortfolioDashboardEndpoint = (period: PortfolioPerformancePeriod = 'YTD', member?: string, include = DASHBOARD_INCLUDE) => onDeviceCalendar(readEndpoint({
  method: 'GET' as const, path: withMember(`/v1/portfolio/dashboard?period=${period}&${include}`, member), schema: aggregateDashboardResponseSchema,
}))
export const aggregatePortfolioDashboardEndpoint = createAggregatePortfolioDashboardEndpoint('YTD')
export const createPortfolioAllocationAggregateEndpoint = (member?: string) => readEndpoint({ method: 'GET' as const, path: withMember('/v1/portfolio/allocation', member), schema: portfolioAllocationResponseSchema })
export const portfolioAllocationEndpoint = createPortfolioAllocationAggregateEndpoint()
// Every holding across the household's portfolios (web's "All Holdings").
export const createAggregatePortfolioHoldingsEndpoint = (member?: string) => onDeviceCalendar(readEndpoint({ method: 'GET' as const, path: withMember('/v1/portfolio/holdings', member), schema: portfolioHoldingsResponseSchema }))
export const aggregatePortfolioHoldingsEndpoint = createAggregatePortfolioHoldingsEndpoint()
export const createAggregateDividendIncomeEndpoint = (member?: string) => readEndpoint({ method: 'GET' as const, path: withMember('/v1/portfolio/dividend-income', member), schema: portfolioDividendIncomeResponseSchema })
export const portfolioDividendIncomeEndpoint = createAggregateDividendIncomeEndpoint()
/** The dividends scheduled for the holdings of every portfolio, or of the member filter's. */
export const createPortfolioCalendarEndpoint = (member?: string) => readEndpoint({ method: 'GET' as const, path: withMember('/v1/portfolio/calendar', member), schema: portfolioCalendarResponseSchema })
/**
 * What each sale made or lost, of one portfolio or, with null, of them all (then the member filter
 * narrows them), in one year or, with null, in every one. The year a sale counts in is the one on
 * the device's calendar, as the trade list shows it.
 */
export const createRealizedGainsEndpoint = (portfolioId: number | null, year: number | null, member?: string) => {
  if (portfolioId !== null && !isValidPortfolioId(portfolioId)) throw new Error('A positive safe portfolio id is required.')
  const query = [portfolioId === null ? null : `portfolioId=${portfolioId}`, year === null ? null : `year=${year}`].filter(Boolean).join('&')
  const path = `/v1/portfolio/realized-gains${query ? `?${query}` : ''}`
  return onDeviceCalendar(readEndpoint({ method: 'GET' as const, path: portfolioId === null ? withMember(path, member) : path, schema: realizedGainsResponseSchema }))
}
/** `fromDate` (yyyy-MM-dd) is where the risk measures start reading; without it, all of the history. */
export const createPortfolioMetricsEndpoint = (member?: string, fromDate?: string) => readEndpoint({ method: 'GET' as const, path: withMember(fromDate ? `/v1/portfolio/metrics?fromDate=${fromDate}` : '/v1/portfolio/metrics', member), schema: portfolioMetricsResponseSchema })
export const portfolioMetricsEndpoint = createPortfolioMetricsEndpoint()

const PERIOD_MONTHS = { '1M': 1, '3M': 3, '6M': 6, '1Y': 12 } as const

/**
 * The first day of a period in the reader's own calendar, as web's `getPortfolioFromDate`: the
 * same day some months back, or the month's last when it has no such day. None for all time.
 */
export function portfolioFromDate(period: PortfolioPerformancePeriod, now = new Date()): string | undefined {
  if (period === 'ALL') return undefined
  const key = (year: number, month: number, day: number) => `${year}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`
  if (period === 'YTD') return key(now.getFullYear(), 0, 1)
  const first = new Date(now.getFullYear(), now.getMonth() - PERIOD_MONTHS[period], 1)
  const lastDay = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate()
  return key(first.getFullYear(), first.getMonth(), Math.min(now.getDate(), lastDay))
}

export const isValidPortfolioId = (id: number): boolean => Number.isSafeInteger(id) && id > 0

export function parsePortfolioId(value: unknown): number | null {
  if (typeof value !== 'string' || !/^[1-9]\d*$/.test(value)) return null
  const parsed = Number(value)
  return isValidPortfolioId(parsed) ? parsed : null
}

function portfolioPath(id: number, suffix = ''): string {
  if (!isValidPortfolioId(id)) throw new Error('A positive safe portfolio id is required.')
  return `/v1/portfolio/${id}${suffix}`
}

export type PortfolioActivityFilters = Readonly<{ fromDate?: string; toDate?: string }>
const explicitDateSchema = z.iso.datetime()

export function parsePortfolioActivityFilters(fromDate: unknown, toDate: unknown): PortfolioActivityFilters | null {
  if (Array.isArray(fromDate) || Array.isArray(toDate)) return null
  const result = z.object({ fromDate: explicitDateSchema.optional(), toDate: explicitDateSchema.optional() }).safeParse({ fromDate, toDate })
  if (!result.success || (result.data.fromDate && result.data.toDate && Date.parse(result.data.fromDate) > Date.parse(result.data.toDate))) return null
  return result.data
}

/** Rows per activity page. */
export const PORTFOLIO_ACTIVITY_PAGE_SIZE = 50

/**
 * Which page of activity, and which asset's: `cursor` is the previous page's `nextCursor` (the
 * API's to define, never built here). Assets and portfolios use IDs; `ticker` remains a legacy
 * symbol filter. All filters are applied by the API.
 */
export type PortfolioActivityPage = Readonly<{ cursor?: string; ticker?: string; assetId?: number; type?: string | null; portfolio?: number }>

function portfolioActivityPath(portfolioId: number | null, filters: PortfolioActivityFilters = {}, page: PortfolioActivityPage = {}, timeZone = deviceTimeZone()): string {
  if (portfolioId !== null && !isValidPortfolioId(portfolioId)) throw new Error('A positive safe portfolio id is required.')
  if (filters.fromDate && filters.toDate && Date.parse(filters.fromDate) > Date.parse(filters.toDate)) throw new Error('The from date must not be after the to date.')
  const params = new URLSearchParams({ limit: String(PORTFOLIO_ACTIVITY_PAGE_SIZE) })
  if (filters.fromDate !== undefined) params.set('fromDate', explicitDateSchema.parse(filters.fromDate))
  if (filters.toDate !== undefined) params.set('toDate', explicitDateSchema.parse(filters.toDate))
  // The calendar the days were picked in: a trade dated by day is matched by that day.
  if ((filters.fromDate !== undefined || filters.toDate !== undefined) && timeZone) params.set('timezone', timeZone)
  if (page.ticker) params.set('ticker', page.ticker)
  if (page.assetId !== undefined) params.set('assetId', String(z.number().int().positive().parse(page.assetId)))
  if (page.type) params.set('type', page.type)
  if (page.portfolio !== undefined) params.set('portfolio', String(z.number().int().positive().parse(page.portfolio)))
  if (page.cursor) params.set('cursor', page.cursor)
  const base = portfolioId === null ? '/v1/portfolio/transactions' : portfolioPath(portfolioId, '/transactions')
  return `${base}?${params.toString()}`
}

export const createPortfolioActivityEndpoint = (portfolioId: number | null, filters: PortfolioActivityFilters = {}, page: PortfolioActivityPage = {}, timeZone?: string) => readEndpoint({
  method: 'GET' as const,
  path: portfolioActivityPath(portfolioId, filters, page, timeZone),
  schema: portfolioActivityResponseSchema,
})

export const createPortfolioEndpoint = (id: number) => readEndpoint({
  method: 'GET' as const, path: portfolioPath(id), schema: portfolioResponseSchema,
})
export const createPortfolioSettingsEndpoint = (id: number) => writeEndpoint({
  method: 'PUT' as const, path: portfolioPath(id), schema: portfolioSettingsResponseSchema, successStatuses: [200],
})
export const createDeletePortfolioEndpoint = (id: number) => writeEndpoint({
  method: 'DELETE' as const, path: portfolioPath(id), schema: z.undefined(), successStatuses: [204],
})
export const createPortfolioDashboardEndpoint = (id: number, period: PortfolioPerformancePeriod = 'YTD', include = DASHBOARD_INCLUDE) => onDeviceCalendar(readEndpoint({
  method: 'GET' as const,
  path: `${portfolioPath(id, '/dashboard')}?period=${period}&${include}`,
  schema: individualDashboardResponseSchema,
}))
export const createPortfolioHoldingsEndpoint = (id: number) => onDeviceCalendar(readEndpoint({
  method: 'GET' as const, path: portfolioPath(id, '/holdings'), schema: portfolioHoldingsResponseSchema,
}))
// Same response shape as the aggregate portfolioDividendIncomeEndpoint above, scoped to
// one portfolio via the same /v1/portfolio/{id}/... path family as holdings/dashboard/activity.
export const createPortfolioDividendIncomeEndpoint = (id: number) => readEndpoint({
  method: 'GET' as const, path: portfolioPath(id, '/dividend-income'), schema: portfolioDividendIncomeResponseSchema,
})
/** One holding's totals in one portfolio (`financialAssetKey` is the holding's id). */
export const createHoldingTotalsEndpoint = (portfolioId: number, financialAssetKey: number) => {
  if (!isValidPortfolioId(portfolioId)) throw new Error('A positive safe portfolio id is required.')
  if (!isValidPortfolioId(financialAssetKey)) throw new Error('A positive safe asset id is required.')
  return readEndpoint({
    method: 'GET' as const, path: `/v1/portfolio/holding/${financialAssetKey}/totals?portfolioId=${portfolioId}`, schema: holdingTotalsResponseSchema,
  })
}
const holdingPricesPath = (financialAssetKey: number, suffix = '') => {
  if (!isValidPortfolioId(financialAssetKey)) throw new Error('A positive safe asset id is required.')
  return `/v1/portfolio/holding/${financialAssetKey}/prices${suffix}`
}
export const HOLDING_PRICE_FIRST_DAY = '1900-01-01'
export const HOLDING_PRICE_NOTE_MAX = 500
/** The PUT body, with the API's limits: a price above zero in the security's currency. */
export const holdingPriceWriteSchema = z.object({
  currency: z.string().min(1),
  note: z.string().max(HOLDING_PRICE_NOTE_MAX).optional(),
  price: finite.positive().max(1_000_000_000_000),
}).strict()
export type HoldingPriceWrite = z.infer<typeof holdingPriceWriteSchema>
export const createHoldingPriceHistoryEndpoint = (financialAssetKey: number) => readEndpoint({
  method: 'GET' as const, path: holdingPricesPath(financialAssetKey), schema: holdingPriceHistoryResponseSchema,
})
export const createHoldingPriceOnDayEndpoint = (financialAssetKey: number, date: string) => readEndpoint({
  method: 'GET' as const, path: holdingPricesPath(financialAssetKey, `/${date}`), schema: holdingPriceOnDayResponseSchema,
})
export const createSaveHoldingPriceEndpoint = (financialAssetKey: number, date: string) => writeEndpoint({
  method: 'PUT' as const, path: holdingPricesPath(financialAssetKey, `/${date}`), schema: holdingPriceOnDayResponseSchema, successStatuses: [200],
})
export const createRemoveHoldingPriceEndpoint = (financialAssetKey: number, date: string) => writeEndpoint({
  method: 'DELETE' as const, path: holdingPricesPath(financialAssetKey, `/${date}`), schema: z.undefined(), successStatuses: [204],
})
export const createPortfolioAllocationEndpoint = (id: number) => readEndpoint({
  method: 'GET' as const, path: portfolioPath(id, '/allocation'), schema: portfolioAllocationResponseSchema,
})
export const createDeletePortfolioTransactionEndpoint = (portfolioId: number, transactionId: number) => {
  if (!Number.isSafeInteger(transactionId) || transactionId <= 0) throw new Error('A positive safe transaction id is required.')
  return writeEndpoint({
    method: 'DELETE' as const, path: portfolioPath(portfolioId, `/transaction/${transactionId}`), schema: z.undefined(), successStatuses: [204],
  })
}

/** Whether an asset is one of the catalogue's Certificados de Aforro (`CA-SERIE-A` to `CA-SERIE-F`). */
export const isSavingsCertificateSymbol = (symbol: string | null | undefined): boolean => symbol?.startsWith('CA-SERIE-') ?? false

/** What a redemption estimate is asked for; `quantity` is the principal, as a dot decimal. */
export type RedemptionEstimateRequest = Readonly<{
  assetSymbol: string
  portfolioId: number
  quantity: string
  /** ISO 8601. */
  transactionDate: string
  /** The redemption being edited, which the estimate leaves out. */
  transactionId?: number
}>

export const createRedemptionEstimateEndpoint = ({ portfolioId, assetSymbol, quantity, transactionDate, transactionId }: RedemptionEstimateRequest) => readEndpoint({
  method: 'GET' as const,
  path: portfolioPath(portfolioId, `/redemption-estimate?assetSymbol=${encodeURIComponent(assetSymbol)}&quantity=${encodeURIComponent(quantity)}&transactionDate=${encodeURIComponent(transactionDate)}${transactionId === undefined ? '' : `&transactionId=${transactionId}`}`),
  // Null when the API can't tell what it pays.
  schema: z.object({ currencyCode: currencyCodeSchema, estimatedAmount: finiteNullable }),
})

// Only the fields a mobile-sized edit form covers. financialTransactionTypeId, brokerId, fee, and
// original-currency all stay editable on web only for now — each needs its own picker and this is
// deliberately a smaller, safer first slice. The currencies and the original price are sent as they
// were, with the price they belong to; the settlement currency moves only to euros, with a savings
// certificate's amount received.
const unsignedNumericString = z.string().trim().regex(/^(?:\d+(?:\.\d*)?|\.\d+)$/).refine((value) => Number(value) > 0)
/** A row that is neither a buy nor a sale keeps the sign of its quantity, which the API does not work out. */
const signedNumericString = z.string().trim().regex(/^-?(?:\d+(?:\.\d*)?|\.\d+)$/).refine((value) => Number(value) !== 0)
/** As the web form and the API take it, for any kind of trade: free shares cost zero, and a withdrawal can have a price below it. */
const unitPriceString = z.string().trim().regex(/^-?(?:\d+(?:\.\d*)?|\.\d+)$/)
export const portfolioTransactionEditWriteSchema = z.object({
  amountReceived: unsignedNumericString.nullable().optional(),
  originalCurrencyId: positiveSafeId.nullable().optional(),
  originalUnitPrice: signedNumericString.nullable().optional(),
  quantity: signedNumericString.optional(),
  settlementCurrencyId: positiveSafeId.optional(),
  unitPrice: unitPriceString.optional(),
  transactionDate: z.iso.datetime().optional(),
  notes: z.string().trim().max(1000).nullable().optional(),
}).strict().refine((value) => (
  value.amountReceived !== undefined || value.quantity !== undefined || value.unitPrice !== undefined || value.transactionDate !== undefined || value.notes !== undefined
), 'At least one changed field is required.')
export type PortfolioTransactionEditWrite = z.infer<typeof portfolioTransactionEditWriteSchema>

export type PortfolioTransactionEditDraft = Readonly<{
  /** What a savings certificate's redemption paid, in euros; null forgets it. */
  amountReceived?: string | null
  originalCurrencyId?: number | null
  originalUnitPrice?: string | null
  quantity?: string
  settlementCurrencyId?: number
  unitPrice?: string
  transactionDate?: string
  notes?: string | null
}>

const dateOnly = z.string().regex(/^\d{4}-\d{2}-\d{2}$/)

/** Matches web's forms: a trade is saved as its calendar day at 12:00 UTC, and that day is no later
 * than today on the device's own calendar, which can be a day ahead of UTC or behind it. */
function freezeNonFutureDate(value: string, now: Date): string {
  const parsed = dateOnly.parse(value)
  const instant = new Date(`${parsed}T12:00:00.000Z`)
  if (Number.isNaN(instant.getTime()) || instant.toISOString().slice(0, 10) !== parsed || parsed > localCalendarDay(now)) {
    throw new Error('Transaction date must be a real, non-future date.')
  }
  return instant.toISOString()
}

/** Resolves a draft with only the fields that actually changed into the exact write payload. Blank
 * strings are treated as "field not touched" for quantity/unitPrice/transactionDate; notes may be
 * explicitly cleared with an empty string, which becomes null. */
export function freezePortfolioTransactionEdit(draft: PortfolioTransactionEditDraft, now = new Date()): PortfolioTransactionEditWrite {
  const quantity = draft.quantity?.trim()
  const unitPrice = draft.unitPrice?.trim()
  const transactionDate = draft.transactionDate?.trim()
  const candidate = {
    ...(draft.amountReceived !== undefined ? { amountReceived: draft.amountReceived } : {}),
    ...(draft.settlementCurrencyId !== undefined ? { settlementCurrencyId: draft.settlementCurrencyId } : {}),
    ...(draft.originalUnitPrice !== undefined ? { originalUnitPrice: draft.originalUnitPrice, originalCurrencyId: draft.originalCurrencyId } : {}),
    ...(quantity ? { quantity: signedNumericString.parse(quantity) } : {}),
    ...(unitPrice ? { unitPrice: unitPriceString.parse(unitPrice) } : {}),
    ...(transactionDate ? { transactionDate: freezeNonFutureDate(transactionDate, now) } : {}),
    ...(draft.notes !== undefined ? { notes: draft.notes === null || draft.notes.trim().length === 0 ? null : draft.notes.trim() } : {}),
  }
  return portfolioTransactionEditWriteSchema.parse(candidate)
}

export const createEditPortfolioTransactionEndpoint = (portfolioId: number, transactionId: number) => {
  if (!Number.isSafeInteger(transactionId) || transactionId <= 0) throw new Error('A positive safe transaction id is required.')
  return writeEndpoint({
    method: 'PUT' as const, path: portfolioPath(portfolioId, `/transaction/${transactionId}`), schema: z.undefined(), successStatuses: [200],
  })
}

// Manual transaction creation. Web's PortfolioTransactionAddModal also collects a
// broker, an optional fee, and an optional original currency/amount; mobile scopes those out the
// same way the edit form already does (see the comment above), since unlike an edit, a create
// still needs an asset, a type, and a settlement currency to exist at all.
export const portfolioTransactionCreateWriteSchema = z.object({
  amountReceived: unsignedNumericString.optional(),
  assetSymbol: z.string().trim().min(1).max(20),
  financialTransactionTypeId: positiveSafeId,
  notes: z.string().trim().max(1000).optional(),
  quantity: unsignedNumericString,
  settlementCurrencyId: positiveSafeId,
  transactionDate: z.iso.datetime(),
  unitPrice: unitPriceString,
}).strict()
export type PortfolioTransactionCreateWrite = z.infer<typeof portfolioTransactionCreateWriteSchema>

export type PortfolioTransactionCreateDraft = Readonly<{
  /** What a savings certificate's redemption paid, in euros; left out when it isn't known. */
  amountReceived?: string
  assetSymbol: string
  financialTransactionTypeId: number | null
  settlementCurrencyId: number | null
  quantity: string
  unitPrice: string
  transactionDate: string
  notes: string
}>

/** Resolves a fully-filled create draft into the exact write payload, reusing the same non-future
 * date and unsigned-numeric-string rules as the edit flow. Throws (rather than returning a result)
 * for any missing/invalid field, matching freezePortfolioTransactionEdit's contract. */
export function freezePortfolioTransactionCreate(draft: PortfolioTransactionCreateDraft, now = new Date()): PortfolioTransactionCreateWrite {
  if (draft.financialTransactionTypeId === null) throw new Error('A transaction type is required.')
  if (draft.settlementCurrencyId === null) throw new Error('A settlement currency is required.')
  const assetSymbol = draft.assetSymbol.trim()
  const notes = draft.notes.trim()
  return portfolioTransactionCreateWriteSchema.parse({
    amountReceived: draft.amountReceived,
    assetSymbol,
    financialTransactionTypeId: draft.financialTransactionTypeId,
    notes: notes.length > 0 ? notes : undefined,
    quantity: unsignedNumericString.parse(draft.quantity.trim()),
    settlementCurrencyId: draft.settlementCurrencyId,
    transactionDate: freezeNonFutureDate(draft.transactionDate.trim(), now),
    unitPrice: unitPriceString.parse(draft.unitPrice.trim()),
  })
}

// The API's plain-text 201 Created has no JSON body after transport parsing.
export const createPortfolioTransactionResponseSchema = z.object({
  transaction: z.object({ transactionKey: positiveSafeId }).passthrough(),
}).transform(({ transaction }) => ({ transactionId: transaction.transactionKey })).optional()

export const createCreatePortfolioTransactionEndpoint = (portfolioId: number) => keyedWriteEndpoint({
  method: 'POST' as const, path: portfolioPath(portfolioId, '/transaction'), schema: createPortfolioTransactionResponseSchema, successStatuses: [201],
})

export const portfolioTransactionTypeSchema = z.object({
  financialTransactionTypeKey: positiveSafeId,
  name: z.string().trim().min(1).max(50),
})
export type PortfolioTransactionTypeDto = z.infer<typeof portfolioTransactionTypeSchema>
export const portfolioTransactionTypesResponseSchema = z.object({
  transactionTypes: z.array(portfolioTransactionTypeSchema),
})
export const portfolioTransactionTypesEndpoint = readEndpoint({
  method: 'GET', path: '/v1/portfolio/transaction-types', schema: portfolioTransactionTypesResponseSchema,
})

/** A buy, a sale and a dividend are paid for; a deposit, a withdrawal and the rest can have a price below zero. */
export function isPricedFromZero(type: string | null | undefined): boolean {
  return ['BUY', 'DIVIDEND', 'SELL'].includes(type?.trim().toUpperCase() ?? '')
}

// The same types as web; a dividend records quantity × dividend per share.
export function isManuallyCreatableTransactionType(name: string): boolean {
  return name.trim().length > 0
}

export const PORTFOLIO_PERFORMANCE_PERIODS = ['1M', '3M', '6M', 'YTD', '1Y', 'ALL'] as const
export type PortfolioPerformancePeriod = typeof PORTFOLIO_PERFORMANCE_PERIODS[number]

const performancePointSchema = z.object({ date: dateOnly, value: finite })
/**
 * A value-series day. `netContribution` is sent only on days with a buy or sale: positive is money
 * put in, negative money taken out, null a trade with no amount in the viewer's currency. Optional,
 * since older APIs do not send it.
 */
const performanceValuePointSchema = performancePointSchema.extend({ netContribution: finiteNullable.optional() })
const performanceReadinessSchema = z.object({ status: z.string(), note: z.string().nullable().optional() })

export const portfolioPerformanceResponseSchema = z.object({
  dataPoints: z.array(performanceValuePointSchema),
  // The cumulative time-weighted return, % since the period opened
  // (or the first buy in it, so the first day need not be 0): money put in or taken out leaves
  // it flat. A day that could not be measured has no point, so its dates are a subset of dataPoints'.
  normalizedDataPoints: z.array(performancePointSchema).optional(),
  benchmarkDataPoints: z.array(performancePointSchema).optional(),
  normalizedBenchmarkDataPoints: z.array(performancePointSchema).optional(),
  benchmarkSymbol: z.string().optional(),
  benchmarkStatus: tolerantEnum(['waiting_for_portfolio_history', 'missing_benchmark_data', 'ready'], 'unknown').optional(),
  // A status this build doesn't know reads as null, which the view model treats like an absent one.
  portfolioHistoryStatus: tolerantEnum(['empty', 'insufficient_history', 'ready'], null).optional(),
  // Whether every portfolio's history converted into the viewer's currency; absent from older APIs.
  completeness: z.object({
    currencyCode: z.string(),
    incompleteDates: z.array(dateOnly),
    isComplete: z.boolean(),
  }).optional(),
  minDataPointsForComparison: z.number().int().nonnegative(),
  period: z.string(),
  readiness: z.object({
    performance: performanceReadinessSchema.optional(),
    benchmark: performanceReadinessSchema.optional(),
  }).optional(),
})
export type PortfolioPerformanceResponseDto = z.infer<typeof portfolioPerformanceResponseSchema>
export type PortfolioPerformancePoint = z.infer<typeof performancePointSchema>
export type PortfolioPerformanceValuePoint = z.infer<typeof performanceValuePointSchema>

/**
 * `null` is the household aggregate (`/v1/portfolio/performance`), as web's chart on /portfolio.
 * `member` (a member's key or `shared`, the aggregate only) keeps the portfolios that member owns,
 * a former member's under Shared; one portfolio has one owner, so it takes none.
 */
export const createPortfolioPerformanceEndpoint = (portfolioId: number | null, period: PortfolioPerformancePeriod = 'YTD', member?: string) => readEndpoint({
  method: 'GET' as const,
  path: portfolioId === null
    ? `/v1/portfolio/performance?${new URLSearchParams({ period, ...(member === undefined ? {} : { memberKeys: member }) }).toString()}`
    : `${portfolioPath(portfolioId, '/performance')}?period=${period}`,
  schema: portfolioPerformanceResponseSchema,
})
