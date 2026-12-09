import type { AnalyticsEventProperties } from '@wondermoney/shared/analytics'

import { ApiError } from '@/lib/api/errors'

type Failure = AnalyticsEventProperties<'import_failed'>

/** Classifications only: never copy fields or messages from an error into telemetry. */
export function importFailureReason(error: unknown, phase: NonNullable<Failure['phase']>): NonNullable<Failure['reason']> {
  if (!(error instanceof ApiError)) return 'unknown'
  if (error.status === 413) return 'size_limit'
  if (phase !== 'file_put') {
    if (error.code === 'email-verification-required') return 'verification_required'
    if (error.code === 'ai-allowance-exhausted') return 'allowance_exhausted'
    if (error.code === 'http' && error.serverCode === 'statement_too_large') return 'size_limit'
  }
  if (error.code === 'network') return 'network'
  if (error.code === 'http' && error.status === 429) return 'rate_limited'
  if (phase === 'file_put' && error.code === 'http' && error.status !== undefined) return 'storage'
  return 'unknown'
}
