import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useEffect } from 'react'

import { useProductRuntime } from '@/components/providers/product-runtime-provider'
import { netWorthKey } from '@/features/net-worth/query-keys'
import { ApiError, isPostDispatchCancellation, isUnsentWrite } from '@/lib/api/errors'
import { useKeyedWrite } from '@/lib/api/keyed-write'
import { LostCreateArrivedError } from '@/lib/api/lost-create'
import { useLostCreate } from '@/lib/api/use-lost-create'

import { createPortfolioWriteEndpoint, portfolioCreateWriteSchema, portfoliosEndpoint, type PortfolioCreateWrite, type PortfoliosResponseDto } from './portfolios-contract'
import { aggregatePortfolioDashboardPrefix, portfolioCreateUnknownKey, portfoliosKey } from './query-keys'

export type PortfolioCreateFailure = 'validation' | 'demo' | 'read-only' | 'access' | 'mfa' | 'cancelled' | 'unknown' | 'arrived' | 'request' | 'general'

const activeCreates = new WeakMap<object, Set<number>>()
const locksFor = (client: object) => {
  let locks = activeCreates.get(client)
  if (!locks) { locks = new Set(); activeCreates.set(client, locks) }
  return locks
}

export function classifyPortfolioCreateFailure(error: unknown): PortfolioCreateFailure {
  if (error instanceof LostCreateArrivedError) return 'arrived'
  if (!(error instanceof ApiError)) return error instanceof Error && error.name === 'ZodError' ? 'validation' : 'general'
  if (error.code === 'demo-forbidden') return 'demo'
  if (error.code === 'household-read-only') return 'read-only'
  if (error.code === 'mfa-required') return 'mfa'
  if (error.code === 'auth-session' || (error.code === 'http' && (error.status === 401 || error.status === 403))) return 'access'
  if (isPostDispatchCancellation(error)) return 'unknown'
  if (error.code === 'cancelled' || isUnsentWrite(error)) return 'cancelled'
  if (error.code === 'network' || error.code === 'invalid-response' || (error.code === 'http' && (error.status ?? 0) >= 500)) return 'unknown'
  if (error.code === 'http' && (error.status ?? 0) >= 400) return 'request'
  return 'general'
}

/** A portfolio whose create got no answer. */
export function useLostPortfolio() {
  const { runtime } = useProductRuntime()
  if (!runtime) throw new Error('useLostPortfolio requires an authenticated runtime')
  const queryClient = useQueryClient()
  const { apiClient, epochId } = runtime
  useEffect(() => {
    queryClient.removeQueries({ predicate: (query) => query.queryKey[0] === 'portfolio-create' && query.queryKey[2] === 'unknown-outcome' && query.queryKey[1] !== epochId })
  }, [queryClient, epochId])
  return useLostCreate<PortfolioCreateWrite, PortfoliosResponseDto>({
    blockedKey: portfolioCreateUnknownKey(epochId),
    listKey: portfoliosKey(epochId),
    read: () => apiClient.read(portfoliosEndpoint),
    nameOf: ({ name }) => name,
    entries: ({ portfolios }) => portfolios.map(({ name, portfolioKey }) => ({ id: portfolioKey, name })),
  })
}

export function useCreatePortfolio() {
  const { runtime, blockAccess } = useProductRuntime()
  if (!runtime) throw new Error('useCreatePortfolio requires an authenticated runtime')
  const queryClient = useQueryClient()
  const lost = useLostPortfolio()
  const keyedWrite = useKeyedWrite()
  const mutation = useMutation({
    retry: false,
    networkMode: 'always',
    mutationFn: async (input: PortfolioCreateWrite) => {
      const locks = locksFor(queryClient)
      if (locks.has(runtime.epochId)) throw new Error('Portfolio creation is already pending.')
      if (lost.isBlocked()) throw new ApiError('network')
      const payload = Object.freeze(portfolioCreateWriteSchema.parse(input))
      locks.add(runtime.epochId)
      try {
        await lost.beforeCreate()
        try {
          const created = await keyedWrite(runtime.apiClient, createPortfolioWriteEndpoint, {
            untilSeen: { epochId: runtime.epochId, lookFor: lost.lookFor(payload) },
            body: payload,
            lists: [portfoliosKey(runtime.epochId)],
            commit: () => { void Promise.all([
              queryClient.invalidateQueries({ queryKey: portfoliosKey(runtime.epochId), exact: true }),
              queryClient.invalidateQueries({ queryKey: aggregatePortfolioDashboardPrefix(runtime.epochId) }),
              queryClient.invalidateQueries({ queryKey: netWorthKey(runtime.epochId) }),
            ]) },
          })
          lost.answered(created.portfolioId)
          return created
        } catch (error) {
          if (classifyPortfolioCreateFailure(error) === 'unknown') lost.block(payload)
          throw error
        }
      } finally { locks.delete(runtime.epochId) }
    },
    onError: (error) => {
      if (!(error instanceof ApiError)) return
      if (error.code === 'mfa-required') blockAccess('mfa-required')
    },
  })
  return { ...mutation, unknownOutcome: lost.blocked, getUnknown: lost.getBlocked, checkPortfolios: lost.checkList, createAnother: lost.createAnother }
}
