import { useHousehold } from '@/features/household/use-household'
import { useHouseholdWriteAccess } from '@/features/household/use-write-access'

import { householdCandidates } from './expense-groups-view-model'

/**
 * Whether the reader may change groups, by the same rule as the household's tags and categories. A
 * viewer reads groups only, so the screens show a write once the role is read and allows it; a page
 * that refreshes reads the role again with `refetch`, or one that failed would stay without writes.
 */
export function useGroupAccess() {
  const household = useHousehold()
  const { access, refetch } = useHouseholdWriteAccess()
  return {
    access,
    canWrite: access === 'allowed',
    household: household.data ?? null,
    candidates: householdCandidates(household.data),
    refetch,
  }
}
