import { useFeature } from '@/lib/server/use-instance'

/**
 * Whether the server has a source of dividends. Without one it answers the calendar with an empty
 * list, which would read as "none scheduled". True until it says otherwise: an older server says
 * only whether it has market data at all.
 */
export function useDividendsAvailable(): boolean {
  return useFeature(({ marketData, marketDataCapabilities }) => marketData && (marketDataCapabilities?.includes('dividends') ?? true))
}
