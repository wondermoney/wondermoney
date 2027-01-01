import { useSyncExternalStore } from 'react'

let joins = 0
const listeners = new Set<() => void>()

/** The person now belongs to another household. */
export function noteHouseholdJoined() {
  joins += 1
  listeners.forEach((listener) => listener())
}

const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

/**
 * Changes each time the person joins another household. The pages under the invite stay open, and
 * what was typed in one of them is about something of the household they left.
 */
export const useHouseholdJoins = () => useSyncExternalStore(subscribe, () => joins)
