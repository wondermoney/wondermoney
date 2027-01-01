import type { MarketDataProviderId } from '@config/market-data-providers';

export type { MarketDataProviderId } from '@config/market-data-providers';

/** A report holds a company's annual income, quarterly EPS, key figures and profile, all from one lookup. */
export const MARKET_DATA_CAPABILITIES = ['search', 'quote', 'dailyHistory', 'dividends', 'splits', 'reports'] as const;

/** Key figures. Amounts per share are in the unit the listing is quoted in (pence in London), the market cap in the currency itself (pounds); `dividendYield` is a fraction. */
export interface CompanyFigures {
  avgVolume: null | number;
  beta: null | number;
  dividendYield: null | number;
  earningsPerShare: null | number;
  fiftyTwoWeekHigh: null | number;
  fiftyTwoWeekLow: null | number;
  marketCap: null | number;
  nextEarningsDate: null | string;
  peRatio: null | number;
}

/** Plain facts about the company. Its description is the provider's own prose, whose redistribution is restricted: leave it out. */
export interface CompanyProfile {
  employees: null | number;
  industry: null | string;
  sector: null | string;
  website: null | string;
}

export interface CompanyReports {
  currency: null | string;
  earnings: { date: null | string; eps: null | number; epsEstimated: null | number; periodEnd: string }[];
  /** Null when the provider has none for the symbol. Absent in a report saved before it was asked for, as is `profile`. */
  figures?: CompanyFigures | null;
  financials: { netIncome: null | number; period: string; revenue: null | number }[];
  /** When the parts kept from an earlier reply were fetched. The others are as new as the report itself. */
  keptSince?: Partial<Record<ReportPart, string>>;
  profile?: CompanyProfile | null;
}

/** What a report is made of. A reply without one of these leaves the saved one in place. */
export type ReportPart = 'earnings' | 'figures' | 'financials' | 'profile';

export const hasStatements = (report: CompanyReports) => report.earnings.length > 0 || report.financials.length > 0;
export const isEmptyReport = (report: CompanyReports) => !hasStatements(report) && !report.figures && !report.profile;

export type MarketDataCapability = (typeof MARKET_DATA_CAPABILITIES)[number];

/*
 * The shapes below are EODHD's, field for field, because every caller was written against them
 * and EODHD stays the default provider: its adapter passes its answers through untouched. Another
 * adapter fills in what its source has and leaves the rest null.
 */

/** A security a search found. `Code` is the symbol and `Exchange` its exchange code. */
export interface SecurityMatch {
  Code: string;
  Country: string;
  Currency: string;
  Exchange: string;
  ISIN: string;
  Name: string;
  Type: string;
}

/** The latest price. `timestamp` is in Unix seconds; `change_p` is a percentage. */
export interface MarketQuote {
  change: null | number;
  change_p: null | number;
  close: null | number;
  code: string;
  high: null | number;
  low: null | number;
  open: null | number;
  previousClose: null | number;
  timestamp: null | number;
  volume: null | number;
}

/** One trading day. `date` is `YYYY-MM-DD`. */
export interface DailyBar {
  adjusted_close: null | number;
  close: number;
  date: string;
  high: null | number;
  low: null | number;
  open: null | number;
  volume: null | number;
}

/** A dividend per share, in the security's currency. */
export interface DividendEvent {
  currency?: string;
  date: string;
  declarationDate?: string;
  paymentDate?: string;
  period?: string;
  recordDate?: string;
  unadjustedValue?: number;
  value: number;
}

/** A split, `split` as `"new/old"` (`"4/1"` for four-for-one). */
export interface SplitEvent {
  date: string;
  split: string;
}

/** `YYYY-MM-DD` bounds, both inclusive and both optional. */
export interface DateRange {
  from?: string;
  to?: string;
}

/**
 * One market-data source. It declares what it can be asked (`capabilities`, each with its method)
 * and which symbols it knows (`covers`); the registry skips it for anything else. A method answers
 * with an empty list or a quote without a price when the provider has nothing for the symbol, and
 * throws when the provider failed.
 */
export interface MarketDataProvider {
  readonly capabilities: readonly MarketDataCapability[];
  /** Whether a symbol is one this provider prices (its exchanges, its asset class). */
  covers(symbol: string): boolean;
  dailyHistory?(symbol: string, range: DateRange): Promise<DailyBar[]>;
  dividends?(symbol: string, range?: DateRange): Promise<DividendEvent[]>;
  readonly id: MarketDataProviderId;
  /** Whether it can run on this server: EODHD needs `EODHD_API_KEY`, the free providers nothing. */
  isConfigured(): boolean;
  /** How people see the provider's name. */
  readonly label: string;
  quote?(symbol: string): Promise<MarketQuote>;
  reports?(symbol: string): Promise<CompanyReports>;
  search?(query: string, exchange?: string): Promise<SecurityMatch[]>;
  splits?(symbol: string, range?: DateRange): Promise<SplitEvent[]>;
}
