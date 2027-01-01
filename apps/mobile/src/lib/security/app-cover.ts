import { useSyncExternalStore } from 'react'

/**
 * Whether the app lock covers a page that stays open under it (`AppLockGate`), for what runs outside
 * the gate or outside React: alerts, links, queries. It is not set while the gate shows its lock
 * screen with no page under it, as at the start: nothing has to be held back from a page that isn't
 * there, and it is not set for someone signed out, whom nothing could unlock.
 */
let covers = 0
let waiting: Readonly<{ run: () => void; drop?: () => void }>[] = []
let pagesGone = 0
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

/** Keeps `run` until the person unlocks the app. `drop` is called instead when the page goes away first. */
export function afterUnlock(run: () => void, drop?: () => void): void {
  waiting.push({ run, drop })
}

/**
 * For what opens something of the system's (a share sheet, the camera, a browser) after waiting for
 * an answer: that would open above the lock screen. Resolves true at once, or after the unlock;
 * false when the page went away under the lock, and nothing should open any more.
 */
export function untilUnlocked(): Promise<boolean> {
  if (!isAppCovered()) return Promise.resolve(true)
  return new Promise((resolve) => afterUnlock(() => resolve(true), () => resolve(false)))
}

/** Unlocked: what waited runs, unless another gate still covers the app. */
export function runWaiting(): void {
  if (isAppCovered()) return
  const due = waiting
  waiting = []
  for (const { run } of due) run()
}

/** A gate goes away. Under the cover (a sign-out, an ended session), what its page waited with goes too. */
export function pageGone(): void {
  if (!isAppCovered()) return
  pagesGone += 1
  const dropped = waiting
  waiting = []
  for (const { drop } of dropped) drop?.()
}

/** How many pages went away under the lock, to tell whether the one something belongs to did. */
export const countPagesGone = (): number => pagesGone

export function subscribeToAppCover(listener: () => void): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

export function useAppCovered(): boolean {
  return useSyncExternalStore(subscribeToAppCover, isAppCovered, isAppCovered)
}
