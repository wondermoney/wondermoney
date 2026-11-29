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
/**
 * The switches turned off on this device whose save to the account failed (offline, a server
 * error), comma-separated: they stay off here, and the account's "on" does not undo them, until a
 * save succeeds.
 */
export const UNSAVED_PREFERENCE_KEY = 'wondermoney.telemetry-unsaved'

export type TelemetrySwitch = 'analytics' | 'crashReports'

export type TelemetryPreferences = Readonly<{
  analytics: boolean
  crashReports: boolean
}>

export type DeviceTelemetryPreferences = TelemetryPreferences & Readonly<{
  /**
   * Which switches have a choice stored on this device: the person's own, or the account's last
   * copy. A signed-in person on a new device has none until the account answers, and the app waits
   * for it before starting PostHog or Sentry (`use-telemetry-preferences.ts`).
   */
  stored: Readonly<Record<TelemetrySwitch, boolean>>
  unsaved: readonly TelemetrySwitch[]
}>

function readRaw(key: string): string | null {
  try {
    const value: unknown = SecureStore.getItem(key)
    return typeof value === 'string' ? value : null
  } catch {
    return null
  }
}

function readUnsaved(): TelemetrySwitch[] {
  const raw = readRaw(UNSAVED_PREFERENCE_KEY) ?? ''
  return raw.split(',').filter((item): item is TelemetrySwitch => item === 'analytics' || item === 'crashReports')
}

function writeSwitch(key: string, on: boolean): void {
  try {
    SecureStore.setItem(key, on ? 'on' : 'off')
  } catch {
    // A failed write keeps the choice for this session; the account still holds it when signed in.
  }
}

let current: DeviceTelemetryPreferences | null = null
const listeners = new Set<() => void>()

/** The device's switches, read once from storage and kept in memory afterwards. */
export function readTelemetryPreferences(): DeviceTelemetryPreferences {
  if (current) return current
  const analytics = readRaw(ANALYTICS_PREFERENCE_KEY)
  const crashReports = readRaw(CRASH_REPORTS_PREFERENCE_KEY)
  current = Object.freeze({
    analytics: analytics !== 'off',
    crashReports: crashReports !== 'off',
    stored: Object.freeze({ analytics: analytics !== null, crashReports: crashReports !== null }),
    unsaved: Object.freeze(readUnsaved()),
  })
  return current
}

function publish(next: DeviceTelemetryPreferences): void {
  current = Object.freeze(next)
  for (const listener of listeners) listener()
}

/** Sets one or both switches on this device, and so stores a choice for them. */
export function saveTelemetryPreferences(next: Partial<TelemetryPreferences>): void {
  const previous = readTelemetryPreferences()
  const analytics = next.analytics ?? previous.analytics
  const crashReports = next.crashReports ?? previous.crashReports
  const stored = {
    analytics: previous.stored.analytics || next.analytics !== undefined,
    crashReports: previous.stored.crashReports || next.crashReports !== undefined,
  }
  if (
    analytics === previous.analytics && crashReports === previous.crashReports
    && stored.analytics === previous.stored.analytics && stored.crashReports === previous.stored.crashReports
  ) return
  if (next.analytics !== undefined) writeSwitch(ANALYTICS_PREFERENCE_KEY, analytics)
  if (next.crashReports !== undefined) writeSwitch(CRASH_REPORTS_PREFERENCE_KEY, crashReports)
  publish({ ...previous, analytics, crashReports, stored: Object.freeze(stored) })
}

/** Marks a switch whose "off" could not be saved to the account, or clears the mark once it was. */
export function setTelemetryUnsaved(which: TelemetrySwitch, unsaved: boolean): void {
  const previous = readTelemetryPreferences()
  if (previous.unsaved.includes(which) === unsaved) return
  const next = unsaved ? [...previous.unsaved, which] : previous.unsaved.filter((item) => item !== which)
  try {
    SecureStore.setItem(UNSAVED_PREFERENCE_KEY, next.join(','))
  } catch {
    // Kept for this session.
  }
  publish({ ...previous, unsaved: Object.freeze(next) })
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** The device's switches, re-rendering when they change. */
export function useDeviceTelemetryPreferences(): DeviceTelemetryPreferences {
  return useSyncExternalStore(subscribe, readTelemetryPreferences, readTelemetryPreferences)
}

/** Test seam: forget the in-memory copy so the next read goes to storage again. */
export function resetTelemetryPreferencesCache(): void {
  current = null
}
