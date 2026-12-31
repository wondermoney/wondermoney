import { useIsDemoAccount } from '@/features/navigation/demo-banner'

import { useHouseholdMembers } from './use-household-members'

/**
 * Whether to offer what changes the household's data. The API refuses a household viewer and the
 * shared demo, so neither is offered it, and nobody is while the role is unknown or its last
 * refresh failed.
 */
export function useCanWrite(): boolean {
  const { roleConfirmed, readOnly } = useHouseholdMembers()
  return !useIsDemoAccount() && roleConfirmed && !readOnly
}
