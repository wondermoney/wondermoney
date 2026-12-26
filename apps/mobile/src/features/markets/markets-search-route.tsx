import { type Href, useRouter } from 'expo-router'
import { useState } from 'react'

import type { MarketsSearchScreenState } from './markets-search-screen'
import { MarketsSearchScreen } from './markets-search-screen'
import { mapSearchResults } from './markets-view-model'
import { useTickerRows } from './use-ticker-rows'
import { useTickerSearch } from './use-ticker-search'

// Web's list (`ExplorerCompanyCards`): familiar starting points, not a ranking or a recommendation.
const COMPANIES = [
  ['AAPL.US', 'Apple'],
  ['MSFT.US', 'Microsoft'],
  ['NVDA.US', 'NVIDIA'],
  ['AMZN.US', 'Amazon'],
  ['GOOGL.US', 'Alphabet'],
  ['META.US', 'Meta'],
  ['BRK-B.US', 'Berkshire Hathaway'],
  ['JPM.US', 'JPMorgan Chase'],
  ['V.US', 'Visa'],
] as const
const COMPANY_SYMBOLS = COMPANIES.map(([symbol]) => symbol)

function resolveViewState(query: string, search: ReturnType<typeof useTickerSearch>): MarketsSearchScreenState {
  if (search.isAccessTransition) return { status: 'access-transition' }
  if (search.data) {
    const rows = mapSearchResults(search.data.results)
    return rows.length === 0 ? { status: 'empty' } : { status: 'loaded', rows }
  }
  if (search.isInitialFailure) {
    const code = (search.error as { code?: string } | null)?.code
    return code === 'invalid-response' ? { status: 'invalid-response' } : { status: 'error' }
  }
  return query.trim().length === 0 ? { status: 'idle' } : { status: 'loading' }
}

/**
 * The raw query text is owned here (not inside
 * useTickerSearch) so the search input can stay fully controlled while the
 * hook debounces internally. Mirrors ConnectBankRoute's back-navigation
 * fallback: prefer router.back(), fall back to the More hub.
 */
export function MarketsSearchRoute() {
  const router = useRouter()
  const [query, setQuery] = useState('')
  const search = useTickerSearch(query)
  const { rows } = useTickerRows(COMPANY_SYMBOLS, undefined, { staleTime: 5 * 60_000 })

  return (
    <MarketsSearchScreen
      companies={COMPANIES.map(([, name], index) => ({ name, row: rows[index]! }))}
      state={resolveViewState(query, search)}
      query={query}
      onQueryChange={setQuery}
      onRetry={() => { void search.refetch() }}
      onSelectSymbol={(symbol) => router.push({ pathname: '/markets/[symbol]', params: { symbol } })}
      onBack={() => {
        if (router.canGoBack()) router.back()
        else router.replace('/more' as Href)
      }}
      onOpenWatchlist={() => router.push('/markets/watchlist' as Href)}
      onOpenScreener={() => router.push('/markets/screener' as Href)}
    />
  )
}
