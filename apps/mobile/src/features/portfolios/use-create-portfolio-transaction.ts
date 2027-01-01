import { useMutation, useQueryClient } from '@tanstack/react-query'

import { useProductRuntime } from '@/components/providers/product-runtime-provider'
import { ApiError, isPostDispatchCancellation, isUnsentWrite, mayHaveBeenSaved } from '@/lib/api/errors'
import { useKeyedWrite } from '@/lib/api/keyed-write'

import { activityCalendarFilters } from './portfolio-activity-toolbar'
import {
  createCreatePortfolioTransactionEndpoint,
  createPortfolioActivityEndpoint,
  freezePortfolioTransactionCreate,
  isValidPortfolioId,
  type PortfolioTransactionCreateDraft,
} from './portfolios-contract'
import { isPortfolioTradeAffectedQuery } from './query-keys'

export type CreatePortfolioTransactionFailure = 'demo' | 'read-only' | 'access' | 'mfa' | 'cancelled' | 'invalid' | 'invalid-response' | 'unknown' | 'unknown-ticker' | 'general'

export function classifyCreatePortfolioTransactionFailure(error: unknown): CreatePortfolioTransactionFailure {
  if (!(error instanceof ApiError)) return error instanceof Error && error.name === 'ZodError' ? 'invalid' : 'general'
  if (error.code === 'demo-forbidden') return 'demo'
  if (error.code === 'household-read-only') return 'read-only'
  if (error.code === 'mfa-required') return 'mfa'
  if (error.code === 'auth-session' || (error.code === 'http' && (error.status === 401 || error.status === 403))) return 'access'
  if (isPostDispatchCancellation(error)) return 'unknown'
  if (error.code === 'cancelled') return 'cancelled'
  if (error.code === 'invalid-response') return 'invalid-response'
  if (isUnsentWrite(error)) return 'general'
  // Without market data, the server takes only a ticker it already has.
  if (error.code === 'http' && error.status === 501) return 'unknown-ticker'
  if (error.code === 'network' || (error.code === 'http' && (error.status ?? 0) >= 500)) return 'unknown'
  if (error.code === 'http' && (error.status ?? 0) >= 400) return 'invalid'
  return 'general'
}

/** A symbol without its exchange: what was picked may name one ("AAPL.US") that the list leaves out. */
const listing = (symbol: string) => symbol.trim().split('.')[0]!.toUpperCase()

export function useCreatePortfolioTransaction(portfolioId: number) {
  const { runtime, blockAccess } = useProductRuntime()
  if (!runtime) throw new Error('useCreatePortfolioTransaction requires an authenticated runtime')
  const queryClient = useQueryClient()
  const keyedWrite = useKeyedWrite()
  const refresh = () => {
    void queryClient.invalidateQueries({
      predicate: (query) => isPortfolioTradeAffectedQuery(query.queryKey, runtime.epochId),
    })
  }

  const mutation = useMutation({
    retry: false,
    networkMode: 'always',
    mutationFn: (draft: PortfolioTransactionCreateDraft) => {
      if (!isValidPortfolioId(portfolioId)) throw new Error('A positive safe portfolio id is required.')
      const body = freezePortfolioTransactionCreate(draft)
      return keyedWrite(runtime.apiClient, createCreatePortfolioTransactionEndpoint(portfolioId), {
        body,
        lists: [['portfolio-activity', runtime.epochId]],
        commit: refresh,
      })
    },
    onError: (error) => {
      if (!(error instanceof ApiError)) return
      if (error.code === 'mfa-required') blockAccess('mfa-required')
      if (mayHaveBeenSaved(error)) refresh()
    },
  })
  return {
    ...mutation,
    /** Whether the portfolio has a trade like this one on that day now, read from the server. */
    isSaved: async (draft: PortfolioTransactionCreateDraft) => {
      const day = activityCalendarFilters(draft.transactionDate.trim(), draft.transactionDate.trim())
      if (!day) throw new Error('A real trade date is required.')
      let cursor: string | undefined
      do {
        const page = await runtime.apiClient.read(createPortfolioActivityEndpoint(portfolioId, day, { cursor }))
        const saved = page.transactions.some((row) => row.itemType === 'TRANSACTION'
          && listing(row.financialAssetKey?.symbol ?? '') === listing(draft.assetSymbol)
          && row.financialTransactionTypeKey?.financialTransactionTypeKey === draft.financialTransactionTypeId)
        if (saved) {
          refresh()
          return true
        }
        cursor = page.nextCursor ?? undefined
      } while (cursor)
      return false
    },
  }
}
