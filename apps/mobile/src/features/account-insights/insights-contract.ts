import { z } from 'zod'

import { amountsCompletenessSchema } from '@/lib/api/completeness'
import { readEndpoint, tolerantEnum } from '@/lib/api/runtime-schema'
import { deviceTimeZone } from '@/lib/dates/transaction-date'

const money = z.number().finite().nullish()
const count = z.number().int().nonnegative().nullish()
const deltaCount = z.number().int().nullish()
const currencyCode = z.string().regex(/^[A-Z]{3}$/)

export const accountMetricSchema = z.object({
  accountKey: z.number().int().positive(),
  accountName: z.string().max(255).nullish(),
  currencyCode: currencyCode.nullish(),
  type: tolerantEnum(['inflow', 'outflow'], 'unknown'),
  inflowCurrentPeriod: money,
  inflowPastPeriod: money,
  inflowDelta: money,
  inflowDeltaPercentage: money,
  outflowCurrentPeriod: money,
  outflowPastPeriod: money,
  outflowDelta: money,
  outflowDeltaPercentage: money,
  transactionCountCurrentPeriod: count,
  transactionCountPastPeriod: count,
  transactionCountDelta: deltaCount,
  transactionCountDeltaPercentage: money,
})

export const metricsResponseSchema = z.object({
  completeness: amountsCompletenessSchema.optional(),
  currencyCode: currencyCode.optional(),
  metrics: z.array(accountMetricSchema),
})
export const cashflowResponseSchema = z.object({ cashflow: z.array(z.object({
  amount: z.number().finite(),
  date: z.iso.datetime(),
  // Older APIs send only the net; the summary is hidden when they are absent.
  expenses: money,
  income: money,
  savingsRate: money,
})),
// Names the currency the months are summed in, the viewer's own; absent from an older API.
completeness: amountsCompletenessSchema.optional(),
// How the rows are grouped. A server from before daily rows sends none and answers by month.
groupBy: z.enum(['day', 'month']).optional().catch(undefined) })

const categoryShape = {
  amount: z.number().finite(),
  bgColor: z.string().max(100).nullish(),
  categoryKey: z.union([z.literal(-1), z.number().int().positive()]),
  currency: currencyCode.nullish(),
  icon: z.string().max(255).nullish(),
  isSystemCategory: z.boolean(),
  name: z.string().min(1).max(255),
  numTransactions: z.number().int().nonnegative(),
  textColor: z.string().max(100).nullish(),
} as const
const childCategorySchema = z.object(categoryShape)
export const categorySpendingSchema = z.object({
  ...categoryShape,
  childCategories: z.array(childCategorySchema),
})
// A transaction with no exchange rate to the viewer's currency is left out and counted in `completeness`.
// `totalSpending` is the period's spending over every category, those past `limit` included: what a
// category's share is of. A server older than the field sends none.
export const categorySpendingResponseSchema = z.object({ categorySpending: z.array(categorySpendingSchema), completeness: amountsCompletenessSchema.optional(), totalSpending: z.number().finite().nonnegative().optional() })

/**
 * A balance chart's line (`GET /v1/account/balance-series` and one account's): one point per day of
 * the viewer's calendar, in the viewer's currency, today on the accounts list's balances.
 * `completeness` counts the accounts no exchange rate converts, which the line leaves out.
 */
export const balanceSeriesResponseSchema = z.object({
  currencyCode,
  points: z.array(z.object({ date: z.iso.date(), balance: z.number().finite(), dailyAmount: z.number().finite() })),
  completeness: z.object({
    currencyCode,
    isComplete: z.boolean(),
    partialDays: z.boolean().optional(),
    unconvertedAccounts: z.number().int().nonnegative(),
    unconvertedCurrencies: z.array(z.string()),
  }),
})
export type BalanceSeriesDto = z.infer<typeof balanceSeriesResponseSchema>
export type BalanceSeriesCompleteness = BalanceSeriesDto['completeness']

export type InsightPeriod = 'month' | '30-days' | '90-days'
export type AccountMetricDto = z.infer<typeof accountMetricSchema>
export type CashflowDto = z.infer<typeof cashflowResponseSchema>['cashflow'][number]
export type CategorySpendingDto = z.infer<typeof categorySpendingSchema>

/** `fromDate` is absent for web's "All Time": the API then reads from the first transaction. */
export type DateScope = Readonly<{ fromDate?: string; toDate: string; /** The calendar the period was counted in; absent, the device's. */ timeZone?: string }>
/**
 * The period's query. A dated period goes with the device's time zone, so the API counts a bank
 * booking (a date with no time) on the calendar day it falls on for this viewer.
 */
const dateQuery = (scope: DateScope, includeTo = true, timeZone = scope.timeZone ?? deviceTimeZone()) => {
  const values: string[] = []
  if (scope.fromDate) values.push(`fromDate=${Date.parse(scope.fromDate)}`)
  if (includeTo) values.push(`toDate=${Date.parse(scope.toDate)}`)
  if (values.length > 0 && timeZone) values.push(`timezone=${encodeURIComponent(timeZone)}`)
  return values.join('&')
}
const withQuery = (path: string, query: string) => (query ? `${path}?${query}` : path)
/** The member filter (`memberKeys`), which the cash flow and spending endpoints take; absent is everyone. */
const memberQuery = (memberKeys?: string) => (memberKeys ? `memberKeys=${encodeURIComponent(memberKeys)}` : '')
const joinQuery = (...parts: string[]) => parts.filter(Boolean).join('&')

export const createAggregateMetricsEndpoint = (scope: DateScope) => readEndpoint({ method: 'GET', path: withQuery('/v1/account/metrics', dateQuery(scope)), schema: metricsResponseSchema })
/** Without `fromDate` the API uses its own default period, as web's account page does. */
export const createAccountMetricsEndpoint = (accountId: number, fromDate?: string) => readEndpoint({ method: 'GET', path: withQuery(`/v1/account/${accountId}/metrics`, fromDate ? dateQuery({ fromDate, toDate: fromDate }, false) : ''), schema: metricsResponseSchema })
/**
 * The balance chart's line over a period, the household's or one account's. The device's time zone
 * goes even without a period, so "All time" is cut into the viewer's days too.
 */
export const createBalanceSeriesEndpoint = (scope: Readonly<{ fromDate?: string; toDate?: string }>, accountId?: number, timeZone = deviceTimeZone()) => {
  const query = joinQuery(
    scope.fromDate ? `fromDate=${Date.parse(scope.fromDate)}` : '',
    scope.toDate ? `toDate=${Date.parse(scope.toDate)}` : '',
    timeZone ? `timezone=${encodeURIComponent(timeZone)}` : '',
  )
  return readEndpoint({ method: 'GET', path: withQuery(accountId === undefined ? '/v1/account/balance-series' : `/v1/account/${accountId}/balance-series`, query), schema: balanceSeriesResponseSchema })
}
/** By month, or with `groupBy` one row per day with a transaction (check the response's `groupBy`). */
export const createCashflowEndpoint = (scope: DateScope, memberKeys?: string, groupBy?: 'day') => readEndpoint({ method: 'GET', path: withQuery('/v1/account/cashflow', joinQuery(dateQuery(scope), groupBy ? `groupBy=${groupBy}` : '', memberQuery(memberKeys))), schema: cashflowResponseSchema })
export const createCategorySpendingEndpoint = (scope: DateScope, limit: number, memberKeys?: string) => readEndpoint({ method: 'GET', path: `/v1/account/transaction/category-spending?${joinQuery(dateQuery(scope), `limit=${limit}`, memberQuery(memberKeys))}`, schema: categorySpendingResponseSchema })
