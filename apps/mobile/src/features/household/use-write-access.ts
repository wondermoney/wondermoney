import { isHouseholdViewer } from '@/features/expense-groups/expense-groups-view-model'
import { useIsDemoAccount } from '@/features/navigation/demo-banner'

import { useHousehold } from './use-household'

/**
 * Whether the API takes this person's changes to what the household shares, such as its tags and
 * categories. Refused to a viewer, to the demo account (an owner by role) and while the role can't
 * be read, so a control never shows and then goes away. Someone who lives alone owns their household.
 */
export function useHouseholdWriteAccess(): Readonly<{ access: 'checking' | 'allowed' | 'refused'; refetch: () => Promise<unknown> }> {
  const household = useHousehold()
  const demo = useIsDemoAccount()
  const access = demo || household.isError || isHouseholdViewer(household.data)
    ? 'refused'
    : household.data ? 'allowed' : 'checking'
  return { access, refetch: household.refetch }
}
