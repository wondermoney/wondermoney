import { type Href, useRouter } from 'expo-router'
import { useRef } from 'react'

import type { WatchlistRow } from './markets-view-model'
import { useTickerRows } from './use-ticker-rows'
import { useWatchlist } from './use-watchlist'
import { useRemoveFromWatchlist } from './use-watchlist-mutations'
import type { WatchlistScreenState } from './watchlist-screen'
import { WatchlistScreen } from './watchlist-screen'

function resolveWatchlistState(
  watchlist: ReturnType<typeof useWatchlist>,
  rows: readonly WatchlistRow[],
): WatchlistScreenState {
  if (watchlist.isAccessTransition) return { status: 'access-transition' }
  if (watchlist.data) {
    return rows.length === 0 ? { status: 'empty' } : { status: 'loaded', rows }
  }
  if (watchlist.isLoading) return { status: 'loading' }
  if (watchlist.isInitialFailure) {
    const code = (watchlist.error as { code?: string } | null)?.code
    return code === 'invalid-response' ? { status: 'invalid-response' } : { status: 'error' }
  }
  return { status: 'loading' }
}

/** The watchlist, its quotes read per ticker by `useTickerRows`. */
export function WatchlistRoute() {
  const watchlist = useWatchlist()
  const removeMutation = useRemoveFromWatchlist()
  const removeInFlight = useRef(false)
  const router = useRouter()

  const items = watchlist.data?.items
  const { rows, retryFailed } = useTickerRows(
    watchlist.data?.symbols ?? [],
    items ? new Map(items.map((item) => [item.symbol, item.logoUrl])) : undefined,
  )

  const removingSymbol = removeMutation.isPending ? (removeMutation.variables ?? null) : null

  return (
    <WatchlistScreen
      state={resolveWatchlistState(watchlist, rows)}
      onBack={() => {
        if (router.canGoBack()) router.back()
        else router.replace('/markets' as Href)
      }}
      onOpenExplorer={() => router.replace('/markets' as Href)}
      onRetry={() => { void watchlist.refetch() }}
      refreshFailed={watchlist.isRefreshFailure}
      onRetryQuotes={retryFailed}
      onSelectSymbol={(symbol) => router.push({ pathname: '/markets/[symbol]', params: { symbol } })}
      onRemove={(symbol) => {
        if (removeInFlight.current || removeMutation.isPending) return
        removeInFlight.current = true
        removeMutation.mutate(symbol, { onSettled: () => { removeInFlight.current = false } })
      }}
      removingSymbol={removingSymbol}
      failedRemoval={removeMutation.isError ? removeMutation.variables ?? null : null}
    />
  )
}
