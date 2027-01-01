import { useSyncExternalStore } from 'react'

/**
 * Whether the app lock covers a page that stays open under it (`AppLockGate`), for what runs outside
 * the gate or outside React: alerts, links, queries. It is not set while the gate shows its lock
 * screen with no page under it, as at the start: nothing has to be held back from a page that isn't
 * there, and it is not set for someone signed out, whom nothing could unlock.
 */
let covers = 0
let waiting: (() => void)[] = []
const listeners = new Set<() => void>()

function change(by: 1 | -1): void {
  covers += by
  for (const listener of [...listeners]) listener()
}

/** Covers the app until the returned function is called. */
export function coverApp(): () => void {
  change(1)
  let done = false
  return () => {
    if (done) return
    done = true
    change(-1)
  }
}

export const isAppCovered = (): boolean => covers > 0

/** Keeps `run` until the person unlocks the app. */
export function afterUnlock(run: () => void): void {
  waiting.push(run)
}

/** Unlocked: what waited runs, unless another gate still covers the app. */
export function runWaiting(): void {
  if (isAppCovered()) return
  const due = waiting
  waiting = []
  for (const run of due) run()
}

/** The page went away under the cover (a sign-out, an ended session), and what it waited with goes too. */
export function dropWaiting(): void {
  waiting = []
}

export function subscribeToAppCover(listener: () => void): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

export function useAppCovered(): boolean {
  return useSyncExternalStore(subscribeToAppCover, isAppCovered, isAppCovered)
}
