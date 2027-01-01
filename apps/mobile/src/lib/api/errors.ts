import { formatContractDrift, type ContractDrift } from './contract-drift'
import type { PairedEntryQuestion } from './paired-entry-question'

export type ApiErrorCode =
  | 'demo-forbidden'
  | 'household-read-only'
  | 'account-read-only'
  | 'account-share-manager-required'
  | 'email-verification-required'
  | 'ai-allowance-exhausted'
  | 'portfolio-link-held'
  | 'auth-session'
  | 'mfa-required'
  | 'cancelled'
  | 'invalid-response'
  | 'network'
  | 'http'

export type WriteDispatchState = 'pre-dispatch' | 'post-dispatch'

/** What can keep the bank's transaction from being matched (`transaction_match_linked`). */
export const MATCH_LINKS = ['loan_repayment', 'reimbursement', 'expense_group', 'installment', 'goal', 'transfer'] as const
export type MatchLink = (typeof MATCH_LINKS)[number]

export type ApiErrorOptions = Readonly<{
  writeDispatchState?: WriteDispatchState
  /** `portfolio-link-held` only: the display name of the member who holds the link. */
  linkedBy?: string
  /** A 400's `message`, kept only for an endpoint that opts in (`keepsBadRequestMessage`). */
  serverMessage?: string
  /** `http` 4xx only: the API's machine-readable `code` (`reimbursement_amount_exceeded`). */
  serverCode?: string
  /** `http` only: `details.links`, what the bank's transaction of a refused match is linked to. */
  matchLinks?: readonly MatchLink[]
  /** `http` only: `details` of `transfer_decision_required`, when a new amount is what is asked about. */
  pairedEntryQuestion?: PairedEntryQuestion
  /** `http` only: `details.addressIndex`, which address of a crypto wallet write the error is about. */
  addressIndex?: number
  /** `http` 4xx only: `details.path`, where in the request what was refused is (`body.actions[0].merchantId`). */
  requestPath?: string
  /** `http` 4xx only: `details.max`, the limit a refused write went past (`rule_limit_reached`). */
  max?: number
  /** `http` 4xx only: `details.currency`, the currency `max` is in when it is an amount (`transaction_amount_above_original`). */
  currency?: string
  /** `invalid-response` only: the route template and schema paths of the response that failed (`contract-drift.ts`). */
  contractDrift?: ContractDrift
}>

const diagnosticMessages: Record<ApiErrorCode, string> = {
  'demo-forbidden': 'This action is unavailable in demo mode.',
  'household-read-only': 'This household member has view-only access.',
  'account-read-only': 'This account is shared with this member to view only.',
  'account-share-manager-required': "Only the account's owner or the household owner can change its sharing.",
  'email-verification-required': 'This action requires a verified email address.',
  'ai-allowance-exhausted': "Today's allowance for this AI feature is used up.",
  'portfolio-link-held': 'The portfolio is linked to an account only another household member can see.',
  'auth-session': 'The authenticated session could not be used.',
  'mfa-required': 'Multi-factor authentication is required.',
  cancelled: 'The operation was cancelled.',
  'invalid-response': 'The server response was invalid.',
  network: 'The network request failed.',
  http: 'The server request failed.',
}

/** A deliberately lossy error boundary: only classification and HTTP status survive. */
export class ApiError extends Error {
  readonly code: ApiErrorCode
  readonly status?: number
  readonly writeDispatchState?: WriteDispatchState
  /**
   * `portfolio-link-held` only: who holds the link, for "Already linked by {name}". The one value
   * from a response body this boundary keeps. It is non-enumerable and never in the message, so
   * an error report that serializes the error's own fields does not carry a member's name.
   */
  readonly linkedBy?: string
  /**
   * A 400's own `message`, kept only for an endpoint whose 400s the API words for the person
   * (`WriteEndpoint.keepsBadRequestMessage`), such as a refused SimpleFIN setup token. Same rules
   * as `linkedBy`: non-enumerable and never in `message`, so an error report does not carry it.
   */
  readonly serverMessage?: string
  /**
   * `http` 4xx only: the API's stable machine-readable reason (`ERROR_CODE` in the API), for the
   * screens that word one failure differently from another with the same status. A fixed
   * vocabulary of snake_case words, never prose or a value from the request. Non-enumerable, like
   * `linkedBy`, so equality checks and serialized reports see the same error as before.
   */
  readonly serverCode?: string
  /** `http` only: what the bank's transaction of a refused match is linked to (`details.links`), from a fixed list of kinds. */
  readonly matchLinks?: readonly MatchLink[]
  /** `http` only: what is asked about the entry added with a transfer. Its amounts are the person's, so it is non-enumerable and never in `message`. */
  readonly pairedEntryQuestion?: PairedEntryQuestion
  /** `http` only: the index of the crypto wallet address a 400 is about (`details.addressIndex`). */
  readonly addressIndex?: number
  /** `http` 4xx only: where in the request what was refused is (`details.path`); field names and positions, never a value. */
  readonly requestPath?: string
  /** `http` 4xx only: the limit a refused write went past (`details.max`). */
  readonly max?: number
  /** `http` 4xx only: the currency `max` is in when it is an amount (`details.currency`). */
  readonly currency?: string
  /**
   * `invalid-response` only: which endpoint's response failed its schema, and where. Built from the
   * route template and the schema's own field names, never from the response (`contract-drift.ts`),
   * so it is also in `message`, where a crash report reads it.
   */
  readonly contractDrift?: ContractDrift

  constructor(code: ApiErrorCode, status?: number, options?: ApiErrorOptions) {
    const drift = code === 'invalid-response' ? options?.contractDrift : undefined
    super(drift ? `${diagnosticMessages[code]} ${formatContractDrift(drift)}` : diagnosticMessages[code])
    this.name = 'ApiError'
    this.code = code
    if (status !== undefined) this.status = status
    if (options?.writeDispatchState !== undefined) this.writeDispatchState = options.writeDispatchState
    if (options?.linkedBy !== undefined) Object.defineProperty(this, 'linkedBy', { value: options.linkedBy, enumerable: false, configurable: true })
    if (options?.serverMessage !== undefined) Object.defineProperty(this, 'serverMessage', { value: options.serverMessage, enumerable: false, configurable: true })
    if (options?.serverCode !== undefined) Object.defineProperty(this, 'serverCode', { value: options.serverCode, enumerable: false, configurable: true })
    if (options?.matchLinks !== undefined) Object.defineProperty(this, 'matchLinks', { value: options.matchLinks, enumerable: false, configurable: true })
    if (options?.pairedEntryQuestion !== undefined) Object.defineProperty(this, 'pairedEntryQuestion', { value: options.pairedEntryQuestion, enumerable: false, configurable: true })
    if (options?.addressIndex !== undefined) Object.defineProperty(this, 'addressIndex', { value: options.addressIndex, enumerable: false, configurable: true })
    if (options?.requestPath !== undefined) Object.defineProperty(this, 'requestPath', { value: options.requestPath, enumerable: false, configurable: true })
    if (options?.max !== undefined) Object.defineProperty(this, 'max', { value: options.max, enumerable: false, configurable: true })
    if (options?.currency !== undefined) Object.defineProperty(this, 'currency', { value: options.currency, enumerable: false, configurable: true })
    if (drift !== undefined) Object.defineProperty(this, 'contractDrift', { value: drift, enumerable: false, configurable: true })
  }
}

export const isPostDispatchCancellation = (error: unknown): error is ApiError & { writeDispatchState: 'post-dispatch' } => (
  error instanceof ApiError
  && error.code === 'cancelled'
  && error.writeDispatchState === 'post-dispatch'
)

/**
 * A save that never left the phone: the session check before it got no answer, or not in time. Or one
 * the server refused because the session was no longer good, which has been renewed since or could not be
 * for want of an answer. Its code is `network` like any other save without an answer, but nothing can have
 * been saved, and it can be tried again.
 */
export const isUnsentWrite = (error: unknown): boolean => (
  error instanceof ApiError && error.code === 'network' && error.writeDispatchState === 'pre-dispatch'
)

/**
 * A save that was sent and got no usable answer: it may have been made, or still be on its way.
 * Repeating it is only safe when it sets something rather than adding it. A 501 is an answer: the
 * server has the feature off and tried nothing.
 */
export const mayHaveBeenSaved = (error: unknown): boolean => error instanceof ApiError && !isUnsentWrite(error) && (
  error.code === 'network' || error.code === 'invalid-response' || isPostDispatchCancellation(error)
  || (error.code === 'http' && (error.status ?? 0) >= 500 && error.status !== 501)
)

/** Codes of a read the server answered with a refusal, or that leave nothing to trust. */
const REFUSED_READ: ReadonlySet<ApiErrorCode> = new Set([
  'demo-forbidden', 'household-read-only', 'account-read-only', 'account-share-manager-required',
  'email-verification-required', 'auth-session', 'mfa-required', 'invalid-response',
])

/**
 * Whether what was read before stays on the page after this read failed. It does when the server could
 * not be reached or had a fault of its own; not when it refused the read or no longer has it.
 */
export const keepsLastRead = (error: unknown): boolean => !(error instanceof ApiError)
  || !(REFUSED_READ.has(error.code) || (error.code === 'http' && [401, 403, 404, 410].includes(error.status ?? 0)))

/**
 * A read the API itself refused. A proxy in front of it can answer 403 or 404 too, and a captive
 * portal a page that isn't an answer; neither says anything about the person's access.
 */
export const refusedByApi = (error: unknown): boolean => error instanceof ApiError && !keepsLastRead(error)
  && error.code !== 'invalid-response' && (error.code !== 'http' || error.serverCode !== undefined)

/** 409: the first request with this `Idempotency-Key` is still being worked on. */
export const REQUEST_KEY_IN_PROGRESS = 'request_key_in_progress'

/** 422: this `Idempotency-Key` already saved something else, so the earlier save did arrive. */
export const isRequestKeyReused = (error: unknown): boolean => (
  error instanceof ApiError && error.code === 'http' && error.status === 422 && error.serverCode === 'request_key_reused'
)

/**
 * A request the server's schema refused before anything ran (`bad_request`), as a server older
 * than the app answers a value it does not know. Nothing was written. A 400 with its own code is
 * a decision about the request and is not one of these.
 */
export const isValidationRefusal = (error: unknown): boolean => (
  error instanceof ApiError && error.code === 'http' && error.status === 400 && error.serverCode === 'bad_request'
)
