import type { SpendingVsNormalFactsDto } from '@/features/insights/insights-contract'

/** The calendar the API reads every insight's month on (`insights.service.ts`), whatever the device's. */
const INSIGHT_TIME_ZONE = 'Europe/Lisbon'

/** The ledger opened on exactly the rows the card counted. */
export function spendingInsightHref(facts: Pick<SpendingVsNormalFactsDto, 'categoryKeys' | 'fromDate' | 'toDate'>): string {
  const params = [
    `fromDate=${encodeURIComponent(facts.fromDate)}`,
    // The insight counts up to this instant, not at it: a past month's is the next one's first.
    `toDate=${encodeURIComponent(new Date(Date.parse(facts.toDate) - 1).toISOString())}`,
    `timezone=${encodeURIComponent(INSIGHT_TIME_ZONE)}`,
    `categoryKeys=${encodeURIComponent(facts.categoryKeys.join(','))}`,
  ]
  return `/accounts/transactions?${params.join('&')}`
}
