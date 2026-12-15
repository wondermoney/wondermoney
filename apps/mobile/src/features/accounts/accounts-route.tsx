import { type Href, useRouter } from 'expo-router'
import { useMemo, useState } from 'react'

import { useProductRuntime } from '@/components/providers/product-runtime-provider'
import { ApiError } from '@/lib/api/errors'
import { useConfirmedFeature } from '@/lib/server/use-instance'
import { DEFAULT_ACCOUNTS_TIMEFRAME, getAccountsTimeframeScope, type AccountsTimeframe } from '@/features/account-insights/accounts-timeframe'
import { buildBalanceSeries, type BalanceAccount, type BalancePoint } from '@/features/account-insights/balance-growth'
import { mapCashflow, mapCategorySpending } from '@/features/account-insights/insights-view-model'
import type { MetricsSectionState } from '@/features/account-insights/metrics-stats'
import { summarizeMetrics } from '@/features/account-insights/metrics-summary'
import { useAccountInsights } from '@/features/account-insights/use-account-insights'
import { useAccountsBalanceChartLedger } from '@/features/account-insights/use-balance-chart-ledger'
import { useHouseholdMembers } from '@/features/household/use-household-members'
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

/**
 * The Balance growth line, once every page of the period is in (or paging stopped short). Every
 * account counts at every point, one with no row in the period at its balance. When paging
 * stopped short the newest rows are in, and the line starts at the oldest of them rather than
 * drawing a guessed flat stretch back to the period start.
 */
function balanceSection(
  ledger: ReturnType<typeof useAccountsBalanceChartLedger>,
  accounts: readonly BalanceAccount[],
  fromDate: string | undefined,
): SectionState<readonly BalancePoint[]> {
  if (ledger.complete && ledger.data) {
    return { status: 'loaded', data: buildBalanceSeries(mapTransactions(ledger.data), { accounts, fromDate: ledger.truncated ? undefined : fromDate }) }
  }
  if (ledger.isError) return { status: 'error' }
  return { status: 'loading' }
}

export function AccountsRoute() {
  const query = useAccounts()
  // A statement upload needs the server's file storage; without it no import is offered.
  const importAvailable = useConfirmedFeature((features) => features.fileStorage)
  const reorderAccounts = useReorderAccounts()
  const [timeframe, setTimeframe] = useState<AccountsTimeframe>(DEFAULT_ACCOUNTS_TIMEFRAME)
  // Memoized per timeframe: the scope's `now` is part of every query key.
  const scope = useMemo(() => getAccountsTimeframeScope(timeframe), [timeframe])
  const insights = useAccountInsights(scope, 6)
  const transactionFilters = useMemo(() => ({ fromDate: scope.fromDate, toDate: scope.toDate }), [scope])
  const transactions = useTransactions(transactionFilters)
  // The Balance growth chart's own rows: every row of the period, not the list's first page.
  const chartLedger = useAccountsBalanceChartLedger(scope)
  const { signOut } = useProductRuntime()
  const members = useHouseholdMembers()
  const router = useRouter()
  let state: AccountsViewState

  // Only the accounts list gates the page; each insight section loads and fails on its own.
  const insightQueries = [insights.metrics, insights.cashflow, insights.categories, transactions, chartLedger]
  if (query.isAccessTransition || insightQueries.some((item) => item.isAccessTransition)) state = { status: 'access-transition' }
  else if (query.isLoading) state = { status: 'loading' }
  else if (query.data) {
    const accounts = mapAccounts(query.data)
    const metricsSection = section(insights.metrics, (data) => summarizeMetrics(data.metrics))
    const metrics: MetricsSectionState = metricsSection.status === 'loaded' ? { status: 'loaded', summary: metricsSection.data } : metricsSection
    const currency = accounts[0]?.primaryCurrencyCode ?? null
    const mappedTransactions = section(transactions, (data) => mapTransactions(data))
    const data = {
      accounts,
      insights: {
        timeframe,
        metrics,
        categories: section(insights.categories, (data) => mapCategorySpending(data.categorySpending, 6)),
        categoriesCompleteness: insights.categories.data?.completeness,
        categoriesTotal: insights.categories.data?.totalSpending,
        cashflow: section(insights.cashflow, (data) => mapCashflow(data.cashflow, currency)),
        transactions: mappedTransactions,
        balance: balanceSection(chartLedger, accounts, scope.fromDate),
      } satisfies AccountsInsights,
    }
    const refreshing = query.isRefreshing || insightQueries.some((item) => item.isRefreshing)
    state = query.isRefreshFailure
      ? { status: 'refresh-error', data, refreshing }
      : { status: 'loaded', data, refreshing }
  } else if (query.error instanceof ApiError && query.error.code === 'invalid-response') {
    state = { status: 'invalid-response' }
  } else state = { status: 'error' }

  return (
    <AccountsScreen
      members={members}
      onConnectBank={() => router.push(connectBankHref('add_account'))}
      onCreateAccount={() => router.push('/accounts/create' as Href)}
      onCreateTransaction={() => router.push('/accounts/transactions/create' as Href)}
      onImportTransactions={importAvailable ? () => router.push((query.data?.accounts.length === 0 ? '/accounts/create?then=import' : '/accounts/transactions/import') as Href) : undefined}
      onEditAccount={(accountId) => router.push({ pathname: '/accounts/[accountId]/edit', params: { accountId: String(accountId) } } as unknown as Href)}
      onLogout={signOut}
      onRefresh={async () => { await Promise.all([query.refetch(), ...insightQueries.map((item) => item.refetch())]) }}
      onReorderAccounts={async (accountIds) => { await reorderAccounts.mutateAsync(accountIds) }}
      onSelectAccount={(accountId) => router.push({
        pathname: '/accounts/[accountId]',
        params: { accountId: String(accountId) },
      } as unknown as Href)}
      onTimeframeChange={setTimeframe}
      onViewTransactions={() => router.push('/accounts/transactions' as Href)}
      state={state}
    />
  )
}
