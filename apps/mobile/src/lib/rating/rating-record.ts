import * as SecureStore from 'expo-secure-store'

import { localCalendarDay } from '@/lib/dates/transaction-date'

import { OPENED_DAYS_NEEDED, type RatingRequest } from './rating-rule'

/**
 * All that the rating prompt keeps, on this phone only and never sent anywhere (SecureStore, the
 * one key-value store wired into the app; none of it is secret):
 *
 * - `wondermoney.rating.progress`: on how many different days the app was opened, counted no
 *   further than the rule needs, the last of those days until then, and whether an import has
 *   brought data. It is about the person signed in, so it is cleared when their session ends or another
 *   account takes over. Who that was is not kept: signing in again starts the count again.
 * - `wondermoney.rating.request`: the app version and the day the system was last asked to show the
 *   prompt. It is about this phone, whose store account the prompt belongs to, so it stays.
 *
 * That a bank sync brought data is not kept: Home shows it (`use-rating-prompt.ts`).
 */
export const RATING_PROGRESS_KEY = 'wondermoney.rating.progress'
export const RATING_REQUEST_KEY = 'wondermoney.rating.request'

type Progress = Readonly<{ days: number; lastDay?: string; imported?: true }>

const NO_PROGRESS: Progress = { days: 0 }

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null

function readProgress(): Progress {
  try {
    const value: unknown = JSON.parse(SecureStore.getItem(RATING_PROGRESS_KEY) ?? 'null')
    if (!isObject(value) || typeof value.days !== 'number') return NO_PROGRESS
    return {
      days: value.days,
      ...(typeof value.lastDay === 'string' ? { lastDay: value.lastDay } : {}),
      ...(value.imported === true ? { imported: true } : {}),
    }
  } catch {
    return NO_PROGRESS
  }
}

function writeProgress(next: Progress): void {
  try {
    SecureStore.setItem(RATING_PROGRESS_KEY, JSON.stringify(next))
  } catch {
    // Not kept: the prompt comes later, or never, which is harmless.
  }
}

/** The app is open today. Once the rule has its days, nothing more is written. */
export function rememberOpenedDay(now = new Date()): void {
  const progress = readProgress()
  const today = localCalendarDay(now)
  if (progress.days >= OPENED_DAYS_NEEDED || progress.lastDay === today) return
  const days = progress.days + 1
  writeProgress({ days, ...(days < OPENED_DAYS_NEEDED ? { lastDay: today } : {}), ...(progress.imported ? { imported: true } : {}) })
}

/** An import on this phone wrote rows. */
export function rememberImportedData(): void {
  const progress = readProgress()
  if (!progress.imported) writeProgress({ ...progress, imported: true })
}

export function readRatingProgress(): Readonly<{ openedDays: number; imported: boolean }> {
  const { days, imported } = readProgress()
  return { openedDays: days, imported: imported === true }
}

/** The session ended, or belongs to someone else: whoever signs in on this phone starts from nothing. */
export function forgetRatingProgress(): void {
  try {
    void SecureStore.deleteItemAsync(RATING_PROGRESS_KEY)?.catch(() => undefined)
  } catch {
    // No store to clear.
  }
}

/** The last request; a store that cannot be read says so, since "never" would ask again. */
export function readRatingRequest(): RatingRequest | null | 'unreadable' {
  try {
    const raw = SecureStore.getItem(RATING_REQUEST_KEY)
    if (raw === null) return null
    const value: unknown = JSON.parse(raw)
    return isObject(value) && typeof value.version === 'string' && typeof value.day === 'string'
      ? { version: value.version, day: value.day }
      : 'unreadable'
  } catch {
    return 'unreadable'
  }
}

/** Written before the request is made. False when it could not be kept: then nobody is asked. */
export function rememberRatingRequest(version: string, now = new Date()): boolean {
  try {
    SecureStore.setItem(RATING_REQUEST_KEY, JSON.stringify({ version, day: localCalendarDay(now) } satisfies RatingRequest))
    return true
  } catch {
    return false
  }
}
