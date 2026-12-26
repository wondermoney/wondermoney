import { useQueries } from '@tanstack/react-query'

import { useProductRuntime } from '@/components/providers/product-runtime-provider'

import { createHistoricalPriceEndpoint, createQuoteEndpoint } from './markets-contract'
import { buildWatchlistRows, selectLastClose } from './markets-view-model'
import { historicalPriceKey, quoteKey } from './query-keys'

const readPolicy = { retry: false, refetchOnReconnect: false, refetchOnWindowFocus: false } as const

/**
 * The quotes behind a list of tickers (the watchlist, the Explorer's companies): N parallel
 * reads on `useQuote`'s own keys, so the ticker page shares them, and one failing quote degrades
 * only its row. A ticker the market-data source has no live price for reads its last month of
 * closes and shows the latest, as web does.
 */
export function useTickerRows(symbols: readonly string[], logos?: ReadonlyMap<string, string | null>, { staleTime }: { staleTime?: number } = {}) {
  const { runtime } = useProductRuntime()
  if (!runtime) throw new Error('useTickerRows requires an authenticated runtime')
  const quotes = useQueries({
    queries: symbols.map((symbol) => ({
      ...readPolicy,
      queryKey: quoteKey(runtime.epochId, symbol),
      queryFn: () => runtime.apiClient.read(createQuoteEndpoint(symbol)),
      staleTime,
    })),
  })
  const histories = useQueries({
    queries: symbols.map((symbol, index) => ({
      ...readPolicy,
      queryKey: historicalPriceKey(runtime.epochId, symbol, '1M'),
      queryFn: () => runtime.apiClient.read(createHistoricalPriceEndpoint(symbol, '1M')),
      enabled: quotes[index]?.data?.price === null,
      staleTime: 5 * 60_000,
    })),
  })
  const lastCloses = histories.map((history) => (history.data?.prices ? selectLastClose(history.data.prices) : null))
  const failed = quotes.filter((quote) => quote.isError)
  return {
    rows: buildWatchlistRows(symbols, quotes, logos, lastCloses),
    retryFailed: failed.length > 0
      ? async () => { await Promise.all(failed.map((quote) => quote.refetch({ cancelRefetch: false }))) }
      : undefined,
  }
}
