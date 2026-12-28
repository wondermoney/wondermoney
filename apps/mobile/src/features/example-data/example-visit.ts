import { useSyncExternalStore } from 'react'

import type { AnalyticsEventProperties } from '@wondermoney/shared/analytics'

import { captureAnalyticsEvent } from '@/lib/telemetry/analytics'

/** Where the person opened the example from, which is also where "Add my own data" takes them back. */
export type ExampleVisitSource = AnalyticsEventProperties<'example_data_opened'>['source']

/**
 * The visit to the example data, if one is open. It lives in memory and is written nowhere, so a
 * start of the app, a link or a notification never finds one and shows the person's own household.
 * Only pressing the option starts it (`ExampleDataOption`); `ExampleRoute` ends it.
 */
let visit: ExampleVisitSource | null = null
const listeners = new Set<() => void>()

function setVisit(next: ExampleVisitSource | null): void {
  if (visit === next) return
  visit = next
  for (const listener of listeners) listener()
}

/**
 * Someone chose to look at the example. The one place it is counted. False while a visit is already
 * open, so a second press of the option opens nothing on top of it.
 */
export function startExampleVisit(source: ExampleVisitSource): boolean {
  if (visit !== null) return false
  setVisit(source)
  captureAnalyticsEvent('example_data_opened', { source })
  return true
}

export function endExampleVisit(): void {
  setVisit(null)
}

const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

const currentVisit = () => visit

export function useExampleVisit(): ExampleVisitSource | null {
  return useSyncExternalStore(subscribe, currentVisit, currentVisit)
}
