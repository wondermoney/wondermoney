import { useIsDemoAccount } from '@/features/navigation/demo-banner'

import { useHousehold } from './use-household'

export type HouseholdWriteAccess = 'checking' | 'allowed' | 'refused'

/**
 * Whether the API takes this person's changes to what the household shares, such as its tags and
 * categories: not a viewer's, nor the demo account's (an owner by role). The same rule as on the web.
 *
 * Nothing is offered until the role is known, so a control never shows and then goes away. Once the
 * first read has failed it is offered until an answer says otherwise: nobody loses their buttons
 * without a word, and a refused save says why. A failed refresh keeps the last role read. Someone who
 * lives alone owns their household. A form asks `useFormWriteAccess`, so that it stays open.
 *
 * Every screen asks this, and none reads the role itself: `one-write-rule.test.ts` lists who may.
 */
export function useHouseholdWriteAccess(): Readonly<{ access: HouseholdWriteAccess; demo: boolean; refetch: () => Promise<unknown> }> {
  const household = useHousehold()
  const demo = useIsDemoAccount()
  const last = household.data ?? household.lastRead
  // Not `isInitialFailure`, which is false again during each new attempt.
  const known = last !== undefined || household.errorUpdateCount > 0
  const role = last?.members.find((member) => member.appuserKey === last.viewerAppuserKey)?.role
  const access = demo || role === 'viewer' ? 'refused' : known ? 'allowed' : 'checking'
  return { access, demo, refetch: household.refetch }
}
