import { firstShortfall } from '@wondermoney/shared/account-shortfall'
import { type Href, useIsFocused, useLocalSearchParams, useRouter } from 'expo-router'

import { useProductRuntime } from '@/components/providers/product-runtime-provider'
import { useHouseholdMembers } from '@/features/household/use-household-members'
import { useHouseholdWriteAccess } from '@/features/household/use-write-access'
import { useProfileDemoFlag } from '@/features/navigation/demo-banner'
import { useAiHiddenPreference } from '@/features/preferences/use-ai-hidden'
import { ApiError } from '@/lib/api/errors'
import { useConfirmedFeature } from '@/lib/server/use-instance'
import { toBalancePoints } from '@/features/account-insights/balance-growth'
import { useAccountBalanceSeries } from '@/features/account-insights/use-balance-series'
import { summarizeMetrics } from '@/features/account-insights/metrics-summary'
import { useAccountMetrics } from '@/features/account-insights/use-account-metrics'
import type { RecentTransactionsSectionState } from '@/features/transactions/recent-transactions-section'
import { mapRecentTransactions } from '@/features/transactions/recent-transactions-view-model'
import { transactionHref } from '@/features/transactions/transactions-link'
import { useRecentTransactions } from '@/features/transactions/use-recent-transactions'
import type { InstallmentPlansSectionState } from '@/features/installments/installment-plans-section'
import { useInstallmentCommitments, useInstallmentPlans, useInstallmentSuggestions } from '@/features/installments/use-installment-plans'
import { connectBankHref } from '@/features/banking/connect-bank-entry'

import { AccountDetailScreen, type AccountDetailData, type AccountDetailViewState } from './account-detail-screen'
import { mapAccountDetail } from './account-detail-view-model'
import { parseAccountId } from './accounts-contract'
import { useAccount } from './use-account'
import { useAccountForecast } from './use-account-forecast'
import { useAccountHoldsPortfolio } from './use-account-holds-portfolio'
import { useAccountRecalculation } from './use-account-recalculation'
import { useCreditCardStatements } from './use-credit-card-statements'

function creditCardStatementState(
  creditCard: NonNullable<ReturnType<typeof mapAccountDetail>['creditCard']> | null,
  statements: ReturnType<typeof useCreditCardStatements>,
): AccountDetailData['creditCardStatement'] {
  if (!creditCard) return undefined
  if (statements.data) {
    const list = statements.data.statements
    const current = list.find((statement) => statement.isCurrent) ?? list[list.length - 1]
    const refresh = { stale: statements.isRefreshFailure, refreshing: statements.isRefreshing }
    return current
      ? { status: 'loaded', statement: current, statements: list, creditLimit: creditCard.creditLimit ?? null, ...refresh }
      : { status: 'empty', ...refresh }
  }
  if (statements.error && statements.error instanceof ApiError && statements.error.code === 'invalid-response') return { status: 'invalid-response' }
  if (statements.error) return { status: 'error' }
  return { status: 'loading' }
}

function sectionState<Value, Data>(query: { data?: Value; isLoading: boolean }, read: (value: Value) => Data) {
  if (query.data !== undefined) return { status: 'loaded' as const, data: read(query.data) }
  return query.isLoading ? { status: 'loading' as const } : { status: 'error' as const }
}

export function AccountDetailRoute() {
  const focused = useIsFocused()
  const params = useLocalSearchParams<{ accountId?: string | string[] }>()
  const accountId = parseAccountId(params.accountId)
  const query = useAccount(accountId)
  // A statement upload needs the server's file storage; without it no import is offered.
  const importAvailable = useConfirmedFeature((features) => features.fileStorage)
  const readsPdf = useConfirmedFeature((features) => Boolean(features.statementImport))
  const aiHidden = useAiHiddenPreference()
  const enableBanking = useConfirmedFeature((features) => features.bankSyncProviders?.includes('enable_banking') ?? true)
  const { roleConfirmed, viewerRole } = useHouseholdMembers()
  const { access } = useHouseholdWriteAccess()
  const demo = useProfileDemoFlag()
  const bankReviewAvailable = useConfirmedFeature((features) => features.bankSync && features.bankSyncProviders?.includes('enable_banking'))
  const simplefin = useConfirmedFeature((features) => features.bankSyncProviders?.includes('simplefin'))
  const bankHref = enableBanking ? connectBankHref('add_account') : simplefin ? '/more/banking/simplefin/connect' as Href : null
  // No fromDate, as web's account page: the API's default period and its
  // comparison. (A fresh `new Date()` here would also churn the query key.)
  const metrics = useAccountMetrics(accountId)
  const recent = useRecentTransactions(accountId)
  // Only an open manual account with no transaction of its own asks whether a portfolio holds it.
  const openingBalanceOnly = recent.data?.transactions !== undefined
    && mapRecentTransactions(recent.data.transactions).every((row) => row.kind === 'synthetic-initial-balance')
  const holdsPortfolio = useAccountHoldsPortfolio(
    accountId,
    query.data?.account.source === 'manual' && query.data.account.closed !== true && openingBalanceOnly,
  )
  // The projected low point and the recurring payments still to come.
  const forecast = useAccountForecast(accountId)
  // The Balance growth line over its window, summed by the API in one request, as on web.
  const balanceSeries = useAccountBalanceSeries(accountId)
  const recalculation = useAccountRecalculation()
  const creditCard = query.data?.account.creditCard ?? null
  const statements = useCreditCardStatements(accountId, Boolean(creditCard))
  // Installment purchases belong to cards; another account costs no request.
  const installmentPlans = useInstallmentPlans(accountId, Boolean(creditCard))
  const installmentCommitments = useInstallmentCommitments(accountId, Boolean(creditCard))
  const installmentSuggestions = useInstallmentSuggestions(accountId, Boolean(creditCard))
  const router = useRouter()
  const { signOut } = useProductRuntime()
  let state: AccountDetailViewState

  if (query.isInvalidId) state = { status: 'invalid-id' }
  else if (query.isAccessTransition || metrics.isAccessTransition || balanceSeries.isAccessTransition || forecast.isAccessTransition) state = { status: 'access-transition' }
  else if (query.isLoading) state = { status: 'loading' }
  else if (query.data) {
    const forecastSeries = forecast.data?.accounts.find((series) => series.accountKey === accountId) ?? null
    // A view-only member can inspect the same rows. Never promote cached data after a failed read.
    const shortfall = forecastSeries && forecast.data && !forecast.isRefreshFailure && !query.isRefreshFailure
      ? firstShortfall(query.data.account, forecast.data, forecastSeries)
      : null
    const data: AccountDetailData = {
      ...mapAccountDetail(query.data.account),
      metrics: metrics.data
        ? { status: 'loaded', summary: summarizeMetrics(metrics.data.metrics), completeness: metrics.data.completeness, currencyCode: metrics.data.currencyCode }
        : metrics.isLoading ? { status: 'loading' } : { status: 'error' },
      balance: balanceSeries.data
        ? { status: 'loaded', data: toBalancePoints(balanceSeries.data.points) }
        : balanceSeries.isLoading ? { status: 'loading' } : { status: 'error' },
      balanceCurrencyCode: balanceSeries.data?.currencyCode,
      balanceCompleteness: balanceSeries.data?.completeness,
      balanceStale: balanceSeries.isRefreshFailure,
      forecast: forecastSeries
        ? { status: 'loaded', series: forecastSeries, shortfall, stale: forecast.isRefreshFailure }
        : forecast.isLoading ? { status: 'loading' } : forecast.data ? { status: 'unavailable' } : { status: 'error' },
      creditCardStatement: creditCardStatementState(creditCard, statements),
      installmentPlans: creditCard ? {
        commitment: sectionState(installmentCommitments, (value) => value.commitments.find((row) => row.accountKey === accountId) ?? null),
        plans: sectionState(installmentPlans, (value) => value.installmentPlans),
        suggestions: sectionState(installmentSuggestions, (value) => value.suggestions),
      } satisfies InstallmentPlansSectionState : undefined,
    }
    state = query.isRefreshFailure ? { status: 'refresh-error', data } : { status: 'loaded', data }
  } else if (query.isNotFound) state = { status: 'not-found' }
  else if ([query.error].some((error) => error instanceof ApiError && error.code === 'invalid-response')) {
    state = { status: 'invalid-response' }
  } else state = { status: 'error' }

  // The recent-transactions section loads independently: its failure never removes the
  // verified account header, and unsafe rows are suppressed on invalid/404/access.
  let recentTransactions: RecentTransactionsSectionState
  if (recent.isLoading) recentTransactions = { status: 'loading' }
  else if (recent.data) {
    recentTransactions = { status: 'loaded', rows: mapRecentTransactions(recent.data.transactions), stale: recent.isRefreshFailure }
  } else if (recent.error instanceof ApiError && recent.error.code === 'invalid-response') {
    recentTransactions = { status: 'invalid-response' }
  } else recentTransactions = { status: 'error' }

  return (
    <AccountDetailScreen
      measureEmptyActions={focused && demo === false && roleConfirmed &&
        (viewerRole === 'owner' || viewerRole === 'admin' || viewerRole === 'member')}
      state={state}
      recentTransactions={recentTransactions}
       onBack={() => { if (router.canGoBack()) router.back(); else router.replace('/accounts') }}
      onRetry={async () => {
        await Promise.all([
          query.refetch(), metrics.refetch(), balanceSeries.refetch(), forecast.refetch(),
          ...(creditCard ? [statements.refetch(), installmentPlans.refetch(), installmentCommitments.refetch(), installmentSuggestions.refetch()] : []),
        ])
      }}
      onRetryRecent={async () => { await recent.refetch() }}
      onRetryStatements={async () => { await statements.refetch() }}
      onLogout={signOut}
      onViewTransactions={() => router.push({
        pathname: '/accounts/[accountId]/transactions',
        params: { accountId: String(accountId) },
      })}
      onOpenExpectedEntry={(entry) => router.push(transactionHref({ ...entry, accountKey: accountId }))}
      onCreateTransaction={() => router.push({ pathname: '/accounts/transactions/create', params: { accountId: String(accountId) } })}
      pdfAvailable={readsPdf && !aiHidden}
      onConnectBank={query.data?.account.source === 'manual' && bankHref ? () => router.push(bankHref) : undefined}
      onReviewBankConnection={state.status === 'loaded' && state.data.bankUnavailableSince
        && query.data?.canReviewBankConnection === true && bankReviewAvailable && access === 'allowed'
        ? () => router.push('/more/banking' as Href)
        : undefined}
      holdsPortfolio={holdsPortfolio !== false}
      onImportTransactions={importAvailable && query.data?.account.source === 'manual'
        ? () => router.push({ pathname: '/accounts/transactions/import', params: { accountId: String(accountId) } })
        : undefined}
      onEdit={() => router.push({ pathname: '/accounts/[accountId]/edit', params: { accountId: String(accountId) } })}
      onRecalculate={accountId === null ? undefined : () => { void recalculation.start(accountId) }}
      recalculation={recalculation.state}
      onDismissRecalculation={recalculation.reset}
      onOpenInstallmentPlan={(planId) => router.push({ pathname: '/accounts/[accountId]/installments/[planId]', params: { accountId: String(accountId), planId: String(planId) } })}
      onCreateInstallmentPlan={() => router.push({ pathname: '/accounts/[accountId]/installments/create', params: { accountId: String(accountId) } })}
      onAcceptInstallmentSuggestion={(suggestion) => router.push({ pathname: '/accounts/[accountId]/installments/create', params: { accountId: String(accountId), suggestion } })}
    />
  )
}
