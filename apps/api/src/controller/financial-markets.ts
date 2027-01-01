import { setTimeout as sleep } from 'node:timers/promises';

import type { Request, Response } from 'express';

import {
  getCompanyInfoRequestSchema,
  getEarningsRequestSchema,
  getFinancialsRequestSchema,
  getFundamentalsRequestSchema,
  getHistoricalDividendRequestSchema,
  getHistoricalPriceRequestSchema,
  getNewsRequestSchema,
  getQuoteRequestSchema,
  knownTickerRequestSchema,
  searchTickerRequestSchema,
} from '@app/validators/financial-markets';
import {
  type CompanyInformationResponseDto,
  companyInformationResponseSchema,
  earningsResponseSchema,
  financialsResponseSchema,
  fundamentalsResponseSchema,
  type HistoricalDividendResponseDto,
  historicalDividendResponseSchema,
  type HistoricalPriceResponseDto,
  historicalPriceResponseSchema,
  type KnownTickerResponseDto,
  knownTickerResponseSchema,
  type QuoteResponseDto,
  quoteResponseSchema,
  type SearchTickerResponseDto,
  searchTickerResponseSchema,
} from '@app/validators/financial-markets-dtos';
import { zParse } from '@app/validators/parser';
import type { MarketDataProviderId } from '@config/market-data-providers';
import { cacheAtMost } from '@middleware/response-cache';
import { partFetchedAt, savedCompanyReport } from '@service/market-data/company-reports';
import { handleMarketDataError } from '@service/market-data/errors';
import { findKnownListings } from '@service/market-data/known-listings';
import { findListing, listingSymbol, matchingListings } from '@service/market-data/listing';
import { companyReports, latestQuote, symbolListings } from '@service/market-data/market-data-memo';
import type { CompanyReports } from '@service/market-data/providers/types';
import { marketData } from '@service/market-data/registry';
import { FeatureDisabledError, NotFoundError } from '@utils/errors';
import { isIsoCalendarDay, unixSecondsToIso } from '@utils/iso-date';;
import logger from '@utils/logger';

/** Which provider answered (`MARKET_DATA_PROVIDERS`, in order; EODHD by default). */
const sourceMetadata = (provider: MarketDataProviderId) => ({ asOf: null, provider })

export async function getCompanyInformation(req: Request, res: Response) {
  const {
    params: { ticker },
  } = await zParse(getCompanyInfoRequestSchema, req)
  try {
    // The same kept search the quote reads its listing currency from.
    const { value: results } = await symbolListings(ticker)
    // Only legacy bare searches allow a fuzzy match. Never substitute another exchange.
    const profile = findListing(results, ticker) ?? (ticker.includes('.') ? undefined : results[0])
    if (!profile) {
      return res.json({ companyInformation: null })
    }
    // Price and changePercentage come from the same real-time quote call
    // `getQuote` uses below, so Explorer's header and the Watchlist row show
    // the same "current price" concept from one source of truth instead of one
    // live and one derived from EOD history (which can disagree, sometimes by a
    // lot, mid-session). The facts about the company come from the saved report
    // the other panels read. Its description, CEO and logo stay null.
    const [{ changePercentage, price }, { complete, report }] = await Promise.all([fetchQuoteSnapshot(ticker), companyReportSoon(ticker)])
    if (!complete) cacheAtMost(res, INCOMPLETE_TTL_MS)
    const dto: CompanyInformationResponseDto = {
      beta: report?.figures?.beta ?? null,
      ceo: null,
      changePercentage,
      country: stringValue(profile.Country),
      currency: upperCurrency(profile.Currency),
      description: null,
      employees: report?.profile?.employees ?? null,
      exchange: stringValue(profile.Exchange),
      image: null,
      industry: report?.profile?.industry ?? null,
      name: stringValue(profile.Name),
      price,
      sector: report?.profile?.sector ?? null,
      symbol: listingSymbol(profile),
      website: report?.profile?.website ?? null,
    }
    return res.json({ companyInformation: companyInformationResponseSchema.parse(dto) })
  } catch (error) {
    handleMarketDataError(error)
  }
}

export async function getEarnings(req: Request, res: Response) {
  const { params: { ticker } } = await zParse(getEarningsRequestSchema, req)
  const report = await readReports(ticker)
  const { provider, value } = report
  return res.json(earningsResponseSchema.parse({
    currency: value.currency,
    earnings: value.earnings.map(({ date, eps, epsEstimated, periodEnd }) => ({
      date, eps, epsEstimated, periodEnd, revenue: null, revenueEstimated: null,
    })),
    source: { asOf: partFetchedAt(report, 'earnings'), provider },
    symbol: readSymbol(ticker),
  }))
}

export async function getFinancials(req: Request, res: Response) {
  const { params: { ticker } } = await zParse(getFinancialsRequestSchema, req)
  const report = await readReports(ticker)
  const { provider, value } = report
  return res.json(financialsResponseSchema.parse({
    currency: value.currency,
    financials: value.financials.map(({ netIncome, period, revenue }) => ({
      grossProfit: null, netIncome, operatingIncome: null, period, revenue,
    })),
    source: { asOf: partFetchedAt(report, 'financials'), provider },
    symbol: readSymbol(ticker),
  }))
}

export async function getFundamentals(req: Request, res: Response) {
  const { params: { ticker } } = await zParse(getFundamentalsRequestSchema, req)
  const report = await readReports(ticker)
  const { provider, value } = report
  if (!value.figures) throw new NotFoundError('No key figures for this symbol')
  const { nextEarningsDate, ...figures } = value.figures
  return res.json(fundamentalsResponseSchema.parse({
    ...figures,
    // The report is kept for hours, and longer through an outage: a day that has passed is no longer the next one.
    nextEarningsDate: nextEarningsDate !== null && nextEarningsDate >= new Date().toISOString().slice(0, 10) ? nextEarningsDate : null,
    pegRatio: null,
    priceToBook: null,
    priceToSales: null,
    roe: null,
    source: { asOf: partFetchedAt(report, 'figures'), provider },
    symbol: readSymbol(ticker),
  }))
}

export async function getHistoricalDividend(req: Request, res: Response) {
  const {
    params: { ticker },
  } = await zParse(getHistoricalDividendRequestSchema, req)
  try {
    const { provider, value: rows } = await marketData().dividends(ticker)
    const dto: HistoricalDividendResponseDto = {
      dividends: rows
        .map((row) => ({
          // EODHD's dividend value is already the per-share cash amount (not an
          // adjusted-close price). There is no
          // separate "unadjusted price on that date" concept here, so both DTO
          // fields carry the same value — this is the correct, direct mapping,
          // not a fallback.
          adjAmount: numeric(row.value),
          amount: numeric(row.value),
          date: dateString(row.date) ?? '',
        }))
        .filter((entry) => Boolean(entry.date)),
      source: sourceMetadata(provider),
      symbol: readSymbol(ticker),
    }
    return res.json(historicalDividendResponseSchema.parse(dto))
  } catch (error) {
    handleMarketDataError(error)
  }
}

export async function getHistoricalPrice(req: Request, res: Response) {
  const {
    params: { ticker },
    query: { from, includeDividends, to },
  } = await zParse(getHistoricalPriceRequestSchema, req)
  try {
    const [{ provider, value: companyHistoricalPrice }, companyHistoricalDividends] = await Promise.all([
      marketData().dailyHistory(ticker, { from, to }),
      // Without a provider that has dividends here, the prices still come back, without them.
      includeDividends ? marketData().dividends(ticker, { from, to }).then((answer) => answer.value, ignoreDisabled) : Promise.resolve(null),
    ])
    const dividendByDate = new Map(
      (companyHistoricalDividends ?? []).map((row) => [
        dateString(row.date) ?? '',
        numeric(row.value),
      ]),
    )
    const dto: HistoricalPriceResponseDto = {
      prices: companyHistoricalPrice
        .map((row) => {
          const date = dateString(row.date) ?? ''
          if (!date) return null
          return {
            // NOTE: `adjClose` here is "dividend amount paid on that date",
            // not a split/dividend-adjusted closing price. This DTO field
            // means "dividend value on this date if includeDividends was
            // requested" — a naming quirk kept for DTO compatibility.
            adjClose: includeDividends ? dividendByDate.get(date) ?? null : null,
            close: numeric(row.close),
            date,
            high: numeric(row.high),
            low: numeric(row.low),
            open: numeric(row.open),
            volume: numeric(row.volume),
          }
        })
        .filter((entry): entry is NonNullable<typeof entry> => entry !== null),
      source: sourceMetadata(provider),
      symbol: readSymbol(ticker),
    }
    return res.json(historicalPriceResponseSchema.parse(dto))
  } catch (error) {
    handleMarketDataError(error)
  }
}

export async function getNews(req: Request, _res: Response) {
  await zParse(getNewsRequestSchema, req)
  // Not covered by the current EODHD plan tier (Fundamentals-gated).
  throw new NotFoundError('News data is not covered by the current market-data plan')
}

export async function getQuote(req: Request, res: Response) {
  const {
    params: { ticker },
  } = await zParse(getQuoteRequestSchema, req)
  try {
    const [{ provider, value: quote }, currency] = await Promise.all([latestQuote(ticker), listingCurrency(ticker)])
    const price = numeric(quote.close)
    const change = numeric(quote.change)
    const changePercent = roundPercent(numeric(quote.change_p))
    const timestamp = unixSecondsToIso(quote.timestamp) ?? null
    const dto: QuoteResponseDto = {
      change,
      changePercent,
      // A provider's quote carries no currency, so it comes from the search
      // listing (null when unknown or ambiguous). The company name is left out:
      // EODHD's needs the Fundamentals tier this plan doesn't cover.
      currency,
      marketState: null,
      name: null,
      price,
      source: { ...sourceMetadata(provider), asOf: timestamp },
      symbol: readSymbol(quote.code || ticker),
      timestamp,
      volume: numeric(quote.volume),
    }
    return res.json(quoteResponseSchema.parse(dto))
  } catch (error) {
    handleMarketDataError(error)
  }
}

export async function searchTicker(req: Request, res: Response) {
  const {
    query: { searchTerm },
  } = await zParse(searchTickerRequestSchema, req)

  // Blank query → empty results (the search box fires before the user types).
  if (!searchTerm) {
    const empty: SearchTickerResponseDto = { results: [], source: sourceMetadata(marketData().providers[0]?.id ?? 'eodhd') }
    return res.json(searchTickerResponseSchema.parse(empty))
  }

  try {
    const { provider, value: results } = await marketData().search(searchTerm)
    const dto: SearchTickerResponseDto = {
      results: results.map((row) => ({
        currency: upperCurrency(row.Currency),
        exchange: stringValue(row.Exchange),
        name: stringValue(row.Name),
        symbol: listingSymbol(row),
        // EODHD's search results carry an instrument type (e.g. "Common Stock",
        // "ETF"); the DTO field is a nullable string.
        type: stringValue(row.Type),
      })),
      source: sourceMetadata(provider),
    }
    return res.json(searchTickerResponseSchema.parse(dto))
  } catch (error) {
    handleMarketDataError(error)
  }
}

/** Reads the database only: what a server without market data has for a typed ticker. */
export async function getKnownTicker(req: Request, res: Response) {
  const {
    query: { symbol },
  } = await zParse(knownTickerRequestSchema, req)
  const dto: KnownTickerResponseDto = { results: await findKnownListings(symbol) }
  return res.json(knownTickerResponseSchema.parse(dto))
}

function dateString(value: unknown): null | string {
  const s = stringValue(value)
  if (!s) return null
  const day = /^\d{4}-\d{2}-\d{2}(?=$|T|\s)/.exec(s)?.[0]
  return day && isIsoCalendarDay(day) ? day : null
}

async function readReports(ticker: string) {
  if (!marketData().has('reports')) throw new NotFoundError('Company reports are not enabled')
  try {
    return await companyReports(ticker)
  } catch (error) {
    handleMarketDataError(error)
  }
}

/** How long a company's name and price wait for its report. */
const REPORT_PATIENCE_MS = 3000
/** How long an answer without the newest report is kept: long enough to spare the quote provider, short enough to pick the report up soon. */
const INCOMPLETE_TTL_MS = 5 * 60 * 1000

/**
 * The company's report for an answer that doesn't need it, and whether that is all there is to have
 * for now. While a lookup takes too long the saved report stands in; the lookup carries on, and a
 * later request finds its result.
 */
async function companyReportSoon(ticker: string): Promise<{ complete: boolean; report: CompanyReports | null }> {
  if (!marketData().has('reports')) return { complete: true, report: null }
  const giveUp = new AbortController()
  try {
    const answer = await Promise.race([
      companyReports(ticker),
      sleep(REPORT_PATIENCE_MS, undefined, { signal: giveUp.signal }),
    ])
    if (answer) return { complete: true, report: answer.value }
    return { complete: false, report: (await savedCompanyReport(ticker))?.value ?? null }
  } catch (error) {
    logger.warn({ error, ticker }, 'Failed to load the company report for company information')
    return { complete: false, report: null }
  } finally {
    giveUp.abort()
  }
}

/**
 * Real-time price + daily change for `ticker`, from the exact same
 * quote `getQuote` above uses (`latestQuote`: one provider call for both when the asset screen
 * asks for the two at once). Shared so company-information
 * (Explorer) and quote (Watchlist) can never derive "current price" from two
 * different provider calls.
 *
 * Best-effort: a quote hiccup returns nulls rather than throwing, so it
 * doesn't take down the rest of the company-profile response — the caller
 * already resolved that independently via the registry's search. The frontend
 * knows how to render a null price/changePercentage (its last-close
 * fallback), same as it already does for a quote-only failure.
 */
async function fetchQuoteSnapshot(ticker: string): Promise<{ changePercentage: null | number; price: null | number }> {
  try {
    const { value: quote } = await latestQuote(ticker)
    return {
      changePercentage: roundPercent(numeric(quote.change_p)),
      price: numeric(quote.close),
    }
  } catch (error) {
    logger.warn({ error, ticker }, 'Failed to fetch real-time quote for company-information price snapshot')
    return { changePercentage: null, price: null }
  }
}

function ignoreDisabled(error: unknown): null {
  if (error instanceof FeatureDisabledError) return null
  throw error
}

/**
 * The currency `ticker` trades in, from the provider's search: the listings whose code (and,
 * for `CODE.EXCHANGE`, exchange) match exactly. Null when none match, when they disagree (one
 * symbol on exchanges in different currencies) or when the search fails, so a client shows
 * the bare number rather than a wrong currency. Never fails the quote. The search is kept per
 * symbol for a week (`symbolListings`), so only a symbol's first quote asks for it.
 */
async function listingCurrency(ticker: string): Promise<null | string> {
  try {
    const { value: results } = await symbolListings(ticker)
    const currencies = new Set(matchingListings(results, ticker).map((row) => upperCurrency(row.Currency)))
    const [only] = currencies
    return currencies.size === 1 ? only ?? null : null
  } catch (error) {
    logger.warn({ error, ticker }, 'Failed to look up the listing currency for a quote')
    return null
  }
}

function numeric(value: unknown): null | number {
  if (value === null || value === undefined) return null
  const n = typeof value === 'number' ? value : Number(value)
  return Number.isFinite(n) ? n : null
}

function readSymbol(value: unknown): string {
  const s = stringValue(value)
  return s ? s.trim().toUpperCase() : ''
}

function roundPercent(value: null | number): null | number {
  return value === null ? null : Number(value.toFixed(4))
}

function stringValue(value: unknown): null | string {
  if (value === null || value === undefined) return null
  if (typeof value === 'string') return value
  return null
}

function upperCurrency(value: unknown): null | string {
  const s = stringValue(value)
  if (!s) return null
  return /^[A-Z]{3}$/.test(s) ? s : null
}
