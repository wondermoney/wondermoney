import { useEffect, useRef } from 'react'

import { ApiError } from '@/lib/api/errors'
import { refetchOnMountWhenInvalidated } from '@/lib/query/refetch-on-mount'

export function usePortfolioAccessErrors(
  errors: readonly unknown[],
  blockAccess: (reason: 'mfa-required') => void,
) {
  const handled = useRef(new Set<unknown>())
  useEffect(() => {
    for (const error of errors) {
      if (handled.current.has(error)) continue
      handled.current.add(error)
      if (!(error instanceof ApiError)) continue
      if (error.code === 'mfa-required') blockAccess('mfa-required')
    }
  }, [blockAccess, errors])
}

export const isAccessError = (error: unknown): boolean => error instanceof ApiError
  && error.code === 'mfa-required'

export const isInvalidResponse = (error: unknown): boolean => error instanceof ApiError
  && error.code === 'invalid-response'

export const isNotFound = (error: unknown): boolean => error instanceof ApiError
  && error.code === 'http' && error.status === 404

export const isRateLimited = (error: unknown): boolean => error instanceof ApiError
  && error.code === 'http' && error.status === 429

/** Portfolio reads are valued on the server and slow: one is kept until a write makes it out of date. */
export const conservativePortfolioQueryOptions = {
  retry: false,
  refetchInterval: false,
  refetchOnMount: refetchOnMountWhenInvalidated,
  refetchOnReconnect: false,
  refetchOnWindowFocus: false,
  staleTime: Number.POSITIVE_INFINITY,
} as const

/** Where a dashboard's key holds its period (`portfolioDashboardKey`, `aggregatePortfolioDashboardKey`). */
const PERIOD_ENTRY = 3

/**
 * Keeps a dashboard on screen while another period of the same one loads. Another portfolio's,
 * member's or session's figures are never carried over: only the key's period may differ.
 */
export function keepWhilePeriodChanges<T>(queryKey: readonly unknown[]) {
  return (previous: T | undefined, previousQuery: { queryKey: readonly unknown[] } | undefined): T | undefined => {
    const before = previousQuery?.queryKey
    const sameRead = before?.length === queryKey.length && queryKey.every((entry, index) => index === PERIOD_ENTRY || entry === before[index])
    return sameRead ? previous : undefined
  }
}
