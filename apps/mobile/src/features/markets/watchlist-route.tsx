import { useQueries } from '@tanstack/react-query'
import { type Href, useRouter } from 'expo-router'
import { useRef } from 'react'

import { useProductRuntime } from '@/components/providers/product-runtime-provider'

import { createQuoteEndpoint } from './markets-contract'
import { buildWatchlistRows, type WatchlistQuoteResult } from './markets-view-model'
import { quoteKey } from './query-keys'
import { useWatchlist } from './use-watchlist'
import { useRemoveFromWatchlist } from './use-watchlist-mutations'
import type { WatchlistScreenState } from './watchlist-screen'
import { WatchlistScreen } from './watchlist-screen'

function resolveWatchlistState(
  watchlist: ReturnType<typeof useWatchlist>,
  quoteResults: readonly WatchlistQuoteResult[],
): WatchlistScreenState {
  if (watchlist.isAccessTransition) return { status: 'access-transition' }
  if (watchlist.data) {
    const logos = watchlist.data.items ? new Map(watchlist.data.items.map((item) => [item.symbol, item.logoUrl])) : undefined
    const rows = buildWatchlistRows(watchlist.data.symbols, quoteResults, logos)
    return rows.length === 0 ? { status: 'empty' } : { status: 'loaded', rows }
  }
  if (watchlist.isLoading) return { status: 'loading' }
  if (watchlist.isInitialFailure) {
    const code = (watchlist.error as { code?: string } | null)?.code
    return code === 'invalid-response' ? { status: 'invalid-response' } : { status: 'error' }
  }
  return { status: 'loading' }
}

/**
 * The watchlist symbols and their quotes are two
 * independent request shapes: one list `GET`, then N parallel quote `GET`s
 * fetched with `useQueries` (this repo's first use of it), reusing
 * use-quote's exact query-key shape and read policy so the cache is shared
 * with the asset-detail screen. Each quote result is folded into its row
 * independently in `buildWatchlistRows`, so one failing quote degrades only
 * its own row rather than the whole list.
 */
export function WatchlistRoute() {
  const { runtime } = useProductRuntime()
  if (!runtime) throw new Error('WatchlistRoute requires an authenticated runtime')
  const watchlist = useWatchlist()
  const removeMutation = useRemoveFromWatchlist()
  const removeInFlight = useRef(false)
  const router = useRouter()

  const symbols = watchlist.data?.symbols ?? []
  const quoteResults = useQueries({
    queries: symbols.map((symbol) => ({
      queryKey: quoteKey(runtime.epochId, symbol),
      queryFn: () => runtime.apiClient.read(createQuoteEndpoint(symbol)),
      retry: false,
      refetchOnReconnect: false,
      refetchOnWindowFocus: false,
    })),
  })

  const failedQuotes = quoteResults.filter((quote) => quote.isError)

  const removingSymbol = removeMutation.isPending ? (removeMutation.variables ?? null) : null

  return (
    <WatchlistScreen
      state={resolveWatchlistState(watchlist, quoteResults)}
      onBack={() => {
        if (router.canGoBack()) router.back()
        else router.replace('/markets' as Href)
      }}
      onOpenExplorer={() => router.replace('/markets' as Href)}
      onRetry={() => { void watchlist.refetch() }}
      refreshFailed={watchlist.isRefreshFailure}
      onRetryQuotes={failedQuotes.length > 0 ? async () => {
        await Promise.all(failedQuotes.map((quote) => quote.refetch({ cancelRefetch: false })))
      } : undefined}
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
