import type { DateScope } from './insights-contract'

const scopeKey = (scope: DateScope) => [scope.fromDate ?? 'all', scope.toDate, ...(scope.timeZone ? [scope.timeZone] : [])] as const
export const aggregateMetricsKey = (epoch: number, scope: DateScope) => ['account-insights', epoch, 'metrics', ...scopeKey(scope)] as const
export const accountMetricsKey = (epoch: number, accountId: number, fromDate?: string) => ['account-insights', epoch, 'account', accountId, 'metrics', fromDate ?? 'default'] as const
/** A member-filtered query (`memberKeys`) adds the member at the end; the household's keys are unchanged. */
const memberKey = (memberKeys?: string) => (memberKeys ? [memberKeys] : [])
export const cashflowKey = (epoch: number, scope: DateScope, memberKeys?: string) => ['account-insights', epoch, 'cashflow', ...scopeKey(scope), ...memberKey(memberKeys)] as const
/** By day, under the cash flow's own key, so whatever refreshes the months refreshes the days. */
export const dailyCashflowKey = (epoch: number, scope: DateScope, memberKeys?: string) => ['account-insights', epoch, 'cashflow', 'day', ...scopeKey(scope), ...memberKey(memberKeys)] as const
export const categorySpendingKey = (epoch: number, scope: DateScope, limit: number, memberKeys?: string) => ['account-insights', epoch, 'category-spending', ...scopeKey(scope), limit, ...memberKey(memberKeys)] as const
/** The balance chart's line: the household's over a period, or one account's from a fixed start. */
export const balanceSeriesKey = (epoch: number, scope: DateScope) => ['account-insights', epoch, 'balance-series', ...scopeKey(scope)] as const
export const accountBalanceSeriesKey = (epoch: number, accountId: number, fromDate: string) => ['account-insights', epoch, 'account', accountId, 'balance-series', fromDate] as const
