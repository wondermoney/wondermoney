import { hasDividendSource } from '@wondermoney/shared/portfolio-figures'

import { useFeature } from '@/lib/server/use-instance'

/** Whether the server has a source of dividends (web's hook of the same name). True until it says otherwise. */
export function useDividendsAvailable(): boolean {
  return useFeature(hasDividendSource)
}
