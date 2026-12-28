import { nativeApplicationVersion } from 'expo-application'

import { localCalendarDay } from '@/lib/dates/transaction-date'
import { readRatingProgress, readRatingRequest, rememberRatingRequest } from '@/lib/rating/rating-record'
import { isRatingDue } from '@/lib/rating/rating-rule'
import { hasAnythingFailed } from '@/lib/rating/run-failures'
import { nativeStoreReview, type StoreReviewPort } from '@/lib/rating/store-review'
import { captureAnalyticsEvent } from '@/lib/telemetry/analytics'

/**
 * Asks the system for its rating prompt if the rule allows it. The request is written down before it
 * is made, so a crash or a closed app never leads to a second one, and analytics hears only that
 * it was made: whether the prompt showed, and what the person did, is not known.
 */
export async function requestRatingIfDue({
  synced,
  stillQuiet,
  storeReview = nativeStoreReview,
  version = nativeApplicationVersion,
  now = () => new Date(),
}: Readonly<{
  /** Home shows transactions a bank sync brought. */
  synced: boolean
  /** Asked again after the wait on the native module: the person may have moved on. */
  stillQuiet: () => boolean
  storeReview?: StoreReviewPort
  version?: string | null
  now?: () => Date
}>): Promise<void> {
  const { openedDays, imported } = readRatingProgress()
  const due = isRatingDue({
    broughtData: synced || imported,
    lastRequest: readRatingRequest(),
    openedDays,
    today: localCalendarDay(now()),
    version,
  })
  if (!due || version === null || hasAnythingFailed() || !(await storeReview.isAvailable())) return
  if (!stillQuiet() || hasAnythingFailed() || !rememberRatingRequest(version, now())) return
  captureAnalyticsEvent('rating_prompt_requested')
  await storeReview.request()
}
