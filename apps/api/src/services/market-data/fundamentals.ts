import { EodhdError, type EodhdTypes } from '@wondermoney/shared';

import {
  earningsResponseSchema,
  financialsResponseSchema,
  fundamentalsResponseSchema,
} from '@app/validators/financial-markets-dtos';
import type { MarketDataProviderId } from '@config/market-data-providers';
import { BadGatewayError, FeatureDisabledError, NotFoundError } from '@utils/errors';

import { marketData } from './registry';

export const record = (value: unknown): Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
const rows = (value: unknown) => Object.values(record(value)).map(record);
export const fundamentalText = (value: unknown): null | string =>
  typeof value === 'string' && value.trim() ? value.trim() : null;
const currency = (value: unknown) => (typeof value === 'string' && /^[A-Z]{3}$/.test(value) ? value : null);
export function fundamentalNumber(value: unknown): null | number {
  if (typeof value !== 'number' && (typeof value !== 'string' || value.trim() === '')) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}
const dateOnly = (value: unknown): null | string => {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const parsed = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value ? value : null;
};

/** Entitlement gaps are unavailable data; transport and credential failures remain failures. */
export async function readFundamentals(symbol: string) {
  try {
    const answer = await marketData().fundamentals(symbol);
    const payload: unknown = answer.value;
    if (!payload || typeof payload !== 'object' || Array.isArray(payload))
      throw new BadGatewayError('Invalid fundamentals response');
    if (Object.keys(answer.value).length === 0) throw new NotFoundError('No fundamentals for this symbol');
    return answer;
  } catch (error) {
    if (error instanceof FeatureDisabledError || (error instanceof EodhdError && error.code === 'auth_error' && error.status === 403)) {
      throw new NotFoundError('Fundamentals are unavailable from this market-data service');
    }
    throw error;
  }
}

const incomeStatement = (data: EodhdTypes.FundamentalsData) =>
  record(data['Financials::Income_Statement'] ?? record(data.Financials)['Income_Statement']);
const history = (data: EodhdTypes.FundamentalsData) => rows(record(data.Earnings)['History']);
export function projectEarnings(data: EodhdTypes.FundamentalsData, symbol: string, provider: MarketDataProviderId) {
  if (Object.keys(record(data.Earnings)).length === 0) throw new NotFoundError('No earnings for this symbol');
  const statements = rows(incomeStatement(data)['quarterly']);
  const trend = record(record(data.Earnings)['Trend']);
  const estimates = rows(trend['Quarterly'] ?? trend);
  const earnings = history(data)
    .map((entry) => {
      const period = dateOnly(entry['date']);
      const reported = statements.find((row) => period !== null && row['date'] === period);
      const estimated = estimates.find((row) => period !== null && row['date'] === period);
      return {
        currency: currency(entry['currency']),
        date: dateOnly(entry['reportDate']),
        eps: fundamentalNumber(entry['epsActual']),
        epsEstimated: fundamentalNumber(entry['epsEstimate']),
        period,
        revenue: fundamentalNumber(reported?.['totalRevenue']),
        revenueEstimated: fundamentalNumber(estimated?.['revenueEstimateAvg']),
      };
    })
    .sort((a, b) => (b.date ?? '').localeCompare(a.date ?? ''));
  return earningsResponseSchema.parse({ earnings, source: source(data, provider), symbol });
}

export function projectFinancials(data: EodhdTypes.FundamentalsData, symbol: string, provider: MarketDataProviderId) {
  const statement = incomeStatement(data);
  if (Object.keys(statement).length === 0) throw new NotFoundError('No income statements for this symbol');
  const financials = rows(statement['yearly'])
    .map((entry) => ({
      grossProfit: fundamentalNumber(entry['grossProfit']),
      netIncome: fundamentalNumber(entry['netIncome']),
      operatingIncome: fundamentalNumber(entry['operatingIncome']),
      period: dateOnly(entry['date']),
      revenue: fundamentalNumber(entry['totalRevenue']),
    }))
    .sort((a, b) => (b.period ?? '').localeCompare(a.period ?? ''));
  return financialsResponseSchema.parse({
    currency: currency(statement['currency_symbol']),
    financials,
    source: source(data, provider),
    symbol,
  });
}

export function projectFundamentals(
  data: EodhdTypes.FundamentalsData,
  symbol: string,
  provider: MarketDataProviderId,
  today = new Date().toISOString().slice(0, 10),
) {
  const highlights = record(data.Highlights);
  const technicals = record(data.Technicals);
  const valuation = record(data.Valuation);
  if (Object.keys(highlights).length + Object.keys(technicals).length + Object.keys(valuation).length === 0)
    throw new NotFoundError('No stock metrics for this symbol');
  const nextEarningsDate =
    history(data)
      .filter((entry) => fundamentalNumber(entry['epsActual']) === null)
      .map((entry) => dateOnly(entry['reportDate']))
      .filter((date): date is string => date !== null && date >= today)
      .sort()[0] ?? null;
  return fundamentalsResponseSchema.parse({
    avgVolume: null, // This feed does not carry average trading volume.
    beta: fundamentalNumber(technicals['Beta']),
    dividendYield: fundamentalNumber(highlights['DividendYield']),
    earningsPerShare: fundamentalNumber(highlights['EarningsShare']),
    fiftyTwoWeekHigh: fundamentalNumber(technicals['52WeekHigh']),
    fiftyTwoWeekLow: fundamentalNumber(technicals['52WeekLow']),
    marketCap: fundamentalNumber(highlights['MarketCapitalization']),
    nextEarningsDate,
    pegRatio: fundamentalNumber(highlights['PEGRatio']),
    peRatio: fundamentalNumber(highlights['PERatio'] ?? valuation['TrailingPE']),
    priceToBook: fundamentalNumber(valuation['PriceBookMRQ']),
    priceToSales: fundamentalNumber(valuation['PriceSalesTTM']),
    reportingCurrency: currency(history(data).filter((entry) => fundamentalNumber(entry['epsActual']) !== null).sort((a, b) => String(b['date'] ?? '').localeCompare(String(a['date'] ?? '')))[0]?.['currency']),
    roe: fundamentalNumber(highlights['ReturnOnEquityTTM']),
    source: source(data, provider),
    symbol,
  });
}

function source(data: EodhdTypes.FundamentalsData, provider: MarketDataProviderId) {
  const updated = dateOnly(record(data.General)['UpdatedAt']);
  return { asOf: updated ? `${updated}T00:00:00.000Z` : null, provider };
}
