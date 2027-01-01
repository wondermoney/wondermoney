import { useSyncExternalStore } from 'react'
import { AccessibilityInfo, Alert } from 'react-native'

import { afterUnlock, countPagesGone, isAppCovered } from './app-cover'

let open = 0
const listeners = new Set<() => void>()

function change(by: 1 | -1): void {
  open += by
  for (const listener of [...listeners]) listener()
}

const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}
const countOpen = () => open

/** How many alerts are open: on iOS each has a window of its own, above everything else in the app. */
export function useOpenAlerts(): number {
  return useSyncExternalStore(subscribe, countOpen, countOpen)
}

let installed = false

/**
 * Keeps the system's alerts out of a locked app. React Native can't take an open alert back, and
 * there are alerts all over the app, so the two calls themselves are replaced, once, as the app starts:
 *
 * - An alert that comes up while the app is covered waits for the unlock.
 * - An answer given while the app is covered, as with a keyboard, doesn't count: the alert is asked
 *   again after the unlock.
 * - An answer to an alert whose page went away under the lock does nothing.
 * - Nothing of the page is read out with VoiceOver or TalkBack.
 */
export function guardAlertsWhileLocked(): void {
  if (installed) return
  installed = true

  const show = Alert.alert
  Alert.alert = (title, message, buttons, options) => {
    const ask = () => Alert.alert(title, message, buttons, options)
    if (isAppCovered()) {
      afterUnlock(ask)
      return
    }
    let closed = false
    const pagesGone = countPagesGone()
    const answered = (act: (() => void) | undefined) => {
      if (closed) return
      closed = true
      change(-1)
      if (countPagesGone() !== pagesGone) return
      if (isAppCovered()) afterUnlock(ask)
      else act?.()
    }
    change(1)
    show(
      title,
      message,
      // One button without a text is the system's own "OK", as no buttons at all are.
      (buttons?.length ? buttons : [{}]).map((button) => ({ ...button, onPress: (value?: never) => answered(() => button.onPress?.(value)) })),
      { ...options, onDismiss: () => answered(options?.onDismiss) },
    )
  }

  const announce = AccessibilityInfo.announceForAccessibility
  AccessibilityInfo.announceForAccessibility = (message) => {
    if (!isAppCovered()) announce.call(AccessibilityInfo, message)
  }
}
