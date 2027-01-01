import { useFocusEffect } from 'expo-router'
import { useCallback, useEffect, useRef } from 'react'

import { createPortfolioCalendarEndpoint } from './portfolios-contract'
import { portfolioCalendarKey } from './query-keys'
import { usePortfolioResource } from './use-portfolio-resource'

/**
 * The dividends coming up. Like every portfolio read the answer is kept until a write, unless some
 * holdings could not be checked: then it is read again each time the screen is opened. The tab
 * stays mounted behind the others, so that is when it gains focus, not only when it mounts.
 */
export function useUpcomingDividends(member: string | undefined, enabled: boolean) {
  const resource = usePortfolioResource((epoch) => portfolioCalendarKey(epoch, member), () => createPortfolioCalendarEndpoint(member), enabled)
  const { refetch, state } = resource
  // An older server gives no status, and its answer is kept.
  const status = state.status === 'loaded' ? state.data.dividendsStatus : undefined
  const incomplete = enabled && status !== undefined && status !== 'complete'
  // Through a ref, so an incomplete answer that arrives while the screen is open is not asked again at once.
  const readAgain = useRef<(() => void) | null>(null)
  useEffect(() => { readAgain.current = incomplete ? () => { void refetch() } : null }, [incomplete, refetch])
  useFocusEffect(useCallback(() => { readAgain.current?.() }, []))
  return resource
}
