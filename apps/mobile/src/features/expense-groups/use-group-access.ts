import { useHousehold } from '@/features/household/use-household'
import { useHouseholdWriteAccess } from '@/features/household/use-write-access'

import { householdCandidates } from './expense-groups-view-model'

/**
 * Whether the reader may change groups, by the same rule as the household's tags and categories. A
 * viewer reads groups only, so the screens show a write once the role is read and allows it.
 */
export function useGroupAccess() {
  const household = useHousehold()
  const { access } = useHouseholdWriteAccess()
  return {
    canWrite: access === 'allowed',
    household: household.data ?? null,
    candidates: householdCandidates(household.data),
  }
}
