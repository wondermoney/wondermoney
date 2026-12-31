import { type Href, Redirect } from 'expo-router'

import { useFeature } from '@/lib/server/use-instance'

/**
 * Every Financial Markets page opens through this. On a server without market data none of them has
 * anything to show and nothing in the app leads to them, so a link lands on More, where the entry
 * would be.
 */
export function MarketDataGate({ children }: { children: React.ReactNode }) {
  const marketData = useFeature((features) => features.marketData)
  return marketData ? <>{children}</> : <Redirect href={'/more' as Href} />
}
