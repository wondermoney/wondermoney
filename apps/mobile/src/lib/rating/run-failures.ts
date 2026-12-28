import { isCancelledError } from '@tanstack/react-query'

import { ApiError } from '@/lib/api/errors'

/**
 * Whether something has failed since the app started, so that the rating prompt never follows an
 * error (#2089). One flag in memory: nothing about the failure is kept, and the next start of the
 * app begins without it.
 *
 * React Query's caches report every failed query and mutation (`lib/query/query-client.ts`). Code that
 * calls the API without them and catches the error has to call `noteFailure` itself.
 */
let failed = false

/** Answers that are not a failure the person met: a cancelled request, a second factor still due, a route (404) or feature (501, `feature_disabled`) this server does not have. */
function isExpectedAnswer(error: unknown): boolean {
  if (isCancelledError(error)) return true
  if (!(error instanceof ApiError)) return false
  return error.code === 'cancelled' || error.code === 'mfa-required' || error.status === 404 || error.status === 501 || error.serverCode === 'feature_disabled'
}

export function noteFailure(error?: unknown): void {
  if (!isExpectedAnswer(error)) failed = true
}

export function hasAnythingFailed(): boolean {
  return failed
}

/** For tests: a new start of the app. */
export function resetFailures(): void {
  failed = false
}
