import * as SecureStore from 'expo-secure-store'
import { useSyncExternalStore } from 'react'

/**
 * The person's analytics and crash report switches as this device knows them, both on until
 * turned off (Settings › Privacy). Signed out, these are the choice. Signed in, the account's
 * choice (`GET /v1/user/me/service-analytics`) wins once the server answers and is copied here
 * (`features/preferences/use-telemetry-preferences.ts`), so the next launch applies it before the
 * server has answered, and it still applies after signing out.
 *
 * Read synchronously, because the root layout decides at module load whether to construct the
 * PostHog client and call `Sentry.init` at all (`app/_layout.tsx`). SecureStore is the one
 * key-value store wired into the app; the values are not secret.
 */
export const ANALYTICS_PREFERENCE_KEY = 'wondermoney.analytics'
export const CRASH_REPORTS_PREFERENCE_KEY = 'wondermoney.crash-reports'

export type TelemetryPreferences = Readonly<{
  analytics: boolean
  crashReports: boolean
}>

function readSwitch(key: string): boolean {
  try {
    return SecureStore.getItem(key) !== 'off'
  } catch {
    return true
  }
}

function writeSwitch(key: string, on: boolean): void {
  try {
    SecureStore.setItem(key, on ? 'on' : 'off')
  } catch {
    // A failed write keeps the choice for this session; the account still holds it when signed in.
  }
}

let current: TelemetryPreferences | null = null
const listeners = new Set<() => void>()

/** The device's switches, read once from storage and kept in memory afterwards. */
export function readTelemetryPreferences(): TelemetryPreferences {
  current ??= Object.freeze({
    analytics: readSwitch(ANALYTICS_PREFERENCE_KEY),
    crashReports: readSwitch(CRASH_REPORTS_PREFERENCE_KEY),
  })
  return current
}

/** Changes one or both switches on this device; a value that is already set writes nothing. */
export function saveTelemetryPreferences(next: Partial<TelemetryPreferences>): void {
  const previous = readTelemetryPreferences()
  const analytics = next.analytics ?? previous.analytics
  const crashReports = next.crashReports ?? previous.crashReports
  if (analytics === previous.analytics && crashReports === previous.crashReports) return
  if (analytics !== previous.analytics) writeSwitch(ANALYTICS_PREFERENCE_KEY, analytics)
  if (crashReports !== previous.crashReports) writeSwitch(CRASH_REPORTS_PREFERENCE_KEY, crashReports)
  current = Object.freeze({ analytics, crashReports })
  for (const listener of listeners) listener()
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** The device's switches, re-rendering when they change. */
export function useDeviceTelemetryPreferences(): TelemetryPreferences {
  return useSyncExternalStore(subscribe, readTelemetryPreferences, readTelemetryPreferences)
}

/** Test seam: forget the in-memory copy so the next read goes to storage again. */
export function resetTelemetryPreferencesCache(): void {
  current = null
}
