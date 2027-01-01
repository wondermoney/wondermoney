import { useState } from 'react'

import { type HouseholdWriteAccess, useHouseholdWriteAccess } from './use-write-access'

/** `allowed` as it was when the form opened: once true it stays true until the form closes. */
export function useStaysAllowed(allowed: boolean): boolean {
  const [opened, setOpened] = useState(allowed)
  if (allowed && !opened) setOpened(true)
  return opened || allowed
}

/**
 * The write rule for a form: decided when it opens. Someone made a viewer while they type keeps
 * their text, and the refused save says why. The demo account is never let in: only that it is the
 * demo can become known late, not change.
 */
export function useFormWriteAccess(): HouseholdWriteAccess {
  const { access, demo } = useHouseholdWriteAccess()
  const stays = useStaysAllowed(access === 'allowed')
  return stays && !demo ? 'allowed' : access
}
