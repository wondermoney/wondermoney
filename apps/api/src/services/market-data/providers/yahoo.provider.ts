import { z } from 'zod';

import { MarketDataProviderError } from '../errors';

import { statusError } from './http';
import type { CompanyFigures, CompanyProfile, CompanyReports, MarketDataProvider } from './types';

// Never strip an unknown exchange: the same code in the US can be an unrelated company.
const SUFFIXES: Readonly<Record<string, string>> = {
  AS: '.AS', BR: '.BR', CO: '.CO', F: '.F', HE: '.HE', HK: '.HK', IR: '.IR',
  LS: '.LS', LSE: '.L', MC: '.MC', MI: '.MI', OL: '.OL', PA: '.PA', ST: '.ST',
  SW: '.SW', TO: '.TO', TSE: '.T', US: '', V: '.V', VI: '.VI', XETRA: '.DE',
};

function yahooSymbol(symbol: string): null | string {
  const match = /^([A-Z0-9]+(?:-[A-Z0-9]+)?)(?:\.([A-Z]+))?$/u.exec(symbol.toUpperCase());
  if (!match || /^[A-Z0-9]+-[A-Z]{3}$/u.test(symbol)) return null;
  const [, code, exchange = 'US'] = match;
  const suffix = SUFFIXES[exchange];
  if (!code || suffix === undefined) return null;
  return code + suffix;
}

const MODULES = ['earnings', 'summaryDetail', 'defaultKeyStatistics', 'calendarEvents', 'assetProfile'] as const;

// yahoo-finance2 coerces timestamps to Date. Validate only the fields we use so an
// unrelated change to Yahoo's unofficial response does not break both charts.
const timestamp = z.union([z.date(), z.number().int().positive().transform((seconds) => new Date(seconds * 1000)).pipe(z.date())]);
const amount = z.number().nullish();
// Yahoo leaves out what it doesn't have and sends an empty object for some of it. Anything that isn't
// what we expect reads as missing, so one odd figure costs neither the others nor the charts.
const figure = z.number().nullish().catch(null);
const words = z.string().trim().min(1).nullish().catch(null);
const summarySchema = z.object({
  assetProfile: z.object({
    fullTimeEmployees: figure, industry: words, longBusinessSummary: words, sector: words, website: words,
  }).nullish().catch(null),
  calendarEvents: z.object({ earnings: z.object({ earningsDate: z.array(timestamp) }) }).nullish().catch(null),
  defaultKeyStatistics: z.object({ trailingEps: figure }).nullish().catch(null),
  earnings: z.object({
    earningsChart: z.object({
      quarterly: z.array(z.object({ actual: amount, estimate: amount, periodEndDate: timestamp.nullish(), reportedDate: timestamp.nullish() })),
    }).nullish(),
    financialCurrency: z.string().regex(/^[A-Z]{3}$/u).nullish(),
    financialsChart: z.object({
      yearly: z.array(z.object({ date: z.number().int().min(1000).max(9999), earnings: amount, revenue: amount })),
    }).nullish(),
  }).nullish(),
  summaryDetail: z.object({
    averageVolume: figure, beta: figure, currency: words, dividendYield: figure, fiftyTwoWeekHigh: figure,
    fiftyTwoWeekLow: figure, marketCap: figure, trailingPE: figure, yield: figure,
  }).nullish().catch(null),
});
type Summary = z.infer<typeof summarySchema>;

export function createYahooProvider(): MarketDataProvider {
  let client: ReturnType<typeof createClient> | undefined;
  return {
    capabilities: ['reports'],
    // A symbol without a Yahoo listing has no statements. Return empty charts locally
    // so the caller can distinguish this from a server without a reports provider.
    covers: () => true,
    id: 'yahoo',
    isConfigured: () => true,
    label: 'Yahoo Finance',
    reports: async (symbol) => {
      const ticker = yahooSymbol(symbol);
      if (!ticker) return emptyReports();
      try {
        client ??= createClient();
        const yahoo = await client;
        const summary = await yahoo.quoteSummary(ticker, { modules: [...MODULES] }, {
          // Handle HTTP errors before the library logs the full request URL, including its session token.
          fetch: async (input, init) => {
            const response = await fetch(input, init);
            if (response.status >= 400) throw statusError('yahoo', response);
            return response;
          },
          fetchOptions: { signal: AbortSignal.timeout(15_000) },
          validateResult: false,
        });
        return readSummary(summary);
      } catch (error) {
        if (error instanceof MarketDataProviderError) {
          if (error.code === 'not_found') return emptyReports();
          throw error;
        }
        if (error instanceof Error && /quote not found|no data found/iu.test(error.message)) return emptyReports();
        if (error instanceof Error && ['AbortError', 'TimeoutError'].includes(error.name)) {
          throw new MarketDataProviderError('yahoo', 'timeout', 'Request timed out');
        }
        // Never log upstream errors that may include request URLs or session data.
        throw new MarketDataProviderError('yahoo', 'server_error', 'Could not load earnings summary');
      }
    },
  };
}

async function createClient() {
  const { default: YahooFinance } = await import('yahoo-finance2');
  return new YahooFinance({
    suppressNotices: ['yahooSurvey'],
    versionCheck: false,
  });
}

function emptyReports(): CompanyReports {
  return { currency: null, earnings: [], financials: [] };
}

function readSummary(raw: unknown): CompanyReports {
  const result = summarySchema.safeParse(raw);
  if (!result.success) throw new MarketDataProviderError('yahoo', 'parse_error', 'Invalid earnings summary');
  const company = { figures: readFigures(result.data), profile: readProfile(result.data) };
  const summary = result.data.earnings;
  if (!summary) return { ...emptyReports(), ...company };
  // Both clients reverse newest-first responses for chronological display.
  const financials = (summary.financialsChart?.yearly ?? [])
    .filter((row) => row.revenue != null || row.earnings != null)
    .sort((a, b) => b.date - a.date)
    .slice(0, 5)
    .map((row) => ({ netIncome: row.earnings ?? null, period: String(row.date), revenue: row.revenue ?? null }));
  const earnings = (summary.earningsChart?.quarterly ?? [])
    .flatMap((row) => {
      if (!row.periodEndDate || (row.actual == null && row.estimate == null)) return [];
      return [{
        date: row.reportedDate?.toISOString().slice(0, 10) ?? null,
        eps: row.actual ?? null,
        epsEstimated: row.estimate ?? null,
        periodEnd: row.periodEndDate.toISOString().slice(0, 10),
      }];
    })
    .sort((a, b) => b.periodEnd.localeCompare(a.periodEnd))
    .slice(0, 6);
  if (!summary.financialCurrency && (financials.length || earnings.length)) {
    throw new MarketDataProviderError('yahoo', 'parse_error', 'Missing reporting currency');
  }
  return { currency: summary.financialCurrency ?? null, earnings, financials, ...company };
}

/** Listings quoted in a hundredth of their currency: pence, cents, agorot. Yahoo gives their prices in it, but earnings per share in the currency. */
const MINOR_UNITS = new Set(['GBp', 'GBX', 'ILA', 'ZAc']);

function readFigures({ calendarEvents, defaultKeyStatistics, summaryDetail }: Summary): CompanyFigures | null {
  const eps = defaultKeyStatistics?.trailingEps ?? null;
  const figures: CompanyFigures = {
    avgVolume: summaryDetail?.averageVolume ?? null,
    beta: summaryDetail?.beta ?? null,
    // A fund has a yield where a company has a dividend yield.
    dividendYield: summaryDetail?.dividendYield ?? summaryDetail?.yield ?? null,
    earningsPerShare: eps !== null && MINOR_UNITS.has(summaryDetail?.currency ?? '') ? Number((eps * 100).toPrecision(12)) : eps,
    fiftyTwoWeekHigh: summaryDetail?.fiftyTwoWeekHigh ?? null,
    fiftyTwoWeekLow: summaryDetail?.fiftyTwoWeekLow ?? null,
    marketCap: summaryDetail?.marketCap ?? null,
    nextEarningsDate: calendarEvents?.earnings.earningsDate.map((date) => date.toISOString().slice(0, 10)).sort()[0] ?? null,
    peRatio: summaryDetail?.trailingPE ?? null,
  };
  return Object.values(figures).some((value) => value !== null) ? figures : null;
}

function readProfile({ assetProfile }: Summary): CompanyProfile | null {
  const website = assetProfile?.website ?? null;
  const profile: CompanyProfile = {
    description: assetProfile?.longBusinessSummary ?? null,
    employees: assetProfile?.fullTimeEmployees ?? null,
    industry: assetProfile?.industry ?? null,
    sector: assetProfile?.sector ?? null,
    // Whoever shows it may make it a link.
    website: website && /^https?:\/\//iu.test(website) && URL.canParse(website) ? website : null,
  };
  return Object.values(profile).some((value) => value !== null) ? profile : null;
}
