import { type Href, useLocalSearchParams, useRouter } from 'expo-router'

import { useProductRuntime } from '@/components/providers/product-runtime-provider'
import { useHouseholdWriteAccess } from '@/features/household/use-write-access'

import { HoldingDetailScreen, type HoldingDetailViewState } from './holding-detail-screen'
import { hasMarketPrices, HoldingPriceHistory } from './holding-price-history'
import { mapPortfolioActivity } from './portfolio-activity-view-model'
import { parsePortfolioId } from './portfolios-contract'
import { mapPortfolioDetail } from './portfolios-view-model'
import { isNotFound } from './query-state'
import { useDeletePortfolioTransaction } from './use-delete-portfolio-transaction'
import { useEditPortfolioTransaction } from './use-edit-portfolio-transaction'
import { usePortfolioActivity } from './use-portfolio-activity'
import { useHoldingPriceHistory } from './use-holding-prices'
import { useHoldingTotals } from './use-holding-totals'
import { usePortfolioDetail } from './use-portfolio-detail'

export function HoldingDetailRoute() {
  const params = useLocalSearchParams<{ portfolioId?: string | string[]; assetId?: string | string[] }>()
  const portfolioId = parsePortfolioId(params.portfolioId)
  const assetId = parsePortfolioId(params.assetId)
  const detail = usePortfolioDetail(portfolioId)
  const view = detail.data ? mapPortfolioDetail(detail.data.metadata, detail.data.dashboard, detail.data.holdings) : null
  const holding = assetId === null ? undefined : view?.holdings.find((candidate) => candidate.id === assetId)
  // The asset's own activity, filtered by the API, once the holding names its asset ID.
  const activity = usePortfolioActivity(portfolioId, {}, { assetId: holding?.id, enabled: holding !== undefined })
  // The holding's totals, summed by the API over every trade; never added up from the loaded rows.
  const totals = useHoldingTotals(portfolioId, assetId, { enabled: holding !== undefined })
  const showsPrices = holding !== undefined && hasMarketPrices(holding)
  const prices = useHoldingPriceHistory(holding?.id ?? 0, { enabled: showsPrices })
  const deleteMutation = useDeletePortfolioTransaction()
  const editMutation = useEditPortfolioTransaction()
  // Someone who can only read is offered no edit or delete, as the API refuses them.
  const { access, refetch: refetchAccess } = useHouseholdWriteAccess()
  const canWrite = access === 'allowed'
  const router = useRouter()
  const { signOut } = useProductRuntime()

  const back = () => {
    if (portfolioId === null) { router.replace('/portfolio' as Href); return }
    router.replace({ pathname: '/portfolio/[portfolioId]', params: { portfolioId: String(portfolioId) } } as Href)
  }

  let state: HoldingDetailViewState
  if (assetId === null || detail.isInvalidId) state = { status: 'not-found' }
  else if (detail.isAccessTransition || activity.isAccessTransition) state = { status: 'access-transition' }
  else if (detail.isInitialLoading) state = { status: 'loading' }
  else if (view) {
    if (!holding) state = { status: 'not-found' }
    else {
      const rows = activity.data ? mapPortfolioActivity(activity.data.transactions) : []
      state = {
        status: 'loaded',
        holding,
        activity: rows,
        activityLoading: activity.isInitialLoading,
        activityUnavailable: !activity.isInitialLoading && activity.data === undefined,
        refreshing: detail.isRefreshing || activity.isRefreshing || (totals.isFetching && totals.data !== undefined),
        activityHasMore: activity.hasMore,
        activityLoadingMore: activity.isLoadingMore,
        activityLoadMoreError: activity.isLoadMoreError,
        totals: totals.data ?? null,
        totalsStale: totals.isError && totals.data !== undefined,
        totalsUnavailable: totals.isError && !totals.data && !isNotFound(totals.error),
      }
    }
  } else if (detail.isNotFound) state = { status: 'not-found' }
  else state = { status: 'error' }

  return (
    <HoldingDetailScreen
      state={state}
      onBack={back}
      onRefresh={async () => {
        void refetchAccess()
        if (holding) await Promise.all([detail.refetch(), activity.refetch(), totals.refetch(), ...(showsPrices ? [prices.refetch()] : [])])
        else await detail.refetch()
      }}
      onRetryActivity={activity.refetch}
      onRetryTotals={totals.refetch}
      onLoadMoreActivity={activity.loadMore}
      onLogout={signOut}
      portfolioId={portfolioId}
      onDeleteTransaction={canWrite ? async (trade) => {
        const onlyTrade = activity.data?.transactions.length === 1 && !activity.hasMore
        await deleteMutation.mutateAsync(trade)
        // Without a trade there is no holding, so there is no page to stay on.
        if (onlyTrade) back()
      } : undefined}
      // An older server has no price history to show.
      priceHistory={showsPrices && !isNotFound(prices.error) ? (
        <HoldingPriceHistory
          key={holding.id}
          canWrite={canWrite}
          financialAssetKey={holding.id}
          history={prices.data}
          isError={prices.isError && !prices.isFetching}
          isLoading={prices.isLoading}
          onRetry={() => void prices.refetch()}
        />
      ) : null}
      onEditTransaction={canWrite ? async (trade, draft) => { await editMutation.mutateAsync({ ...trade, draft }) } : undefined}
    />
  )
}
