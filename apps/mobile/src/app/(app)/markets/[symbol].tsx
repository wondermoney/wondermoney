import { AssetDetailRoute } from '@/features/markets/asset-detail-route'
import { MarketDataGate } from '@/features/markets/market-data-gate'

export default function AssetDetailPage() {
  return <MarketDataGate><AssetDetailRoute /></MarketDataGate>
}
