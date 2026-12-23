import { type AnalyticsEventProperties, importReasonFromReadCode, importReasonFromStatus } from '@wondermoney/shared/analytics'

import { ApiError, type ApiErrorCode } from '@/lib/api/errors'

type Failure = AnalyticsEventProperties<'import_failed'>

/** The refusals the client already names, whatever their status. */
const REASON_BY_API_ERROR: Partial<Record<ApiErrorCode, NonNullable<Failure['reason']>>> = {
  'account-read-only': 'access_denied',
  'ai-allowance-exhausted': 'allowance_exhausted',
  'auth-session': 'access_denied',
  'demo-forbidden': 'access_denied',
  'email-verification-required': 'verification_required',
  'household-read-only': 'access_denied',
  // The server answered, but not with what this build expects.
  'invalid-response': 'server_error',
  'mfa-required': 'access_denied',
}

/**
 * Why a request of an import failed, by the phase or step it belongs to. Classifications only:
 * never copy fields or messages from an error into telemetry.
 */
export function importFailureReason(error: unknown, at: NonNullable<Failure['phase']> | Exclude<Failure['step'], 'upload'>): NonNullable<Failure['reason']> {
  if (!(error instanceof ApiError)) return 'unknown'
  if (error.code === 'network') return 'network'
  if (error.status === 413) return 'size_limit'
  // Storage answers a file PUT, not the API: any refusal there is storage's.
  if (at === 'file_put') {
    if (error.code !== 'http' || error.status === undefined) return 'unknown'
    return error.status === 429 ? 'rate_limited' : 'storage'
  }
  const named = REASON_BY_API_ERROR[error.code]
  if (named) return named
  if (error.code !== 'http') return 'unknown'
  if (error.serverCode === 'statement_too_large') return 'size_limit'
  if (error.serverCode === 'feature_disabled') return 'feature_disabled'
  const step = at === 'presign' || at === 'import_start' ? 'upload' : at
  return importReasonFromReadCode(error.serverCode) ?? importReasonFromStatus(error.status, step) ?? 'unknown'
}
