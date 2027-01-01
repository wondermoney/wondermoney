import { useMemo } from 'react'

import { keepsLastRead } from '@/lib/api/errors'

import { householdMembersModel, type HouseholdMembersModel } from './member-attribution'
import { useHousehold } from './use-household'

/**
 * The household's members for the member filter, badges and "Spent by" (issue #96). While the
 * household loads, or when it can't be read, it reads as one member and no member UI shows.
 */
export function useHouseholdMembers(): HouseholdMembersModel & Readonly<{
  /** The last read of the role worked: for what must not act on an older one, such as a prompt. */
  roleConfirmed: boolean
  /** The role was read, and not refused since: enough to offer a button, as the server decides anyway. */
  roleKnown: boolean
  refetch: () => Promise<unknown>
}> {
  const household = useHousehold()
  return useMemo(() => ({
    ...householdMembersModel(household.data),
    roleConfirmed: household.isSuccess,
    roleKnown: household.data !== undefined && keepsLastRead(household.error),
    refetch: household.refetch,
  }), [household.data, household.error, household.isSuccess, household.refetch])
}
