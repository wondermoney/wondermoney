import { unitPriceDigits } from '@wondermoney/shared/budget-recurrence'

import { formatCompactMoney } from '@/lib/formatters/compact-money'
import { formatNumber } from '@/lib/formatters/number-format'

import type { CompanyInformationDto, EarningsEntryDto, FinancialsEntryDto, FundamentalsResponseDto, HistoricalPricePointDto, QuoteResponseDto, ScreenerEntryDto, TickerSearchResultDto } from './markets-contract'

/**
 * Projection-only view models, mirroring
 * institutions-view-model's convention: same fields the contract returns,
 * nothing added or renamed.
 */
export type SearchResultRow = Readonly<{
  currency: string | null
  exchange: string | null
  name: string | null
  symbol: string
  type: string | null
}>

function asSearchResultRow(dto: TickerSearchResultDto): SearchResultRow {
  return {
    currency: dto.currency,
    exchange: dto.exchange,
    name: dto.name,
    symbol: dto.symbol,
    type: dto.type,
  }
}

export function mapSearchResults(dtos: readonly TickerSearchResultDto[]): readonly SearchResultRow[] {
  return dtos.map(asSearchResultRow)
}

export type QuoteViewModel = Readonly<QuoteResponseDto>

export const mapQuote = (dto: QuoteResponseDto): QuoteViewModel => ({ ...dto })

/**
 * `/quote`'s name is always null and its currency often is (see markets-contract.ts's
 * companyInformationSchema comment); this fills them from `/info` without touching any other field, so
 * price/change/volume/marketState still come from the live quote.
 */
export function mergeCompanyInfo(quote: QuoteViewModel, companyInfo: CompanyInformationDto | null): QuoteViewModel {
  if (!companyInfo) return quote
  return {
    ...quote,
    name: quote.name ?? companyInfo.name,
    currency: quote.currency ?? companyInfo.currency,
  }
}

export type AssetPriceChartPoint = Readonly<{ x: number; value: number }>

export function mapHistoricalPrice(points: readonly HistoricalPricePointDto[]): readonly AssetPriceChartPoint[] {
  return points
    .filter((point): point is HistoricalPricePointDto & { close: number } => point.close !== null)
    .map((point) => ({ x: Date.parse(point.date), value: point.close }))
    .filter((point) => Number.isFinite(point.x))
    .sort((left, right) => left.x - right.x)
}

export type LastClose = Readonly<{ close: number; changePercent: number | null; date: string }>

/** The latest close in a price history and its move from the one before, in percent (web's `selectLastClose`). */
export function selectLastClose(points: readonly HistoricalPricePointDto[]): LastClose | null {
  const ordered = points
    .filter((point): point is HistoricalPricePointDto & { close: number } => point.close !== null)
    .sort((left, right) => left.date.localeCompare(right.date))
  const last = ordered.at(-1)
  if (!last) return null
  const previous = ordered.at(-2)?.close
  // From a close of zero there is no percentage to give.
  return { close: last.close, changePercent: previous ? ((last.close - previous) / previous) * 100 : null, date: last.date }
}

export type PriceStatistics = Readonly<{
  lastClose: number
  yearLow: number
  yearHigh: number
  averageVolume: number | null
  /** From the oldest close to the newest, in percent. */
  yearChangePercent: number | null
  sessions: number
}>

const AVERAGE_VOLUME_SESSIONS = 30

/** What a year of daily prices says on its own, for a ticker without key figures (web's `selectPriceStatistics`). */
export function selectPriceStatistics(points: readonly HistoricalPricePointDto[]): PriceStatistics | null {
  const ordered = points
    .filter((point): point is HistoricalPricePointDto & { close: number } => point.close !== null)
    .sort((left, right) => left.date.localeCompare(right.date))
  const first = ordered[0]
  const last = ordered.at(-1)
  if (!first || !last) return null
  const volumes = ordered.slice(-AVERAGE_VOLUME_SESSIONS).flatMap(({ volume }) => (volume ? [volume] : []))
  return {
    lastClose: last.close,
    yearLow: Math.min(...ordered.map((point) => point.low ?? point.close)),
    yearHigh: Math.max(...ordered.map((point) => point.high ?? point.close)),
    averageVolume: volumes.length ? Math.round(volumes.reduce((total, volume) => total + volume, 0) / volumes.length) : null,
    yearChangePercent: first.close === 0 ? null : ((last.close - first.close) / first.close) * 100,
    sessions: ordered.length,
  }
}

/** "Dec 24", for the day a last close is from. */
export function formatCloseDate(date: string, locale: string): string {
  return new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(`${date}T12:00:00Z`))
}

export function formatAsOfTimestamp(value: string | null, locale: string, unavailable: string): string {
  if (value === null) return unavailable
  return new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value))
}

/** Positive values get an explicit "+"; negatives already carry Intl's native minus sign. */
export const signPrefix = (value: number): string => (value > 0 ? '+' : '')

export function formatDateOnly(value: string | null, locale: string, unavailable: string): string {
  if (value === null) return unavailable
  const date = new Date(`${value}T00:00:00Z`)
  if (Number.isNaN(date.getTime())) return unavailable
  return new Intl.DateTimeFormat(locale, { year: 'numeric', month: 'short', day: 'numeric', timeZone: 'UTC' }).format(date)
}

/** Projection-only view model, same convention as QuoteViewModel: nothing added or renamed. */
export type FundamentalsViewModel = Readonly<FundamentalsResponseDto>

export const mapFundamentals = (dto: FundamentalsResponseDto): FundamentalsViewModel => ({ ...dto })

/** Last 5 reporting periods, reversed then sliced, mirroring the web client's selector. */
export type FinancialsChartPoint = Readonly<{
  currency?: string
  period: string
  revenue: number | null
  netIncome: number | null
}>

export function mapFinancialsChart(entries: readonly FinancialsEntryDto[], currency?: string | null): readonly FinancialsChartPoint[] {
  return entries.slice().reverse().slice(0, 5).map((entry) => ({
    currency: currency ?? undefined,
    period: entry.period ?? '',
    revenue: entry.revenue,
    netIncome: entry.netIncome,
  }))
}

// Prefer the actual period end. Older servers only supplied the announcement date.
export type EarningsChartPoint = Readonly<{
  currency?: string
  quarter: string
  actual: number | null
  estimated: number | null
}>

function quarterLabel({ date, periodEnd }: EarningsEntryDto): string {
  if (!periodEnd && !date) return '-'
  const parsed = new Date(`${periodEnd ?? date}T00:00:00Z`)
  if (Number.isNaN(parsed.getTime())) return ''
  const shiftedMonth = parsed.getUTCMonth() - (periodEnd ? 0 : 3)
  const shifted = new Date(Date.UTC(parsed.getUTCFullYear(), shiftedMonth, 1))
  const quarter = Math.floor(shifted.getUTCMonth() / 3) + 1
  const yearSuffix = String(shifted.getUTCFullYear()).slice(-2)
  return `Q${quarter} ${yearSuffix}`
}

export function mapEarningsChart(entries: readonly EarningsEntryDto[], currency?: string | null): readonly EarningsChartPoint[] {
  return entries.slice().reverse().slice(0, 6).map((entry) => ({
    currency: currency ?? undefined,
    quarter: quarterLabel(entry),
    actual: entry.eps,
    estimated: entry.epsEstimated,
  }))
}

/**
 * One row per watchlisted symbol, decoupled from
 * react-query's `UseQueryResult` shape so this stays a plain, pure mapper.
 * A missing or still-pending quote result never hides the symbol: the row
 * stays present in a 'loading' or 'error' state so one bad per-symbol quote
 * fetch cannot blank an otherwise-successful list load.
 */
export type WatchlistRow = Readonly<{
  symbol: string
  /** The ticker's logo when a known asset has one; letters stand in otherwise. */
  logoUrl?: string | null
  quote: QuoteViewModel | null
  quoteStatus: 'loading' | 'loaded' | 'error'
  /** Stands in for a price the market-data source has no live quote for. */
  lastClose?: LastClose | null
}>

export type WatchlistQuoteResult = Readonly<{
  data: QuoteResponseDto | undefined
  isPending: boolean
  isError: boolean
}>

export function buildWatchlistRows(
  symbols: readonly string[],
  quoteResults: readonly WatchlistQuoteResult[],
  logos?: ReadonlyMap<string, string | null>,
  lastCloses?: readonly (LastClose | null)[],
): readonly WatchlistRow[] {
  return symbols.map((symbol, index) => {
    const result = quoteResults[index]
    const logo = logos?.has(symbol) ? { logoUrl: logos.get(symbol) ?? null } : {}
    if (!result || result.isPending) return { symbol, ...logo, quote: null, quoteStatus: 'loading' }
    // A failed refetch can still carry yesterday's cached quote.
    if (!result.isError && result.data) return { symbol, ...logo, quote: mapQuote(result.data), quoteStatus: 'loaded', ...(lastCloses?.[index] ? { lastClose: lastCloses[index] } : {}) }
    return { symbol, ...logo, quote: null, quoteStatus: 'error' }
  })
}

/**
 * The screener only filters and renders sector, price,
 * and market cap, so the row only carries those fields: beta, dividend
 * yield, PE ratio, volume, country, and industry stay unused here even
 * though the contract (and the API response) still carries them.
 */
export type ScreenerRow = Readonly<{
  marketCap: number | null
  name: string | null
  price: number | null
  sector: string | null
  symbol: string
}>

function asScreenerRow(dto: ScreenerEntryDto): ScreenerRow {
  return {
    marketCap: dto.marketCap,
    name: dto.name,
    price: dto.price,
    sector: dto.sector,
    symbol: dto.symbol,
  }
}

export function mapScreenerResults(dtos: readonly ScreenerEntryDto[]): readonly ScreenerRow[] {
  return dtos.map(asScreenerRow)
}

/** No currency accompanies screener prices, so this is a plain formatted number, not formatCurrency. */
export function formatScreenerPrice(price: number | null, locale: string, unavailable: string): string {
  if (price === null) return unavailable
  return formatNumber(price, locale, { minimumFractionDigits: 2, maximumFractionDigits: 2, ...unitPriceDigits(price, null) })
}

/** Short (e.g. "3T"), to keep large market caps readable in a narrow row. No currency accompanies them. */
export function formatScreenerMarketCap(marketCap: number | null, locale: string, unavailable: string): string {
  if (marketCap === null) return unavailable
  return formatCompactMoney(marketCap, null, locale, 1)
}
