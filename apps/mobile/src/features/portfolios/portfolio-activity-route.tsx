import { type Href, useLocalSearchParams, useRouter } from 'expo-router'
import { useState } from 'react'

import { useProductRuntime } from '@/components/providers/product-runtime-provider'
import { useHouseholdWriteAccess } from '@/features/household/use-write-access'
import { DEFAULT_RANGE_DAYS, presetRange } from '@/features/transactions/transactions-date-range'

import { PortfolioActivityScreen, type PortfolioActivityViewState } from './portfolio-activity-screen'
import { mapPortfolioActivity } from './portfolio-activity-view-model'
import { parsePortfolioActivityFilters, parsePortfolioId, portfoliosEndpoint } from './portfolios-contract'
import { portfoliosKey } from './query-keys'
import { usePortfolioResource } from './use-portfolio-resource'
import { useDeletePortfolioTransaction } from './use-delete-portfolio-transaction'
import { useEditPortfolioTransaction } from './use-edit-portfolio-transaction'
import { usePortfolioActivity } from './use-portfolio-activity'
import { NO_ROW_FILTERS, type PortfolioActivityRowFilters } from './portfolio-activity-toolbar'

export function PortfolioActivityRoute({ aggregate }: { aggregate: boolean }) {
  const params = useLocalSearchParams<{ portfolioId?: string | string[]; fromDate?: string | string[]; toDate?: string | string[]; range?: string | string[] }>()
  const portfolioId = aggregate ? 'aggregate' as const : parsePortfolioId(params.portfolioId)
  // Web opens on the last 60 days; `range=all` is the explicit "All dates" choice.
  const [defaultRange] = useState(() => presetRange(DEFAULT_RANGE_DAYS))
  const undated = params.fromDate === undefined && params.toDate === undefined
  const filters = undated
    ? (params.range === 'all' ? {} : defaultRange)
    : parsePortfolioActivityFilters(params.fromDate, params.toDate)
  // Every filter reaches the API before paging, including assets no longer held.
  const [rowFilters, setRowFilters] = useState<PortfolioActivityRowFilters>(NO_ROW_FILTERS)
  const query = usePortfolioActivity(portfolioId, filters, { assetId: rowFilters.ticker ? Number(rowFilters.ticker) : undefined, type: rowFilters.type, portfolio: rowFilters.portfolio ? Number(rowFilters.portfolio) : undefined })
  const deleteMutation = useDeletePortfolioTransaction()
  const editMutation = useEditPortfolioTransaction()
  // Someone who can only read is offered no add, edit or delete, as the API refuses them.
  const { access, refetch: refetchAccess } = useHouseholdWriteAccess()
  const canWrite = access === 'allowed' && portfolioId !== null
  const router = useRouter()
  const { signOut } = useProductRuntime()
  // The aggregate page's "Add transaction" asks which portfolio, as web's add modal does.
  const portfolios = usePortfolioResource(portfoliosKey, () => portfoliosEndpoint, aggregate)
  const portfolioOptions = portfolios.state.status === 'loaded'
    ? portfolios.state.data.portfolios.map((portfolio) => ({ value: portfolio.portfolioKey, label: portfolio.name }))
    : []
  const assets = query.data?.assets ?? []
  const filterChoices = {
    tickers: assets.map((asset) => ({
      value: String(asset.financialAssetKey),
      label: assets.some((other) => other.financialAssetKey !== asset.financialAssetKey && other.symbol === asset.symbol)
        ? `${asset.symbol} · ${asset.exchange ?? asset.financialAssetKey}` : asset.symbol,
    })),
    portfolios: portfolioOptions.map((option) => ({ value: String(option.value), label: option.label })),
  }
  let state: PortfolioActivityViewState
  if (query.isInvalidRequest) state = { status: 'invalid-request' }
  else if (query.isAccessTransition) state = { status: 'access-transition' }
  else if (query.isInitialLoading) state = { status: 'loading' }
  else if (query.data) {
    const rows = mapPortfolioActivity(query.data.transactions)
    const paging = { total: query.data.total, hasMore: query.hasMore, loadingMore: query.isLoadingMore, loadMoreError: query.isLoadMoreError }
    state = query.isRateLimited ? { status: 'rate-limited-cached', rows, refreshing: query.isRefreshing, paging } : query.isRefreshFailure ? { status: 'refresh-error', rows, refreshing: query.isRefreshing, paging } : { status: 'loaded', rows, refreshing: query.isRefreshing, paging }
  } else if (query.isRateLimited) state = { status: 'rate-limited' }
  else if (query.isNotFound) state = { status: 'not-found' }
  else if (query.isInvalidResponse) state = { status: 'invalid-response' }
  else state = { status: 'error' }
  const goBack = () => {
    if (aggregate || portfolioId === null) {
      router.replace('/portfolio')
      return
    }
    router.replace({ pathname: '/portfolio/[portfolioId]', params: { portfolioId: String(portfolioId) } })
  }
  const applyFilters = (next: { fromDate?: string; toDate?: string }, options?: { all?: boolean }) => router.replace({
    pathname: aggregate ? '/portfolio/activity' : '/portfolio/[portfolioId]/activity',
    params: { ...(aggregate ? {} : { portfolioId: String(portfolioId) }), ...(options?.all || (!next.fromDate && !next.toDate) ? { range: 'all' } : next) },
  } as unknown as Href)
  return <PortfolioActivityScreen
    state={state}
    aggregate={aggregate}
    portfolioId={typeof portfolioId === 'number' ? portfolioId : null}
    filters={filters ?? {}}
    onApplyFilters={applyFilters}
    onBack={goBack}
    onRefresh={async () => { await Promise.all([query.refetch(), refetchAccess()]) }}
    onLoadMore={query.loadMore}
    rowFilters={rowFilters}
    onRowFiltersChange={setRowFilters}
    filterChoices={filterChoices}
    onLogout={signOut}
    onDeleteTransaction={canWrite ? async (trade) => { await deleteMutation.mutateAsync(trade) } : undefined}
    onEditTransaction={canWrite ? async (trade, draft) => { await editMutation.mutateAsync({ ...trade, draft }) } : undefined}
    onAddTransaction={!canWrite ? undefined : aggregate
      ? (id) => { if (id !== undefined) router.push(`/portfolio/${id}/transaction-create` as Href) }
      : typeof portfolioId === 'number' ? () => router.push(`/portfolio/${portfolioId}/transaction-create`) : undefined}
    portfolioOptions={portfolioOptions}
  />
}
