import { MarketDataGate } from '@/features/markets/market-data-gate'
import { WatchlistRoute } from '@/features/markets/watchlist-route'

export default function WatchlistPage() {
  return <MarketDataGate><WatchlistRoute /></MarketDataGate>
}
