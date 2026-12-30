import { createContext, useContext, useEffect } from 'react'

/** Set by the root router: the launch cover comes off when this is called. */
export const FirstScreenContext = createContext<() => void>(() => undefined)

/**
 * Says that the first screen after signing in, or after a cold start, is on screen with what it
 * needs. Until one screen says so, the launch cover stays: Home loads under it while the app finds
 * out that this person belongs in onboarding, and nobody should watch that. Later calls do nothing.
 */
export function useFirstScreenReady(ready = true): void {
  const report = useContext(FirstScreenContext)
  useEffect(() => {
    if (ready) report()
  }, [ready, report])
}
