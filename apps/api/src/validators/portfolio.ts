import { z } from 'zod';

import { parseMemberFilter } from '@service/household/member-attribution';
import { portfolioCsvLayoutSchema, portfolioImportDerivedValuesSchema, portfolioImportFixedValuesSchema } from '@service/portfolio/portfolio-csv-column-mapping.schema';
import { BEFORE_MIN_PORTFOLIO_DAY_MESSAGE, FUTURE_PORTFOLIO_DAY_MESSAGE, isOnOrAfterMinPortfolioDay, isTodayOrEarlierSomewhere } from '@service/portfolio/portfolio-date-bounds';
import { parsePortfolioTransactionCursor, PORTFOLIO_TRANSACTION_CURSOR_PATTERN } from '@service/portfolio/portfolio-transaction-cursor';
import { isSupportedTimeZone } from '@service/reports/report-months';
import { roundMoney } from '@utils/money';
import { tickerSymbolSchema } from '@validators/financial-markets';
import { memberKeysFilter } from '@validators/reports';
import { boundedLimit, finiteAmount, positiveIntId, validDate, viewerTimeZone } from '@validators/shared';

/** A calendar day, `YYYY-MM-DD` (a real date: no 30 February). */
const isoCalendarDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Date must be YYYY-MM-DD').refine((value) => {
  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}, 'Date is not a calendar day');

/**
 * The day a manual price is for: no later than tomorrow in UTC, so a member ahead of UTC can
 * still set today's price (the same bound as an exchange-rate override), and no earlier than the
 * first day a portfolio can hold anything on.
 */
const priceOverrideDay = isoCalendarDate.refine((value) => {
  const tomorrow = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
  return value <= tomorrow;
}, 'Date cannot be in the future').refine(isOnOrAfterMinPortfolioDay, BEFORE_MIN_PORTFOLIO_DAY_MESSAGE);

/** A trade's date: any instant from the first day a portfolio can hold anything on to today, wherever the person is. */
const portfolioTradeDate = validDate
  .refine(isOnOrAfterMinPortfolioDay, BEFORE_MIN_PORTFOLIO_DAY_MESSAGE)
  .refine((value) => isTodayOrEarlierSomewhere(value), FUTURE_PORTFOLIO_DAY_MESSAGE);

export const getAssetPriceOverrideRequestSchema = z.object({
  params: z.object({ date: isoCalendarDate, financialAssetKey: positiveIntId }),
});

export const getAssetPriceHistoryRequestSchema = z.object({
  params: z.object({ financialAssetKey: positiveIntId }),
  query: z.object({ from: isoCalendarDate.optional(), to: isoCalendarDate.optional() }).strict(),
});

/** Well within the columns that hold a price or a trade's amount. */
const MAX_PORTFOLIO_AMOUNT = 1_000_000_000_000;

export const putAssetPriceOverrideRequestSchema = z.object({
  body: z.object({
    /** Must be the security's own currency; checked against the catalogue. */
    currency: z.string().trim().regex(/^[a-z]{3}$/i, 'Currency must be a three-letter code').transform((value) => value.toUpperCase()),
    note: z.string().trim().max(500).nullable().optional(),
    price: z.number().positive('Price must be greater than zero').max(MAX_PORTFOLIO_AMOUNT),
  }).strict(),
  params: z.object({ date: priceOverrideDay, financialAssetKey: positiveIntId }),
});

const portfolioColumnMappingRequestSchema = z.object({
  assetName: z.string().min(1).optional(),
  brokerExchange: z.string().min(1).optional(),
  currency: z.string().min(1).optional(),
  externalTransactionId: z.string().min(1).optional(),
  feeAmount: z.string().min(1).optional(),
  isin: z.string().min(1).optional(),
  quantity: z.string().min(1).optional(),
  ticker: z.string().min(1).optional(),
  totalAmount: z.string().min(1).optional(),
  transactionDate: z.string().min(1).optional(),
  transactionType: z.string().min(1).optional(),
  unitPrice: z.string().min(1).optional(),
}).strict();

const portfolioColumnMappingTransformationsRequestSchema = z.object({
  dateFormat: z.string().min(1).max(40).optional(),
  decimalSeparator: z.enum(['.', ',']).optional(),
  negativeAmountMeansBuy: z.boolean().optional(),
  quantitySignIndicatesDirection: z.boolean().optional(),
  thousandsSeparator: z.enum(['.', ',', ' ', 'none']).optional(),
}).strict().superRefine((value, ctx) => {
  if (value.decimalSeparator && value.thousandsSeparator && value.thousandsSeparator !== 'none' && value.decimalSeparator === value.thousandsSeparator) {
    ctx.addIssue({ code: 'custom', message: 'decimalSeparator and thousandsSeparator must differ unless thousandsSeparator is none' });
  }
});

const assetMappingDecisionSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('use_candidate'),
    candidateId: positiveIntId,
    groupId: positiveIntId,
  }).strict(),
  z.object({
    action: z.literal('use_external_symbol'),
    /** The asset the person confirmed for the ticker (`GET /v1/financial-markets/ticker/known`). */
    confirmedAssetId: positiveIntId.optional(),
    groupId: positiveIntId,
    symbol: tickerSymbolSchema,
  }).strict(),
  z.object({
    action: z.literal('use_existing_asset'),
    financialAssetId: positiveIntId,
    groupId: positiveIntId,
  }).strict(),
  z.object({
    action: z.literal('skip_group'),
    groupId: positiveIntId,
    skipReason: z.string().trim().min(1).max(255).optional(),
  }).strict(),
]);


/** The as-of day of a positions file: a day that has happened (tomorrow in UTC is still today east of it). */
const positionsAsOfDay = priceOverrideDay;

export const createPortfolioImportSessionRequestSchema = z.object({
  body: z.object({
    brokerId: positiveIntId.optional(),
    /** `trades` (the default) is a trade history; `positions` is what is held today, one opening buy per row. */
    importType: z.enum(['positions', 'trades']).default('trades'),
    mode: z.literal('review'),
  }).strict(),
  params: z.object({
    portfolioId: positiveIntId,
  }),
});

export const parsePortfolioImportSessionRequestSchema = z.object({
  params: z.object({
    importSessionId: positiveIntId,
  }),
});

export const getPortfolioImportSessionPreviewRequestSchema = z.object({
  params: z.object({ importSessionId: positiveIntId }),
  query: z.object({
    limit: z.preprocess((value) => {
      if (value === undefined) return 25;
      if (Array.isArray(value)) return value;
      if (typeof value === 'string' || typeof value === 'number') return Number(value);
      return value;
    }, z.number().int().min(1).max(100).default(25)),
  }).strict(),
});

export const suggestPortfolioImportColumnMappingRequestSchema = z.object({
  body: z.object({ allowAi: z.boolean().optional() }).default({}),
  params: z.object({
    importSessionId: positiveIntId,
  }),
});

export const confirmPortfolioImportColumnMappingRequestSchema = z.object({
  body: z.object({
    /** Positions files only: the day a row without an acquisition date is bought on. */
    asOfDate: positionsAsOfDay.optional(),
    columnMapping: portfolioColumnMappingRequestSchema,
    derivedValues: portfolioImportDerivedValuesSchema.default({}),
    fixedValues: portfolioImportFixedValuesSchema.default({}),
    layout: portfolioCsvLayoutSchema.default({ dataStartRowIndex: 1, headerRowIndex: 0 }),
    transformations: portfolioColumnMappingTransformationsRequestSchema.default({}),
  }),
  params: z.object({
    importSessionId: positiveIntId,
  }),
});

export const confirmPortfolioImportSessionRequestSchema = z.object({
  params: z.object({ importSessionId: positiveIntId }),
});

/**
 * Positions files: include or skip rows whose asset already has trades in the portfolio, the
 * listed ones or (`allExistingTrades`) every one of them in the session.
 */
export const updatePortfolioImportRowInclusionRequestSchema = z.object({
  body: z.union([
    z.object({
      rows: z.array(z.object({ include: z.boolean(), rowId: positiveIntId }).strict()).min(1).max(500),
    }).strict(),
    z.object({
      allExistingTrades: z.boolean(),
    }).strict(),
  ]),
  params: z.object({ importSessionId: positiveIntId }),
});

export const confirmPortfolioImportAssetMappingsRequestSchema = z.object({
  body: z.object({
    decisions: z.array(assetMappingDecisionSchema).min(1).max(100),
  }).strict(),
  params: z.object({ importSessionId: positiveIntId }),
});


/**
 * The account that holds a portfolio and whether that account's balance includes the holdings.
 * Linking always answers the question; null removes the link.
 */
export const portfolioAccountLinkSchema = z.object({
  accountId: positiveIntId,
  mode: z.enum(['cash_only', 'includes_holdings']),
}).nullable();

export const createPortfolioRequestSchema = z.object({
  body: z.object({
    accountLink: portfolioAccountLinkSchema.optional(),
    currencyId: positiveIntId,
    name: z.string(),
  }),
});

export const updatePortfolioRequestSchema = z.object({
  body: z.object({
    accountLink: portfolioAccountLinkSchema.optional(),
    benchmarkSymbol: z.string().trim().max(20).nullable().optional(),
    costBasisMethod: z.enum(['FIFO', 'AVERAGE']).optional(),
    currencyId: positiveIntId.optional(),
    description: z.string().max(500).nullable().optional(),
    excluded: z.boolean().optional(),
    name: z.string().optional(),
    targetAllocation: z.record(z.string(), z.number()).nullable().optional(),
  }),
  params: z.object({
    portfolioId: positiveIntId,
  }),
});

export const deletePortfolioRequestSchema = z.object({
  params: z.object({
    portfolioId: positiveIntId,
  }),
});

export const getPortfolioRequestSchema = z.object({
  params: z.object({
    portfolioId: positiveIntId,
  }),
});

/**
 * One symbol, several comma-separated (`?ticker=AAPL,MSFT`) or repeated (`?ticker=AAPL&ticker=MSFT`);
 * a row matches any of them. A symbol never holds a comma, so the list cannot split one.
 */
const tickerListSchema = z
  .union([z.string(), z.array(z.string())])
  .optional()
  .transform((value) => (value === undefined ? [] : (Array.isArray(value) ? value : [value]).flatMap((entry) => entry.split(','))))
  .pipe(z.array(tickerSymbolSchema).max(50))
  .transform((tickers) => (tickers.length > 0 ? tickers : undefined))
  .describe('Only these assets\' rows: one symbol, or several comma-separated or repeated (at most 50).');

/**
 * The portfolio transaction lists' query: a keyset page (`cursor` is a previous page's
 * `nextCursor`), newest first, of at most `limit` real rows. A client that sends no cursor gets the
 * first page, as before paging existed.
 */
const transactionFilterList = <T extends z.ZodType>(item: T) => z.preprocess((value) => {
  if (value === undefined) return [];
  if (typeof value === 'string') return value.split(',');
  if (Array.isArray(value)) return value.flatMap((entry: unknown) => typeof entry === 'string' ? entry.split(',') : [entry]);
  return value;
}, z.array(item).max(50)).transform((values) => values.length ? values : undefined);

const transactionListDate = z.string().transform((value, ctx) => {
  if (value === '') return undefined;
  const day = /^\d{4}-\d{2}-\d{2}(?=$|T| )/i.exec(value.trim())?.[0];
  const date = validDate.safeParse(value);
  if (!date.success || (day !== undefined && !isoCalendarDate.safeParse(day).success)) {
    ctx.addIssue({ code: 'custom', message: 'Invalid date' });
    return z.NEVER;
  }
  return date.data;
}).optional();

const portfolioTransactionListQuery = z.object({
  assetId: transactionFilterList(positiveIntId).describe('Only these asset IDs; distinct assets never merge by symbol.'),
  cursor: z.string().trim().max(64).regex(PORTFOLIO_TRANSACTION_CURSOR_PATTERN, 'Malformed cursor').refine((cursor) => parsePortfolioTransactionCursor(cursor) !== null, 'Malformed cursor').optional().describe('The previous page\'s `nextCursor`; absent for the first page.'),
  fromDate: transactionListDate,
  limit: boundedLimit({ defaultValue: 100, max: 1000 }),
  portfolio: transactionFilterList(positiveIntId).describe('Only these portfolio IDs, within the requested household or portfolio.'),
  ticker: tickerListSchema,
  timezone: z.string().refine(isSupportedTimeZone, { error: 'timezone must be a valid IANA time zone name, e.g. Europe/Lisbon' }).optional()
    .describe("The viewer's IANA time zone, whose calendar days the two dates bound. A trade dated by day is matched by that day."),
  toDate: transactionListDate,
  type: transactionFilterList(z.enum(['BUY', 'SELL', 'DIVIDEND', 'DEPOSIT', 'WITHDRAWAL', 'OFFER', 'STOCK_SPLIT'])).describe('Only these activity types, including synthetic STOCK_SPLIT rows.'),
}).refine(({ fromDate, toDate }) => !fromDate || !toDate || fromDate <= toDate, {
  error: 'The from date must not be after the to date.',
  path: ['toDate'],
});

export const getPortfoliosTransactionRequestSchema = z.object({
  query: portfolioTransactionListQuery,
});

export const getPortfolioTransactionRequestSchema = z.object({
  params: z.object({
    portfolioId: positiveIntId,
  }),
  query: portfolioTransactionListQuery,
});

const tradeTimeZone = viewerTimeZone.describe("The viewer's IANA time zone for trade days. Dates stored at midnight or noon UTC keep their day. Defaults to UTC.");

export const getPortfolioHoldingsRequestSchema = z.object({
  params: z.object({
    portfolioId: positiveIntId,
  }),
  query: z.object({ timezone: tradeTimeZone }),
});

/**
 * `memberKeys` on the portfolios overview's aggregate reads (`GET /v1/portfolio/dashboard`,
 * `/performance`, `/allocation`, ...): keeps the portfolios those members own, or Shared for a
 * former member's (`member-attribution.ts`). Absent, every household portfolio.
 */
const portfolioMemberKeys = memberKeysFilter.transform((keys) => parseMemberFilter(keys));

export const getAggregateHoldingsRequestSchema = z.object({
  query: z.object({ memberKeys: portfolioMemberKeys, timezone: tradeTimeZone }),
});

/** `GET /v1/portfolio/calendar` and `/dividend-income`: every household portfolio, or the member filter's. */
export const getAggregatePortfolioReadRequestSchema = z.object({
  query: z.object({
    memberKeys: portfolioMemberKeys,
  }),
});

/**
 * Realized gains: one portfolio or all of the household's, one calendar year or every year.
 * `memberKeys` narrows either to the portfolios those members own.
 */
export const getRealizedGainsRequestSchema = z.object({
  query: z.object({
    memberKeys: portfolioMemberKeys,
    portfolioId: positiveIntId.optional(),
    timezone: viewerTimeZone.describe("The viewer's IANA time zone for sales and holding periods. Report dates are calendar days at UTC midnight. Without it, trades keep their stored timestamps and years are UTC."),
    year: z.string().regex(/^\d{4}$/, 'Year must be YYYY').transform(Number).optional(),
  }),
});

/**
 * A holding's totals: its trades in one portfolio, or in every portfolio the combined views cover
 * (the household's, less those excluded from the aggregate). `memberKeys` narrows either to the
 * portfolios those members own.
 */
export const getHoldingTotalsRequestSchema = z.object({
  params: z.object({
    financialAssetKey: positiveIntId,
  }),
  query: z.object({
    memberKeys: portfolioMemberKeys,
    portfolioId: positiveIntId.optional(),
  }),
});

export const getPortfolioHoldingLotsRequestSchema = z.object({
  params: z.object({
    financialAssetKey: positiveIntId,
    portfolioId: positiveIntId,
  }),
  query: z.object({ timezone: tradeTimeZone }),
});

export const getPortfolioHistoryStatusRequestSchema = z.object({
  params: z.object({
    portfolioId: z.coerce.number().int().positive(),
  }),
});

/** What redeeming a savings certificate paid, in euros, checked as it is stored; `quantity` is the principal. */
const amountReceived = finiteAmount
  .transform((value) => roundMoney(value))
  .pipe(z.number().positive('Must be greater than zero').max(MAX_PORTFOLIO_AMOUNT));

export const getCertificateRedemptionEstimateRequestSchema = z.object({
  params: z.object({
    portfolioId: positiveIntId,
  }),
  query: z.object({
    assetSymbol: tickerSymbolSchema.describe('The série, such as `CA-SERIE-F`.'),
    quantity: finiteAmount.refine((value) => value > 0, 'Must be greater than zero').describe('The principal to redeem, in euros.'),
    transactionDate: portfolioTradeDate.describe('The day of the redemption, as an ISO date or timestamp.'),
    transactionId: positiveIntId.optional().describe('A recorded redemption to leave out, when estimating it again.'),
  }),
});

export const createPortfolioTransactionRequestSchema = z.object({
  body: z.object({
    amountReceived: amountReceived.optional(),
    assetSymbol: tickerSymbolSchema,
    brokerId: z.number().optional(),
    feeAmount: finiteAmount.optional(),
    feeCurrencyId: positiveIntId.optional(),
    financialTransactionTypeId: positiveIntId,
    notes: z.string().optional(),
    originalCurrencyId: positiveIntId.optional(),
    originalUnitPrice: finiteAmount.optional(),
    quantity: finiteAmount,
    settlementCurrencyId: positiveIntId,
    taxExempt: z.boolean().optional().default(false),
    transactionDate: portfolioTradeDate,
    unitPrice: finiteAmount,
  }),
  params: z.object({
    portfolioId: positiveIntId,
  }),
});

export const updatePortfolioTransactionRequestSchema = z.object({
  body: z.object({
    amountReceived: amountReceived.nullable().optional(),
    brokerId: z.number().nullable().optional(),
    feeAmount: finiteAmount.nullable().optional(),
    feeCurrencyId: positiveIntId.nullable().optional(),
    financialTransactionTypeId: positiveIntId.optional(),
    notes: z.string().nullable().optional(),
    originalCurrencyId: positiveIntId.nullable().optional(),
    originalUnitPrice: finiteAmount.nullable().optional(),
    quantity: finiteAmount.optional(),
    settlementCurrencyId: positiveIntId.optional(),
    transactionDate: portfolioTradeDate.optional(),
    unitPrice: finiteAmount.optional(),
  }),
  params: z.object({
    portfolioId: positiveIntId,
    transactionId: positiveIntId,
  }),
});

export const deletePortfolioTransactionRequestSchema = z.object({
  params: z.object({
    portfolioId: positiveIntId,
    transactionId: positiveIntId,
  }),
});

export const getPortfoliosMetricsRequestSchema = z.object({
  query: z.object({
    fromDate: transactionListDate.describe('Starting date for the metrics, as an ISO date or timestamp.'),
    memberKeys: portfolioMemberKeys,
  }),
});

const periodSchema = z.enum(['1M', '3M', '6M', 'YTD', '1Y', 'ALL']).default('YTD');
// Opt-in summary additions; see DashboardOptions in portfolio-dashboard.service.ts. One or more,
// comma-separated: `include=feeConversion,periodReturns,completeness`. A name this server does not
// know is ignored, not refused: a newer client asks for fields an older server cannot send, and
// must still get the rest of the dashboard.
const dashboardIncludeSchema = z
  .string()
  .max(200)
  .regex(/^\w+(,\w+)*$/)
  .optional()
  .describe('Opt-in summary fields, comma-separated: `completeness`, `feeConversion`, `periodReturns`. Unknown names are ignored.');

/** The dashboard options an `include` query value asks for; names it does not know are ignored. */
export function dashboardOptionsFrom(include: string | undefined): { includeCompleteness: boolean; includeFeeConversion: boolean; includePeriodReturns: boolean } {
  const parts = new Set(include?.split(',') ?? []);
  return { includeCompleteness: parts.has('completeness'), includeFeeConversion: parts.has('feeConversion'), includePeriodReturns: parts.has('periodReturns') };
}

export const getAggregateDashboardRequestSchema = z.object({
  query: z.object({
    include: dashboardIncludeSchema,
    memberKeys: portfolioMemberKeys,
    period: periodSchema.optional(),
    timezone: tradeTimeZone,
  }),
});

export const getPortfolioDashboardRequestSchema = z.object({
  params: z.object({
    portfolioId: positiveIntId,
  }),
  query: z.object({
    include: dashboardIncludeSchema,
    period: periodSchema.optional(),
    timezone: tradeTimeZone,
  }),
});

/**
 * `GET /v1/portfolio/performance`: the household's portfolios over the period. `memberKeys` keeps
 * the portfolios those members own, or Shared for a former member's (`member-attribution.ts`).
 */
export const getAggregatePerformanceRequestSchema = z.object({
  query: z.object({
    memberKeys: portfolioMemberKeys,
    period: periodSchema.optional(),
  }),
});

export const getAggregateAllocationRequestSchema = z.object({
  query: z.object({
    memberKeys: portfolioMemberKeys,
  }),
});

export const getAggregateTopMoversRequestSchema = z.object({
  query: z.object({
    limit: z.string().optional().transform((v) => (v ? boundedLimit({ defaultValue: 5, max: 100 }).parse(v) : 5)),
    memberKeys: portfolioMemberKeys,
    period: periodSchema.optional(),
  }),
});

export const getPortfolioPerformanceRequestSchema = z.object({
  params: z.object({
    portfolioId: positiveIntId,
  }),
  query: z.object({
    period: periodSchema.optional(),
  }),
});

export const getPortfolioAllocationRequestSchema = z.object({
  params: z.object({
    portfolioId: positiveIntId,
  }),
});

export const getPortfolioTopMoversRequestSchema = z.object({
  params: z.object({
    portfolioId: positiveIntId,
  }),
  query: z.object({
    limit: z.string().optional().transform((v) => (v ? boundedLimit({ defaultValue: 5, max: 100 }).parse(v) : 5)),
    period: periodSchema.optional(),
  }),
});

export const getHoldingMarketDataRequestSchema = z.object({
  params: z.object({
    symbol: tickerSymbolSchema,
  }),
});
