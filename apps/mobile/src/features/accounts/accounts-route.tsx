import { type Href, useRouter } from 'expo-router'
import { useMemo, useState } from 'react'

import { useProductRuntime } from '@/components/providers/product-runtime-provider'
import { ApiError } from '@/lib/api/errors'
import { useConfirmedFeature } from '@/lib/server/use-instance'
import { DEFAULT_ACCOUNTS_TIMEFRAME, getAccountsTimeframeScope, type AccountsTimeframe } from '@/features/account-insights/accounts-timeframe'
import { toBalancePoints } from '@/features/account-insights/balance-growth'
import { mapCategorySpending } from '@/features/account-insights/insights-view-model'
import type { MetricsSectionState } from '@/features/account-insights/metrics-stats'
import { summarizeMetrics } from '@/features/account-insights/metrics-summary'
import { useAccountInsights } from '@/features/account-insights/use-account-insights'
import { useAccountsBalanceSeries } from '@/features/account-insights/use-balance-series'
import { effectiveMemberFilter, memberKeysParam, type MemberFilter } from '@/features/household/member-attribution'
import { useHouseholdMembers } from '@/features/household/use-household-members'
import { useHouseholdWriteAccess } from '@/features/household/use-write-access'
import { useToday } from '@/features/net-worth/use-today'
import { mapTransactions } from '@/features/transactions/transactions-view-model'
import { useTransactions } from '@/features/transactions/use-transactions'

import { AccountsScreen, type AccountsInsights, type AccountsViewState, type SectionState } from './accounts-screen'
import { connectBankHref } from '@/features/banking/connect-bank-entry'

import { mapAccounts } from './accounts-view-model'
import { useAccounts } from './use-accounts'
import { useReorderAccounts } from './use-reorder-accounts'

type Resource<T> = { data?: T; isLoading?: boolean; error?: unknown }

function section<T, R>(query: Resource<T>, map: (data: T) => R): SectionState<R> {
  if (query.data !== undefined) return { status: 'loaded', data: map(query.data) }
  if (query.isLoading) return { status: 'loading' }
  return { status: 'error' }
}

export function AccountsRoute() {
  const query = useAccounts()
  // A statement upload needs the server's file storage; without it no import is offered.
  const importAvailable = useConfirmedFeature((features) => features.fileStorage)
  const reorderAccounts = useReorderAccounts()
  const [timeframe, setTimeframe] = useState<AccountsTimeframe>(DEFAULT_ACCOUNTS_TIMEFRAME)
  const { today, refreshToday } = useToday()
  const scope = useMemo(() => getAccountsTimeframeScope(timeframe, today), [timeframe, today])
  const members = useHouseholdMembers()
  const { access } = useHouseholdWriteAccess()
  const [memberChoice, setMemberChoice] = useState<MemberFilter>(null)
  const memberFilter = effectiveMemberFilter(memberChoice, members)
  const insights = useAccountInsights(scope, 6, memberKeysParam(memberFilter))
  const transactionFilters = useMemo(() => ({ fromDate: scope.fromDate, toDate: scope.toDate }), [scope])
  const transactions = useTransactions(transactionFilters)
  // The Balance growth line over the period, summed by the API in one request.
  const balanceSeries = useAccountsBalanceSeries(scope)
  const { signOut } = useProductRuntime()
  const router = useRouter()
  let state: AccountsViewState

  // Only the accounts list gates the page; each insight section loads and fails on its own.
  const insightQueries = [insights.metrics, insights.cashflow, insights.categories, transactions, balanceSeries]
  if (query.isAccessTransition || insightQueries.some((item) => item.isAccessTransition)) state = { status: 'access-transition' }
  else if (query.isLoading) state = { status: 'loading' }
  else if (query.data) {
    const accounts = mapAccounts(query.data)
    const metricsSection = section(insights.metrics, (data) => data)
    const metrics: MetricsSectionState = metricsSection.status === 'loaded' ? {
      status: 'loaded',
      summary: summarizeMetrics(metricsSection.data.metrics),
      completeness: metricsSection.data.completeness,
      currencyCode: metricsSection.data.currencyCode,
      compare: timeframe !== 'ALL',
    } : metricsSection
    const mappedTransactions = section(transactions, (data) => mapTransactions(data))
    const data = {
      accounts,
      currencyCode: query.data.currencyCode,
      totalBalance: query.data.totalBalance,
      completeness: query.data.completeness,
      insights: {
        timeframe,
        metrics,
        categories: section(insights.categories, (data) => mapCategorySpending(data.categorySpending, 6)),
        categoriesCompleteness: insights.categories.data?.completeness,
        categoriesTotal: insights.categories.data?.totalSpending,
        // Each section in the currency its own response names, never the first account's.
        cashflow: section(insights.cashflow, (data) => ({ months: data.cashflow, currency: data.completeness?.currencyCode ?? null })),
        transactions: mappedTransactions,
        balance: section(balanceSeries, (data) => toBalancePoints(data.points)),
        balanceCompleteness: balanceSeries.data?.completeness,
      } satisfies AccountsInsights,
    }
    const refreshing = query.isRefreshing || insightQueries.some((item) => item.isRefreshing)
    state = query.isRefreshFailure || query.isRefreshWaiting
      ? { status: 'refresh-error', data, refreshing }
      : { status: 'loaded', data, refreshing }
  } else if (query.error instanceof ApiError && query.error.code === 'invalid-response') {
    state = { status: 'invalid-response' }
  } else state = { status: 'error' }

  return (
    <AccountsScreen
      memberFilter={{ value: memberFilter, onChange: setMemberChoice }}
      members={members}
      writeAccess={access}
      onConnectBank={() => router.push(connectBankHref('add_account'))}
      onCreateAccount={() => router.push('/accounts/create' as Href)}
      onCreateTransaction={() => router.push('/accounts/transactions/create' as Href)}
      onImportTransactions={importAvailable ? () => router.push((query.data?.accounts.length === 0 ? '/accounts/create?then=import' : '/accounts/transactions/import') as Href) : undefined}
      onEditAccount={(accountId) => router.push({ pathname: '/accounts/[accountId]/edit', params: { accountId: String(accountId) } } as unknown as Href)}
      onLogout={signOut}
      onRefresh={async () => {
        void members.refetch()
        if (refreshToday()) await query.refetch()
        else await Promise.all([query.refetch(), ...insightQueries.map((item) => item.refetch())])
      }}
      onReorderAccounts={async (accountIds) => { await reorderAccounts.mutateAsync(accountIds) }}
      onSelectAccount={(accountId) => router.push({
        pathname: '/accounts/[accountId]',
        params: { accountId: String(accountId) },
      } as unknown as Href)}
      onTimeframeChange={setTimeframe}
      onViewTransactions={() => router.push('/accounts/transactions' as Href)}
      state={state}
      today={today}
    />
  )
}
