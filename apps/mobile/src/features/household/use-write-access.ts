import { isHouseholdViewer } from '@/features/expense-groups/expense-groups-view-model'
import { useIsDemoAccount } from '@/features/navigation/demo-banner'

import { useHousehold } from './use-household'

/**
 * Whether the API takes this person's changes to what the household shares, such as its tags and
 * categories. Refused to a viewer, to the demo account (an owner by role) and when the role was never
 * read, so a control never shows and then goes away. A failed refresh keeps the last role read, as it
 * must not close a form someone is filling in, unless the API itself refused the read
 * (`DROP_WHEN_API_REFUSED`) or its answer can't be read: then the role is gone and the form closes.
 * Someone who lives alone owns their household.
 */
export function useHouseholdWriteAccess(): Readonly<{ access: 'checking' | 'allowed' | 'refused'; refetch: () => Promise<unknown> }> {
  const household = useHousehold()
  const demo = useIsDemoAccount()
  const refused = demo || isHouseholdViewer(household.data) || household.isInitialFailure
  const access = refused ? 'refused' : household.data ? 'allowed' : 'checking'
  return { access, refetch: household.refetch }
}
