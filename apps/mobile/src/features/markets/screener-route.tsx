import { useMemo, useState } from 'react'
import { type Href, useRouter } from 'expo-router'

import type { ScreenerEntryDto, ScreenerFilters, ScreenerResponseDto } from './markets-contract'
import { mapScreenerResults } from './markets-view-model'
import { ScreenerScreen, type ScreenerFilterFormValues, type ScreenerNumberFilters, type ScreenerScreenState } from './screener-screen'
import { useScreener } from './use-screener'

const SCREENER_PAGE_SIZE = 25

const emptyForm: ScreenerFilterFormValues = {
  isEtf: false,
  isActivelyTrading: true,
  priceMoreThan: '',
  priceLowerThan: '',
  marketCapMoreThan: '',
  marketCapLowerThan: '',
  sector: null,
  industry: null,
  country: null,
  exchange: null,
}

type AppliedFilters = Omit<ScreenerFilters, 'page' | 'limit'>

/** `numbers` are the bounds the screen already read in the app's language. */
function buildAppliedFilters(form: ScreenerFilterFormValues, numbers: Partial<ScreenerNumberFilters>): AppliedFilters {
  return {
    isEtf: form.isEtf,
    isActivelyTrading: form.isActivelyTrading,
    priceMoreThan: numbers.priceMoreThan,
    priceLowerThan: numbers.priceLowerThan,
    marketCapMoreThan: numbers.marketCapMoreThan,
    marketCapLowerThan: numbers.marketCapLowerThan,
    sector: form.sector ?? undefined,
    industry: form.industry ?? undefined,
    country: form.country ?? undefined,
    exchange: form.exchange ?? undefined,
  }
}

function resolveScreenerState(
  applied: AppliedFilters | null,
  accumulated: readonly ScreenerEntryDto[],
  hasMore: boolean,
  screener: ReturnType<typeof useScreener>,
): ScreenerScreenState {
  if (screener.isAccessTransition) return { status: 'access-transition' }
  if (applied === null) return { status: 'idle' }

  if (accumulated.length === 0) {
    if (screener.isFetching) return { status: 'loading' }
    if (screener.data) return { status: 'empty' }
    if (screener.isInitialFailure) {
      const code = (screener.error as { code?: string } | null)?.code
      return code === 'invalid-response' ? { status: 'invalid-response' } : { status: 'error' }
    }
    return { status: 'loading' }
  }

  return {
    status: 'loaded',
    rows: mapScreenerResults(accumulated),
    hasMore,
    loadingMore: screener.isFetching && !screener.data,
    loadMoreError: screener.isInitialFailure,
  }
}

/** Filters are staged until Apply. Store earlier pages and render the current one from its query. */
export function ScreenerRoute() {
  const router = useRouter()
  const [form, setForm] = useState<ScreenerFilterFormValues>(emptyForm)
  const [applied, setApplied] = useState<AppliedFilters | null>(null)
  const [page, setPage] = useState(0)
  const [previousPages, setPreviousPages] = useState<readonly ScreenerResponseDto[]>([])
  const filters: ScreenerFilters | null = applied === null ? null : { ...applied, page, limit: SCREENER_PAGE_SIZE }
  const screener = useScreener(filters)
  const currentPage = filters && screener.data?.page === page ? screener.data : undefined

  const accumulated = useMemo(() => {
    const bySymbol = new Map<string, ScreenerEntryDto>()
    const pages = currentPage ? [...previousPages, currentPage] : previousPages
    for (const resultPage of pages) {
      for (const row of resultPage.results) bySymbol.set(row.symbol, row)
    }
    return [...bySymbol.values()]
  }, [currentPage, previousPages])
  const hasMore = (currentPage ?? previousPages.at(-1))?.hasMore ?? false

  const onApplyFilters = (numbers: Partial<ScreenerNumberFilters> = {}) => {
    setPage(0)
    setPreviousPages([])
    setApplied(buildAppliedFilters(form, numbers))
  }

  const onRetry = () => { void screener.refetch() }

  const onLoadMore = () => {
    if (!hasMore || screener.isFetching) return
    if (screener.isInitialFailure) {
      onRetry()
    } else if (currentPage) {
      setPreviousPages([...previousPages, currentPage])
      setPage(page + 1)
    }
  }

  return (
    <ScreenerScreen
      state={resolveScreenerState(applied, accumulated, hasMore, screener)}
      form={form}
      onFormChange={(patch) => setForm((prev) => ({ ...prev, ...patch }))}
      onApplyFilters={onApplyFilters}
      onRetry={onRetry}
      onLoadMore={onLoadMore}
      onSelectSymbol={(symbol) => router.push({ pathname: '/markets/[symbol]', params: { symbol } })}
      onBack={() => {
        if (router.canGoBack()) router.back()
        else router.replace('/markets' as Href)
      }}
    />
  )
}
