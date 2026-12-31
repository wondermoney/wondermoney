import { MarketDataGate } from '@/features/markets/market-data-gate'
import { ScreenerRoute } from '@/features/markets/screener-route'

export default function ScreenerPage() {
  return <MarketDataGate><ScreenerRoute /></MarketDataGate>
}
