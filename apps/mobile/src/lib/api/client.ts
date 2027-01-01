import type { ZodError } from 'zod'

import { captureError } from '@/lib/telemetry/error-reporting'

import type {
  TokenSnapshot,
  TokenSnapshotResult,
  TrustedUnauthorizedRecoveryResult,
} from '../auth/auth-recovery'
import { DeadlineExceededError } from '../async/with-deadline'
import {
  executeGuardedWrite,
  SessionOperationCancelledError,
  type SessionOperationLease,
  type SessionOperationScope,
} from '../auth/session-operation-scope'
import { describeContractDrift, type ContractDrift } from './contract-drift'
import { ApiError, MATCH_LINKS, REQUEST_KEY_IN_PROGRESS } from './errors'
import { parsePairedEntryQuestion } from './paired-entry-question'
import type { ApiErrorOptions, WriteDispatchState } from './errors'
import { requestLimitMs, STREAM_SILENCE_LIMIT_MS } from './request-limits'
import {
  parseCommonErrorEnvelope,
  type ReadEndpoint,
  type ReadMethod,
  type WriteEndpoint,
  type WriteMethod,
} from './runtime-schema'

/** The header the API reads an authenticator code from for a sensitive action. */
export const TOTP_CODE_HEADER = 'x-totp-code'

/**
 * The header that names a save, so that the API makes it once however often it is sent
 * (`useKeyedWrite`). It goes nowhere else: no URL, log, analytics event or crash report.
 */
export const REQUEST_KEY_HEADER = 'Idempotency-Key'

/**
 * The API waits about ten seconds itself before it says that the first request with a key is still
 * being worked on. Asked again that often, a second apart, and never past the request's own limit.
 */
const IN_PROGRESS_REPEATS = 3
const IN_PROGRESS_WAIT_MS = 1_000

export type HttpRequest = Readonly<{
  method: ReadMethod | WriteMethod
  path: string
  headers: Readonly<Record<string, string>>
  body?: unknown
  signal: AbortSignal
  tokenGeneration: number
  authAttempt: 0 | 1
  /** Defaults to 'json' (the entire read/write contract) when omitted. 'text' opts a single
   * request out of JSON parsing — used only by readRaw, for endpoints like CSV export that don't
   * return JSON at all. */
  responseType?: 'json' | 'text'
  /** Gets a 2xx body as decoded text while it arrives; the response then has no `body`. */
  onChunk?: (text: string) => void
}>

/** A read endpoint with no response schema — the caller gets the raw response text back
 * unparsed. For non-JSON endpoints (CSV export) that don't fit the schema-validated read/write
 * contract every other endpoint uses. */
export type RawReadEndpoint = Readonly<{
  method: ReadMethod
  path: string
}>

/** A POST whose answer is read while the server writes it (the assistant's chat). */
export type StreamEndpoint = Readonly<{ method: 'POST'; path: string }>

export type StreamOptions = Readonly<{
  body: unknown
  onChunk: (text: string) => void
  /** Aborted when the person stops the answer: the call then rejects with `cancelled`. */
  signal: AbortSignal
}>

export type HttpResponse = Readonly<{
  status: number
  body: unknown
}>

export type HttpTransport = Readonly<{
  request: (request: HttpRequest) => Promise<HttpResponse>
}>

export type AuthRecoveryCoordinatorPort = Readonly<{
  getTokenSnapshot: () => Promise<TokenSnapshotResult>
  refreshAfterUnauthorized: (failedSnapshot: TokenSnapshot) => Promise<TokenSnapshotResult>
  recoverTrustedUnauthorized: () => Promise<TrustedUnauthorizedRecoveryResult>
}>

export type ApiClientDependencies = Readonly<{
  transport: HttpTransport
  authRecovery: AuthRecoveryCoordinatorPort
  operationScope: SessionOperationScope
}>

export type WriteOptions<Value> = Readonly<{
  body?: unknown
  commit: (value: Value) => void
  /**
   * The authenticator code for an action the API gates on a fresh session and TOTP
   * (`requireSensitiveSession`), sent as `x-totp-code`, never in the URL or body.
   */
  totpCode?: string
  /** Sent as `Idempotency-Key`; only `useKeyedWrite` gives one. */
  requestKey?: string
  /**
   * Asked right before the request goes out, with the token it goes out with: false withholds it,
   * and the call rejects with `cancelled`. For a write that belongs to one session only.
   */
  canSend?: (accessToken: string) => boolean
}>

export type ApiClient = Readonly<{
  read: <Value>(endpoint: ReadEndpoint<Value>) => Promise<Value>
  write: <Value>(endpoint: WriteEndpoint<Value>, options: WriteOptions<Value>) => Promise<Value>
  readRaw: (endpoint: RawReadEndpoint) => Promise<string>
  stream: (endpoint: StreamEndpoint, options: StreamOptions) => Promise<void>
}>

const isStillWorkedOn = (response: HttpResponse): boolean => (
  response.status === 409 && parseCommonErrorEnvelope(response.body)?.code === REQUEST_KEY_IN_PROGRESS
)

/** Waits, or ends early with the request. */
const pause = (ms: number, signal: AbortSignal): Promise<void> => new Promise((resolve) => {
  const done = () => {
    clearTimeout(timer)
    signal.removeEventListener('abort', done)
    resolve()
  }
  const timer = setTimeout(done, ms)
  signal.addEventListener('abort', done)
})

const isCurrent = (scope: SessionOperationScope, lease: SessionOperationLease) => (
  !lease.signal.aborted && scope.isCurrent(lease)
)

/** `signal` is the request's own: aborted once its time is up, it was stopped, or the session ended. */
const assertCurrent = (scope: SessionOperationScope, lease: SessionOperationLease, signal: AbortSignal) => {
  if (signal.aborted || !isCurrent(scope, lease)) throw new ApiError('cancelled')
}

type RequestRun = Readonly<{
  /** Aborted once the time is up, a stop came, or the request failed. */
  signal: AbortSignal
  /** Gives the request its whole time again. */
  restartLimit: () => void
  /** From here a stop no longer settles the request early. */
  ignoreStops: () => void
}>

/**
 * Runs one whole request (the session check, the round trip, a token refresh, reading the body)
 * and settles with it, unless its time runs out (`DeadlineExceededError`) or one of `stops` aborts
 * (`SessionOperationCancelledError`) first: it settles then even if nothing below it ever answers.
 * `run` may still be going at that point: it must send nothing more, and what it ends with is
 * dropped.
 */
const withinLimit = async <Value>(
  limitMs: number,
  stops: readonly AbortSignal[],
  run: (request: RequestRun) => Promise<Value>,
): Promise<Value> => {
  if (stops.some((stop) => stop.aborted)) throw new SessionOperationCancelledError()
  const controller = new AbortController()
  let timer: ReturnType<typeof setTimeout> | undefined
  let stopsCount = true
  let settled = false
  let end: (error: Error) => void = () => {}
  const ended = new Promise<never>((_resolve, reject) => { end = reject })
  const restartLimit = () => {
    clearTimeout(timer)
    if (!settled) timer = setTimeout(() => { end(new DeadlineExceededError()) }, limitMs)
  }
  const onStop = () => {
    controller.abort()
    if (stopsCount) end(new SessionOperationCancelledError())
  }
  stops.forEach((stop) => stop.addEventListener('abort', onStop))
  restartLimit()
  try {
    return await Promise.race([
      run({ signal: controller.signal, restartLimit, ignoreStops: () => { stopsCount = false } }),
      ended,
    ])
  } catch (error: unknown) {
    controller.abort()
    throw error
  } finally {
    settled = true
    clearTimeout(timer)
    stops.forEach((stop) => stop.removeEventListener('abort', onStop))
  }
}

/** What a read or a stream that did not end by itself fails as. */
const unfinishedError = (error: unknown): unknown => {
  if (error instanceof DeadlineExceededError) return new ApiError('network')
  if (error instanceof SessionOperationCancelledError) return new ApiError('cancelled')
  return error
}

const throwTrustedAuthError = async (
  authRecovery: AuthRecoveryCoordinatorPort,
): Promise<never> => {
  let result: TrustedUnauthorizedRecoveryResult
  try {
    result = await authRecovery.recoverTrustedUnauthorized()
  } catch {
    throw new ApiError('auth-session', 401)
  }
  throw new ApiError(result.status === 'mfa-required' ? 'mfa-required' : 'auth-session', 401)
}

/**
 * A request for which there was no token to send it with, or whose token the server refused. An ended
 * session and a missing second factor say so; anything else is a check that got no answer, usually
 * because the server can't be reached, or a write whose session has been renewed since. That is no loss
 * of access, which is how `auth-session` reads. A write is marked as one that can't have been saved
 * (`pre-dispatch`).
 */
const throwNoTokenError = async (authRecovery: AuthRecoveryCoordinatorPort, options?: ApiErrorOptions): Promise<never> => {
  const result = await authRecovery.recoverTrustedUnauthorized().catch(() => null)
  if (result && result.status !== 'auth-session') {
    throw new ApiError(result.status === 'mfa-required' ? 'mfa-required' : 'auth-session', 401)
  }
  throw new ApiError('network', undefined, options)
}

const responseBodyForSchema = (
  method: ReadMethod | WriteMethod,
  response: HttpResponse,
): unknown => method === 'HEAD' || response.status === 204 ? undefined : response.body

/**
 * The app's only genuinely unexpected failure: the server answered
 * 2xx with a body the endpoint's own schema rejects, i.e. the API contract
 * drifted. Today that is invisible — it becomes the same generic failure state
 * as a dropped connection — which is exactly what crash/error reporting is for.
 *
 * What is reported is this app's own `ApiError`, whose message is a fixed string
 * per code with nothing interpolated into it. The Zod failure is deliberately
 * *not* reported: `ZodError.message` is a serialized dump of every issue,
 * including the received values, so on a drifting `/v1/accounts` it would carry
 * account names and balances into Sentry. Per the ADR that is a source-level
 * problem, not something `beforeSend` should be asked to rescue — so the unsafe
 * error simply never becomes the captured one.
 *
 * What it does carry is where the drift is: the route template and the schema paths of the
 * failing fields (`contract-drift.ts`), built from the endpoint's path literals and its schema's
 * field names, never from the response, so the report names the endpoint without a value.
 */
const parseSuccess = <Value>(
  endpoint: ReadEndpoint<Value> | WriteEndpoint<Value>,
  response: HttpResponse,
): Value => {
  let schemaError: ZodError | undefined
  try {
    const parsed = endpoint.schema.safeParse(responseBodyForSchema(endpoint.method, response))
    if (parsed.success) return parsed.data
    schemaError = parsed.error
  } catch {
    // The schema threw (a transform): only the route is known.
  }
  let contractDrift: ContractDrift | undefined
  try {
    contractDrift = describeContractDrift(endpoint, schemaError)
  } catch {
    contractDrift = undefined
  }
  const error = new ApiError('invalid-response', undefined, contractDrift ? { contractDrift } : undefined)
  captureError(error)
  throw error
}

/** Longest 400 message kept for a `keepsBadRequestMessage` endpoint; anything longer is dropped. */
const MAX_SERVER_MESSAGE_LENGTH = 500

/** The shape of the API's `ERROR_CODE` values; anything else is not kept. */
const SERVER_CODE = /^[a-z][a-z0-9_]{0,63}$/

/** Where in a request a refused value is (`body.actions[0].merchantId`); anything else is not kept. */
const REQUEST_PATH = /^body(?:\.[A-Za-z]{1,40}|\[\d{1,4}\]){1,6}$/

const readBadRequest = (response: HttpResponse): { serverCode?: string; serverMessage?: string } | undefined => {
  const envelope = parseCommonErrorEnvelope(response.body)
  const message = envelope?.message?.trim()
  const serverMessage = message && message.length <= MAX_SERVER_MESSAGE_LENGTH ? message : undefined
  const serverCode = envelope?.code && SERVER_CODE.test(envelope.code) ? envelope.code : undefined
  if (!serverMessage && !serverCode) return undefined
  return { ...(serverCode ? { serverCode } : {}), ...(serverMessage ? { serverMessage } : {}) }
}

const mapHttpFailure = (response: HttpResponse, options?: { keepsBadRequestMessage?: boolean }): never => {
  if (response.status === 400 && options?.keepsBadRequestMessage) {
    throw new ApiError('http', 400, readBadRequest(response))
  }
  if (response.status === 403) {
    const envelope = parseCommonErrorEnvelope(response.body)
    if (envelope?.code === 'demo_read_only') throw new ApiError('demo-forbidden', 403)
    // A household viewer reads shared data only; every shared write answers this.
    if (envelope?.code === 'household_read_only') throw new ApiError('household-read-only', 403)
    // An account shared with the caller to view only (#95); its writes answer this.
    if (envelope?.code === 'account_read_only') throw new ApiError('account-read-only', 403)
    if (envelope?.code === 'account_share_manager_required') throw new ApiError('account-share-manager-required', 403)
    if (envelope?.code === 'email_verification_required') throw new ApiError('email-verification-required', 403)
    if (envelope?.code === 'ai_allowance_exhausted') throw new ApiError('ai-allowance-exhausted', 403)
    if (envelope?.code === 'portfolio_link_held_by_member') {
      const linkedBy = envelope.details?.linkedBy
      throw new ApiError('portfolio-link-held', 403, typeof linkedBy === 'string' && linkedBy.trim().length > 0 ? { linkedBy: linkedBy.trim() } : undefined)
    }
  }
  // A 4xx keeps the API's code (a snake_case word from a fixed list), so a screen can tell
  // "the amount is too large" from "these are already linked" though both are a 400 or 409.
  const envelope = response.status >= 400 && response.status < 500 ? parseCommonErrorEnvelope(response.body) : undefined
  const code = envelope?.code
  const serverCode = code !== undefined && SERVER_CODE.test(code) ? code : undefined
  // A crypto wallet write names the address it refused; the API's error details are strings ("0").
  const index = envelope?.details?.addressIndex
  const indexValue = typeof index === 'string' && /^\d{1,6}$/.test(index) ? Number(index) : index
  const addressIndex = typeof indexValue === 'number' && Number.isSafeInteger(indexValue) && indexValue >= 0 ? indexValue : undefined
  // A refused match names what the bank's transaction is linked to, by kinds from a fixed list.
  const sentLinks = envelope?.details?.links
  const matchLinks = typeof sentLinks === 'string' ? MATCH_LINKS.filter((link) => sentLinks.split(',').includes(link)) : []
  const pairedEntryQuestion = serverCode === 'transfer_decision_required' ? parsePairedEntryQuestion(envelope?.details) : undefined
  const path = envelope?.details?.path
  const requestPath = typeof path === 'string' && REQUEST_PATH.test(path) ? path : undefined
  const sentMax = envelope?.details?.max
  const max = typeof sentMax === 'string' && /^\d{1,15}(\.\d{1,8})?$/.test(sentMax) ? Number(sentMax) : undefined
  const sentCurrency = envelope?.details?.currency
  const currency = typeof sentCurrency === 'string' && /^[A-Z]{3}$/.test(sentCurrency) ? sentCurrency : undefined
  if (serverCode === undefined && addressIndex === undefined) throw new ApiError('http', response.status)
  throw new ApiError('http', response.status, {
    ...(serverCode === undefined ? {} : { serverCode }),
    ...(addressIndex === undefined ? {} : { addressIndex }),
    ...(matchLinks.length === 0 ? {} : { matchLinks }),
    ...(pairedEntryQuestion === undefined ? {} : { pairedEntryQuestion }),
    ...(requestPath === undefined ? {} : { requestPath }),
    ...(max === undefined ? {} : { max }),
    ...(currency === undefined ? {} : { currency }),
  })
}

export const createApiClient = ({
  transport,
  authRecovery,
  operationScope,
}: ApiClientDependencies): ApiClient => {
  /** The token that replaced one the server refused a write with, until the server takes a request with it. */
  let renewedGeneration: number | null = null

  const dispatch = async (
    endpoint: ReadEndpoint<unknown> | WriteEndpoint<unknown> | RawReadEndpoint | StreamEndpoint,
    snapshot: TokenSnapshot,
    signal: AbortSignal,
    authAttempt: 0 | 1,
    { body, onChunk, requestKey, responseType, totpCode }: Pick<HttpRequest, 'body' | 'onChunk' | 'responseType'> & { requestKey?: string; totpCode?: string } = {},
  ): Promise<HttpResponse> => {
    const request: HttpRequest = {
      method: endpoint.method,
      path: endpoint.path,
      headers: {
        Authorization: `Bearer ${snapshot.accessToken}`,
        ...(totpCode ? { [TOTP_CODE_HEADER]: totpCode } : {}),
        ...(requestKey ? { [REQUEST_KEY_HEADER]: requestKey } : {}),
      },
      ...(body === undefined ? {} : { body }),
      signal,
      tokenGeneration: snapshot.tokenGeneration,
      authAttempt,
      ...(responseType === undefined ? {} : { responseType }),
      ...(onChunk === undefined ? {} : { onChunk }),
    }
    const response = await transport.request(request)
    if (response.status !== 401) renewedGeneration = null
    return response
  }

  /** Sends under the lease, within the endpoint's limit; a 401 is replayed once with the refreshed token. */
  const sendWithRefresh = async (
    endpoint: ReadEndpoint<unknown> | RawReadEndpoint | StreamEndpoint,
    lease: SessionOperationLease,
    requestOptions: Parameters<typeof dispatch>[4] = {},
    stops: readonly AbortSignal[] = [],
  ): Promise<HttpResponse> => {
    const { onChunk } = requestOptions
    const limitMs = onChunk ? STREAM_SILENCE_LIMIT_MS : requestLimitMs(endpoint)
    try {
      return await withinLimit(limitMs, [lease.signal, ...stops], async ({ ignoreStops, restartLimit, signal }) => {
        const options = onChunk ? {
          ...requestOptions,
          onChunk: (text: string) => {
            if (signal.aborted) return
            restartLimit()
            onChunk(text)
          },
        } : requestOptions
        // Finding out why a session was refused can end that session; the reason is still wanted.
        const throwAuthError = () => {
          ignoreStops()
          return throwTrustedAuthError(authRecovery)
        }
        const throwNoToken = () => {
          ignoreStops()
          return throwNoTokenError(authRecovery)
        }
        assertCurrent(operationScope, lease, signal)

        let initial: TokenSnapshotResult
        try {
          initial = await authRecovery.getTokenSnapshot()
        } catch {
          assertCurrent(operationScope, lease, signal)
          return throwNoToken()
        }
        assertCurrent(operationScope, lease, signal)
        if (initial.status === 'unavailable') return throwNoToken()

        let response: HttpResponse
        try {
          response = await dispatch(endpoint, initial.snapshot, signal, 0, options)
        } catch {
          assertCurrent(operationScope, lease, signal)
          throw new ApiError('network')
        }
        assertCurrent(operationScope, lease, signal)
        if (response.status !== 401) return response

        let refreshed: TokenSnapshotResult
        try {
          refreshed = await authRecovery.refreshAfterUnauthorized(initial.snapshot)
        } catch {
          assertCurrent(operationScope, lease, signal)
          return throwNoToken()
        }
        assertCurrent(operationScope, lease, signal)
        if (refreshed.status === 'unavailable') return throwNoToken()

        try {
          response = await dispatch(endpoint, refreshed.snapshot, signal, 1, options)
        } catch {
          assertCurrent(operationScope, lease, signal)
          throw new ApiError('network')
        }
        assertCurrent(operationScope, lease, signal)
        if (response.status === 401) return throwAuthError()
        return response
      })
    } catch (error: unknown) {
      throw unfinishedError(error)
    }
  }

  const read = async <Value>(endpoint: ReadEndpoint<Value>): Promise<Value> => {
    const response = await sendWithRefresh(endpoint, operationScope.capture())
    if (response.status >= 200 && response.status < 300) return parseSuccess(endpoint, response)
    return mapHttpFailure(response)
  }

  const readRaw = async (endpoint: RawReadEndpoint): Promise<string> => {
    const response = await sendWithRefresh(endpoint, operationScope.capture(), { responseType: 'text' })
    if (response.status >= 200 && response.status < 300) {
      return typeof response.body === 'string' ? response.body : ''
    }
    return mapHttpFailure(response)
  }

  const stream = async (endpoint: StreamEndpoint, { body, onChunk, signal }: StreamOptions): Promise<void> => {
    const lease = operationScope.capture()
    try {
      const response = await sendWithRefresh(endpoint, lease, { body, onChunk }, [signal])
      if (signal.aborted) throw new ApiError('cancelled')
      if (response.status < 200 || response.status >= 300) mapHttpFailure(response)
    } catch (error: unknown) {
      if (signal.aborted) throw new ApiError('cancelled')
      throw error
    }
  }

  const write = async <Value>(
    endpoint: WriteEndpoint<Value>,
    { body, canSend, commit, requestKey, totpCode }: WriteOptions<Value>,
  ): Promise<Value> => {
    let dispatchState: WriteDispatchState = 'pre-dispatch'
    try {
      return await executeGuardedWrite(
        operationScope,
        (leaseSignal) => withinLimit(requestLimitMs(endpoint), [leaseSignal], async ({ signal }) => {
          if (signal.aborted) throw new SessionOperationCancelledError()
          let initial: TokenSnapshotResult
          try {
            initial = await authRecovery.getTokenSnapshot()
          } catch {
            initial = { status: 'unavailable' }
          }
          if (signal.aborted) throw new SessionOperationCancelledError()
          if (initial.status === 'unavailable') return throwNoTokenError(authRecovery, { writeDispatchState: 'pre-dispatch' })
          if (canSend && !canSend(initial.snapshot.accessToken)) throw new SessionOperationCancelledError()

          let response: HttpResponse
          let repeats = 0
          for (;;) {
            try {
              // From this point the transport may have delivered the unsafe write.
              dispatchState = 'post-dispatch'
              response = await dispatch(endpoint, initial.snapshot, signal, 0, { body, requestKey, totpCode })
            } catch {
              if (signal.aborted) throw new SessionOperationCancelledError()
              throw new ApiError('network')
            }
            if (signal.aborted) throw new SessionOperationCancelledError()
            if (requestKey === undefined || repeats === IN_PROGRESS_REPEATS || !isStillWorkedOn(response)) break
            repeats += 1
            await pause(IN_PROGRESS_WAIT_MS, signal)
            if (signal.aborted) throw new SessionOperationCancelledError()
          }

          if (response.status === 401) {
            // The API answers `unauthorized` before it does any work, so nothing was saved, however long
            // finding out why takes. Any other 401 doesn't say so.
            const refusedSession = parseCommonErrorEnvelope(response.body)?.code === 'unauthorized'
            if (refusedSession) dispatchState = 'pre-dispatch'
            const refreshed = await authRecovery.refreshAfterUnauthorized(initial.snapshot)
              .catch((): TokenSnapshotResult => ({ status: 'unavailable' }))
            if (signal.aborted) throw new SessionOperationCancelledError()
            // A session that was renewed and is refused again is a loss of access, not one to try again.
            const refusedAgain = refreshed.status === 'available' && renewedGeneration === initial.snapshot.tokenGeneration
            if (refreshed.status === 'available') renewedGeneration = refreshed.snapshot.tokenGeneration
            // Trusted recovery remains the sole classifier for this 401.
            return refusedSession && !refusedAgain
              ? throwNoTokenError(authRecovery, { writeDispatchState: dispatchState })
              : throwTrustedAuthError(authRecovery)
          }
          const accepted = endpoint.successStatuses
            ? endpoint.successStatuses.includes(response.status)
            : response.status >= 200 && response.status < 300
          if (accepted) return parseSuccess(endpoint, response)
          // The first request with this key may yet be saved, whatever a later one was refused for.
          if (requestKey !== undefined && (repeats > 0 || isStillWorkedOn(response))) throw new ApiError('network')
          return mapHttpFailure(response, endpoint)
        }),
        commit,
      )
    } catch (error: unknown) {
      if (error instanceof SessionOperationCancelledError) {
        throw new ApiError('cancelled', undefined, { writeDispatchState: dispatchState })
      }
      // Out of time: an ambiguous failure like a lost connection. A write that never left the
      // phone, or was refused, says so, since nothing can have been saved.
      if (error instanceof DeadlineExceededError) {
        throw new ApiError('network', undefined, dispatchState === 'pre-dispatch' ? { writeDispatchState: dispatchState } : undefined)
      }
      throw error
    }
  }

  return { read, write, readRaw, stream }
}
