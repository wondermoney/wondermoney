import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useRef } from 'react'

import { useProductRuntime } from '@/components/providers/product-runtime-provider'
import { refreshAfterTransactionChange } from '@/features/transactions/transaction-changes'
import { ApiError } from '@/lib/api/errors'

import { resolveConnectionsPollIntervalMs } from './connection-poll-policy'
import { createBankConnectionsEndpoint, type BankConnectionsResponseDto } from './connection-status-contract'
import { bankConnectionsKey } from './query-keys'

type ConnectionRow = BankConnectionsResponseDto['connections'][number]

const rowKey = (row: ConnectionRow) => JSON.stringify([row.provider, row.connectionId ?? row.bankId ?? row.institutionName])

/**
 * Read-only bank connection status loader. Mirrors the
 * read pattern of use-self-resource / use-net-worth-history: no retry, no
 * focus/reconnect refetch, MFA routed through blockAccess.
 * Invalid-response and 404 suppress the data so the screen can render a
 * safe "could not load" state instead of a stale answer. The endpoint
 * contract validates the fields the screen uses and strips the rest, so an
 * additive API change doesn't fail the list.
 *
 * Bounded polling: mobile has no push/webhook signal for when
 * a just-started bank connection finishes syncing, so while any
 * connection reads `processing` this refetches on a fixed interval (see
 * connection-poll-policy.ts) instead of leaving the user staring at a
 * stale status with only a manual pull-to-refresh. Once it settles, the
 * transactions and balances the sync brought are read again.
 */
export function useBankConnections() {
  const { runtime, blockAccess } = useProductRuntime()
  if (!runtime) throw new Error('useBankConnections requires an authenticated runtime')
  const queryClient = useQueryClient()
  const syncing = useRef<{ epochId: number; keys: ReadonlySet<string> }>({ epochId: runtime.epochId, keys: new Set() })
  const handledError = useRef<unknown>(null)
  const processing = useRef<{ epochId: number; since: Map<string, number> }>({ epochId: runtime.epochId, since: new Map() })
  const query = useQuery({
    queryKey: bankConnectionsKey(runtime.epochId),
    queryFn: () => runtime.apiClient.read(createBankConnectionsEndpoint()),
    retry: false,
    refetchOnReconnect: false,
    refetchOnWindowFocus: false,
    refetchInterval: (activeQuery: { state: { data?: BankConnectionsResponseDto; error: unknown } }) => {
      const { data, error } = activeQuery.state
      if (error instanceof ApiError && (
        error.code === 'invalid-response' || error.code === 'mfa-required' || (error.code === 'http' && error.status === 404)
      )) return false
      const rows = data?.connections
      const now = Date.now()
      const previous = processing.current.epochId === runtime.epochId ? processing.current.since : new Map<string, number>()
      const since = new Map<string, number>()
      let newestStart: number | null = null
      for (const row of rows ?? []) {
        if (row.status !== 'processing') continue
        const key = rowKey(row)
        const start = previous.get(key) ?? now
        since.set(key, start)
        newestStart = newestStart === null ? start : Math.max(newestStart, start)
      }
      processing.current = { epochId: runtime.epochId, since }
      return resolveConnectionsPollIntervalMs(rows, newestStart, now)
    },
  })

  const connections = query.data?.connections
  useEffect(() => {
    if (!connections) return
    const before = syncing.current.epochId === runtime.epochId ? syncing.current.keys : new Set<string>()
    syncing.current = { epochId: runtime.epochId, keys: new Set(connections.filter((row) => row.status === 'processing').map(rowKey)) }
    if (connections.some((row) => row.status !== 'processing' && before.has(rowKey(row)))) refreshAfterTransactionChange(queryClient, runtime.epochId, 'added')
  }, [connections, queryClient, runtime.epochId])

  useEffect(() => {
    if (query.error === handledError.current) return
    handledError.current = query.error
    if (!(query.error instanceof ApiError)) return
    if (query.error.code === 'mfa-required') blockAccess('mfa-required')
  }, [blockAccess, query.error])

  const error = query.error instanceof ApiError ? query.error : null
  const isNotFound = error?.code === 'http' && error.status === 404
  const isAccessTransition = error?.code === 'mfa-required'
  const suppressData = error?.code === 'invalid-response' || isNotFound || isAccessTransition
  return {
    ...query,
    data: suppressData ? undefined : query.data,
    isNotFound,
    isAccessTransition,
    isInitialFailure: query.isError && (query.data === undefined || suppressData),
    isRefreshFailure: query.isError && query.data !== undefined && !suppressData,
    isRefreshing: query.isFetching && query.data !== undefined,
  }
}
