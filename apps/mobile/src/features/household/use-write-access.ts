import { isHouseholdViewer } from '@/features/expense-groups/expense-groups-view-model'
import { useIsDemoAccount } from '@/features/navigation/demo-banner'

import { useHousehold } from './use-household'

/**
 * Whether the API takes this person's changes to what the household shares, such as its tags and
 * categories: not a viewer's, nor the demo account's (an owner by role). The same rule as on the web.
 *
 * Nothing is offered until the role is known, so a control never shows and then goes away. Once the
 * first read has failed it is offered until an answer says otherwise: nobody loses their buttons
 * without a word, and a refused save says why. A failed refresh keeps the last role read, as it must
 * not close a form someone is filling in. Someone who lives alone owns their household.
 */
export function useHouseholdWriteAccess(): Readonly<{ access: 'checking' | 'allowed' | 'refused'; refetch: () => Promise<unknown> }> {
  const household = useHousehold()
  const demo = useIsDemoAccount()
  const last = household.data ?? household.lastRead
  // Not `isInitialFailure`, which is false again during each new attempt.
  const known = last !== undefined || household.errorUpdateCount > 0
  const access = demo || isHouseholdViewer(last) ? 'refused' : known ? 'allowed' : 'checking'
  return { access, refetch: household.refetch }
}
