import { MarketDataGate } from '@/features/markets/market-data-gate'
import { MarketsSearchRoute } from '@/features/markets/markets-search-route'

export default function MarketsSearchPage() {
  return <MarketDataGate><MarketsSearchRoute /></MarketDataGate>
}
