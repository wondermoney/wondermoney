import { z } from 'zod'

import type { RawReadEndpoint } from '../../lib/api/client'
import { amountsCompletenessSchema } from '../../lib/api/completeness'
import { readEndpoint, tolerantEnum } from '../../lib/api/runtime-schema'

/**
 * Mirrors web's ReportFilters (components/reports/filters/useReportFilters.ts) and the API's
 * reportFiltersSchema (api/src/validators/reports.ts). fromDate/toDate are ISO datetime strings
 * with offset; every other filter is optional and defaults server-side.
 */
export type ReportFilters = Readonly<{
  fromDate: string
  toDate: string
  accountKeys?: readonly string[]
  categoryKeys?: readonly string[]
  merchantKeys?: readonly string[]
  /** Tag keys; a transaction counts when it carries any of them. */
  tagKeys?: readonly string[]
  currencyKey?: string
  includePending?: boolean
  includeTransfers?: boolean
  /** Members' appuser keys or `shared` (the member filter); the household's when absent. */
  memberKeys?: readonly string[]
  /** IANA time zone the period's days and months are in; the API's default when absent. */
  timezone?: string
  /** Month-comparison only: the month examined (`YYYY-MM`). */
  base?: string
  /** Month-comparison only: the month it is compared against (`YYYY-MM`). */
  compare?: string
}>

function reportQuery(filters: ReportFilters): string {
  const params = new URLSearchParams()
  params.set('fromDate', filters.fromDate)
  params.set('toDate', filters.toDate)
  if (filters.accountKeys?.length) params.set('accountKeys', filters.accountKeys.join(','))
  if (filters.categoryKeys?.length) params.set('categoryKeys', filters.categoryKeys.join(','))
  if (filters.merchantKeys?.length) params.set('merchantKeys', filters.merchantKeys.join(','))
  if (filters.tagKeys?.length) params.set('tagKeys', filters.tagKeys.join(','))
  if (filters.currencyKey !== undefined) params.set('currencyKey', filters.currencyKey)
  if (filters.includePending) params.set('includePending', 'true')
  if (filters.includeTransfers) params.set('includeTransfers', 'true')
  if (filters.memberKeys?.length) params.set('memberKeys', filters.memberKeys.join(','))
  if (filters.timezone) params.set('timezone', filters.timezone)
  if (filters.base) params.set('base', filters.base)
  if (filters.compare) params.set('compare', filters.compare)
  return params.toString()
}

const reportFiltersEchoSchema = z.object({
  accountKeys: z.array(z.string()).optional(),
  categoryKeys: z.array(z.string()).optional(),
  currencyKey: z.string().optional(),
  fromDate: z.string().optional(),
  includePending: z.boolean().optional(),
  includeTransfers: z.boolean().optional(),
  merchantKeys: z.array(z.string()).optional(),
  tagKeys: z.array(z.string()).optional(),
  toDate: z.string().optional(),
})

/**
 * `completeness` names the currency the amounts are in and counts the rows left out of the totals
 * for want of an exchange rate. The spending, cash flow, month comparison, flow and budget reports
 * send it. Net worth history and portfolio performance name their currency in `currencyCode`
 * instead; older APIs do not. Read either through `reportCurrencyCode`.
 */
function reportResponseSchema<T extends z.ZodTypeAny>(dataSchema: T) {
  return z.object({
    data: dataSchema,
    generatedAt: z.string(),
    filters: reportFiltersEchoSchema,
    completeness: amountsCompletenessSchema.optional(),
    currencyCode: z.string().optional(),
  })
}

/** One of a period's `totals`, rounded once from the amounts themselves. Older APIs do not send them. */
const reportAmount = z.number().finite()

export const spendingByCategoryRowSchema = z.object({
  categoryKey: z.string(),
  parentKey: z.string().nullable(),
  name: z.string(),
  color: z.string(),
  totalAmount: z.number().finite(),
  /** `totalAmount` before rounding, to add categories up from. Older APIs do not send it. */
  exactAmount: z.number().finite().optional(),
  transactionCount: z.number().int().nonnegative(),
  percentOfTotal: z.number().finite(),
})

const spendingByCategoryResponseSchema = reportResponseSchema(z.array(spendingByCategoryRowSchema))
  .extend({ totals: z.object({ totalAmount: reportAmount }).optional() })
export type SpendingByCategoryRow = z.infer<typeof spendingByCategoryRowSchema>

export const cashflowPointSchema = z.object({
  month: z.string(),
  income: z.number().finite(),
  expenses: z.number().finite(),
  net: z.number().finite(),
  /** `net` before rounding, to average months from. Older APIs do not send it. */
  exactNet: z.number().finite().optional(),
  // `(income - expenses) / income`; null when the month has no income.
  savingsRate: z.number().finite().nullish(),
})

const cashflowResponseSchema = reportResponseSchema(z.array(cashflowPointSchema))
  .extend({
    // Keep the server's calendar and scope so the review can check the selected filters.
    filters: reportFiltersEchoSchema.extend({
      memberKeys: z.array(z.string()).optional(),
      timezone: z.string().optional(),
    }),
    totals: z.object({ income: reportAmount, expenses: reportAmount, net: reportAmount }).optional(),
  })
export type CashflowPoint = z.infer<typeof cashflowPointSchema>

const sankeyNodeSchema = z.object({
  id: z.string(),
  label: z.string(),
  // Only 'income' changes how a node is used; a kind this build doesn't know reads as 'unknown'.
  kind: tolerantEnum(['income', 'expense', 'account'], 'unknown'),
  /** On a category: whether it is built in; an older server sends none. */
  isSystemCategory: z.boolean().optional(),
  color: z.string().optional(),
  value: z.number().finite().optional(),
})

const sankeyLinkSchema = z.object({
  source: z.string(),
  target: z.string(),
  value: z.number().finite(),
})

export const sankeyDataSchema = z.object({
  nodes: z.array(sankeyNodeSchema),
  links: z.array(sankeyLinkSchema),
})

const sankeyResponseSchema = reportResponseSchema(sankeyDataSchema)
  .extend({ totals: z.object({ income: reportAmount, expenses: reportAmount }).optional() })
export type SankeyData = z.infer<typeof sankeyDataSchema>

export const reportNetWorthPointSchema = z.object({
  date: z.string(),
  /** False when the amounts leave out something that could not be valued; older APIs send complete months only. */
  isComplete: z.boolean().optional(),
  netWorth: z.number().finite(),
  breakdown: z.object({
    assets: z.number().finite(),
    liabilities: z.number().finite(),
  }),
  /** The totals of `breakdown` of which nothing is known (`assets`, `liabilities`), each sent as 0; older APIs send none. */
  unknownTotals: z.array(z.string()).optional().catch(undefined),
})

const netWorthHistoryReportResponseSchema = reportResponseSchema(z.array(reportNetWorthPointSchema))
export type ReportNetWorthPoint = z.infer<typeof reportNetWorthPointSchema>

export const budgetVsActualRowSchema = z.object({
  categoryKey: z.string(),
  name: z.string(),
  color: z.string(),
  budgeted: z.number().finite(),
  actual: z.number().finite(),
  variance: z.number().finite(),
  percentUsed: z.number().finite(),
})

// The report names the currency its amounts are in: the budget's, which need not be the viewer's.
export const budgetVsActualResponseSchema = reportResponseSchema(z.array(budgetVsActualRowSchema))
export type BudgetVsActualRow = z.infer<typeof budgetVsActualRowSchema>

/**
 * One household portfolio over the period, every amount in the appuser currency. A value the API
 * cannot know (no snapshot, or a trade or dividend with no exchange rate) is null, and so is anything
 * derived from it: change = endValue - startValue - netContributions.
 *
 * The time- and money-weighted returns are percentage points (10 = +10%); null when they cannot be
 * measured. The money-weighted one is yearly when `moneyWeightedReturnAnnualized`, otherwise over
 * the period itself. All four are optional: older APIs do not send them.
 */
export const portfolioPerformanceReportRowSchema = z.object({
  portfolioKey: z.string(),
  name: z.string(),
  currency: z.string(),
  startValue: z.number().finite().nullable(),
  netContributions: z.number().finite().nullable(),
  change: z.number().finite().nullable(),
  changePercent: z.number().finite().nullable(),
  dividends: z.number().finite().nullable(),
  endValue: z.number().finite().nullable(),
  timeWeightedReturn: z.number().finite().nullable().optional(),
  moneyWeightedReturn: z.number().finite().nullable().optional(),
  moneyWeightedReturnAnnualized: z.boolean().optional(),
  /** Days in the period with no snapshot, whose value was carried over from the day before. */
  missingSnapshotDates: z.array(z.string()).optional(),
  /**
   * False when a holding has no current price: the live end value leaves it out, and the change
   * and both returns are null. Older APIs do not send it.
   */
  isComplete: z.boolean().optional(),
})

/** Every portfolio as one, added up before rounding. Older APIs do not send it. */
const portfolioPerformanceTotalsSchema = z.object({
  startValue: reportAmount.nullable(),
  /** Null when any portfolio's is unknown, as for every total here: a partial sum would mislead. */
  netContributions: reportAmount.nullable(),
  change: reportAmount.nullable(),
  changePercent: z.number().finite().nullable(),
  dividends: reportAmount.nullable(),
  /** Null too when a portfolio's end value leaves out a holding with no current price. */
  endValue: reportAmount.nullable(),
  /** False when any portfolio's end value leaves out a holding with no current price. */
  isComplete: z.boolean(),
})
export type PortfolioPerformanceTotals = Readonly<z.infer<typeof portfolioPerformanceTotalsSchema>>

const portfolioPerformanceReportResponseSchema = reportResponseSchema(z.array(portfolioPerformanceReportRowSchema))
  .extend({ totals: portfolioPerformanceTotalsSchema.optional() })
export type PortfolioPerformanceReportRow = z.infer<typeof portfolioPerformanceReportRowSchema>

/** One month's totals in the month-comparison report. */
export const monthComparisonTotalsSchema = z.object({
  month: z.string(),
  income: z.number().finite(),
  expenses: z.number().finite(),
  net: z.number().finite(),
  savingsRate: z.number().finite().nullable(),
})
export type MonthComparisonTotals = z.infer<typeof monthComparisonTotalsSchema>

/** One category's spending in both months, with the change between them. */
export const monthComparisonCategoryRowSchema = z.object({
  categoryKey: z.string(),
  name: z.string(),
  color: z.string(),
  base: z.number().finite(),
  compare: z.number().finite(),
  delta: z.number().finite(),
  deltaPct: z.number().finite().nullable(),
})
export type MonthComparisonCategoryRow = z.infer<typeof monthComparisonCategoryRowSchema>

export const monthComparisonDataSchema = z.object({
  base: monthComparisonTotalsSchema,
  compare: monthComparisonTotalsSchema,
  categories: z.array(monthComparisonCategoryRowSchema),
})
export type MonthComparisonData = z.infer<typeof monthComparisonDataSchema>

const monthComparisonResponseSchema = reportResponseSchema(monthComparisonDataSchema)

const spendingVsNormalResponseSchema = reportResponseSchema(z.object({
  month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/),
  rows: z.array(z.object({
    categoryKey: z.string(),
    parentKey: z.string().nullable(),
    name: z.string(),
    total: reportAmount,
    normal: reportAmount.nullable(),
    ratio: reportAmount.nullable(),
  })),
}))

export type SpendingVsNormalResponse = z.infer<typeof spendingVsNormalResponseSchema>

export function createSpendingVsNormalEndpoint(filters: ReportFilters, month: string) {
  // The server resolves this calendar month in the viewer's time zone.
  const params = new URLSearchParams(reportQuery(filters))
  for (const key of ['fromDate', 'toDate', 'base', 'compare']) params.delete(key)
  params.set('month', month)
  return readEndpoint({
    method: 'GET',
    path: `/v1/reports/spending-vs-normal?${params}`,
    schema: spendingVsNormalResponseSchema,
  })
}

export function createSpendingByCategoryEndpoint(filters: ReportFilters) {
  return readEndpoint({
    method: 'GET',
    path: `/v1/reports/spending-by-category?${reportQuery(filters)}`,
    schema: spendingByCategoryResponseSchema,
  })
}

export function createCashflowEndpoint(filters: ReportFilters) {
  return readEndpoint({
    method: 'GET',
    path: `/v1/reports/cashflow?${reportQuery(filters)}`,
    schema: cashflowResponseSchema,
  })
}

export function createMonthComparisonEndpoint(filters: ReportFilters) {
  return readEndpoint({
    method: 'GET',
    path: `/v1/reports/month-comparison?${reportQuery(filters)}`,
    schema: monthComparisonResponseSchema,
  })
}

export function createSankeyEndpoint(filters: ReportFilters) {
  return readEndpoint({
    method: 'GET',
    path: `/v1/reports/sankey?${reportQuery(filters)}`,
    schema: sankeyResponseSchema,
  })
}

/** Asks for the months known only in part too, which the server leaves out for a client that doesn't mark them. */
export function createNetWorthHistoryReportEndpoint(filters: ReportFilters) {
  return readEndpoint({
    method: 'GET',
    path: `/v1/reports/net-worth-history?${reportQuery(filters)}&includeIncomplete=true`,
    schema: netWorthHistoryReportResponseSchema,
  })
}

export function createBudgetVsActualEndpoint(filters: ReportFilters) {
  return readEndpoint({
    method: 'GET',
    path: `/v1/reports/budget-vs-actual?${reportQuery(filters)}`,
    schema: budgetVsActualResponseSchema,
  })
}

/**
 * The portfolio report covers every household portfolio over the period: account, category,
 * merchant and transaction filters don't apply to it, so they are not sent (and changing them
 * does not refetch it). The member filter does: it narrows the report to the portfolios that
 * member owns, or to Shared (a former member's), as web's report.
 */
export function portfolioPerformanceFilters(filters: ReportFilters): ReportFilters {
  return {
    fromDate: filters.fromDate,
    toDate: filters.toDate,
    ...(filters.memberKeys?.length ? { memberKeys: filters.memberKeys } : {}),
  }
}

export function createPortfolioPerformanceReportEndpoint(filters: ReportFilters) {
  return readEndpoint({
    method: 'GET',
    path: `/v1/reports/portfolio-performance?${reportQuery(portfolioPerformanceFilters(filters))}`,
    schema: portfolioPerformanceReportResponseSchema,
  })
}

export type ReportSlug = 'spending-by-category' | 'cashflow' | 'month-comparison' | 'sankey' | 'net-worth-history' | 'budget-vs-actual' | 'portfolio-performance'

/** Mirrors the API's dedicated `<report>.csv` routes (api/src/routes/v1/reports.ts) — same filter
 * query params, server-generated CSV body. Not a schema-validated JSON endpoint, so it's built for
 * apiClient.readRaw rather than .read. */
export function createReportCsvEndpoint(slug: ReportSlug, filters: ReportFilters): RawReadEndpoint {
  const scoped = slug === 'portfolio-performance' ? portfolioPerformanceFilters(filters) : filters
  return { method: 'GET', path: `/v1/reports/${slug}.csv?${reportQuery(scoped)}` }
}
