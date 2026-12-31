import { type Href, useFocusEffect, useRouter } from 'expo-router'
import { useCallback } from 'react'

import { useFeature } from '@/lib/server/use-instance'

/**
 * Every Financial Markets page opens through this. On a server without market data none of them has
 * anything to show and nothing in the app leads to them, so a link lands on More, where the entry
 * would be.
 */
export function MarketDataGate({ children }: { children: React.ReactNode }) {
  const marketData = useFeature((features) => features.marketData)
  return marketData ? <>{children}</> : <ToMore />
}

/** Goes back to the tabs already open. A `<Redirect>` would put a second set on top of them. */
function ToMore() {
  const router = useRouter()
  useFocusEffect(useCallback(() => { router.dismissTo('/more' as Href) }, [router]))
  return null
}
