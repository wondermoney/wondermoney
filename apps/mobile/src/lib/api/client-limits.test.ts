import { z } from 'zod'

import { createSessionOperationScope } from '../auth/session-operation-scope'
import { createApiClient, type AuthRecoveryCoordinatorPort, type HttpRequest, type HttpResponse } from './client'
import { ApiError, isPostDispatchCancellation, isUnsentWrite } from './errors'
import { createFetchTransport } from './fetch-transport'
import { REQUEST_LIMIT_MS, STREAM_SILENCE_LIMIT_MS } from './request-limits'
import { readEndpoint, writeEndpoint } from './runtime-schema'

jest.mock('@/lib/telemetry/error-reporting', () => ({ captureError: jest.fn() }))

const never = () => new Promise<never>(() => undefined)

const deferred = <Value,>() => {
  let resolve!: (value: Value) => void
  const promise = new Promise<Value>((settle) => { resolve = settle })
  return { promise, resolve }
}

const token = (accessToken = 'token-0', tokenGeneration = 0) => ({
  status: 'available' as const,
  snapshot: { accessToken, tokenGeneration },
})

const save = writeEndpoint({ method: 'POST', path: '/v1/loan', schema: z.object({ saved: z.boolean() }) })
const list = readEndpoint({ method: 'GET', path: '/v1/loan', schema: z.object({ loans: z.array(z.string()) }) })

const setup = (request: (request: HttpRequest) => Promise<HttpResponse>) => {
  const authRecovery: jest.Mocked<AuthRecoveryCoordinatorPort> = {
    getTokenSnapshot: jest.fn(async () => token()),
    refreshAfterUnauthorized: jest.fn(async (_failedSnapshot) => token('token-1', 1)),
    recoverTrustedUnauthorized: jest.fn(async () => ({ status: 'auth-session' as const })),
  }
  const scope = createSessionOperationScope()
  const transport = { request: jest.fn(request) }
  return { authRecovery, client: createApiClient({ transport, authRecovery, operationScope: scope }), scope, transport }
}

/** The outcome so far: undefined while the call is still waiting. */
const watch = (call: Promise<unknown>) => {
  const seen: { outcome?: unknown } = {}
  void call.then((value) => { seen.outcome = value }, (error: unknown) => { seen.outcome = error })
  return seen
}

describe('the time limit of a request', () => {
  beforeEach(() => jest.useFakeTimers())
  afterEach(() => {
    // Nothing a request started may still be running once it has settled.
    expect(jest.getTimerCount()).toBe(0)
    jest.useRealTimers()
  })

  it('ends a save the server never answers as a lost connection, once, and not before the limit', async () => {
    const { client, transport } = setup(never)
    const commit = jest.fn()
    const seen = watch(client.write(save, { body: {}, commit }))

    await jest.advanceTimersByTimeAsync(REQUEST_LIMIT_MS - 1)
    expect(seen.outcome).toBeUndefined()
    await jest.advanceTimersByTimeAsync(1)

    expect(seen.outcome).toEqual(new ApiError('network'))
    // It was sent, so it may have been saved.
    expect(isUnsentWrite(seen.outcome)).toBe(false)
    expect(isPostDispatchCancellation(seen.outcome)).toBe(false)
    expect(transport.request.mock.calls[0]![0].signal.aborted).toBe(true)
    expect(transport.request).toHaveBeenCalledTimes(1)
    expect(commit).not.toHaveBeenCalled()
  })

  it('drops an answer that comes after the limit', async () => {
    const answer = deferred<HttpResponse>()
    const { client, transport } = setup(() => answer.promise)
    const commit = jest.fn()
    const seen = watch(client.write(save, { body: {}, commit }))
    await jest.advanceTimersByTimeAsync(REQUEST_LIMIT_MS)

    answer.resolve({ status: 200, body: { saved: true } })
    await jest.advanceTimersByTimeAsync(REQUEST_LIMIT_MS)

    expect(seen.outcome).toMatchObject({ code: 'network' })
    expect(commit).not.toHaveBeenCalled()
    expect(transport.request).toHaveBeenCalledTimes(1)
  })

  it('does not sign anyone out over a late 401', async () => {
    const answer = deferred<HttpResponse>()
    const { authRecovery, client } = setup(() => answer.promise)
    watch(client.write(save, { body: {}, commit: jest.fn() }))
    await jest.advanceTimersByTimeAsync(REQUEST_LIMIT_MS)
    answer.resolve({ status: 401, body: undefined })
    await jest.advanceTimersByTimeAsync(0)
    expect(authRecovery.refreshAfterUnauthorized).not.toHaveBeenCalled()
    expect(authRecovery.recoverTrustedUnauthorized).not.toHaveBeenCalled()
  })

  it('counts reading the body, not only the headers', async () => {
    const fetchImpl = jest.fn(async () => ({ status: 200, text: never }) as unknown as Response)
    const { client } = setup(createFetchTransport({ baseUrl: 'https://api.example.test', fetchImpl: fetchImpl as unknown as typeof fetch }).request)
    const saving = watch(client.write(save, { body: {}, commit: jest.fn() }))
    const reading = watch(client.read(list))
    await jest.advanceTimersByTimeAsync(REQUEST_LIMIT_MS)
    expect(saving.outcome).toMatchObject({ code: 'network' })
    expect(reading.outcome).toMatchObject({ code: 'network' })
    expect(fetchImpl).toHaveBeenCalledTimes(2)
  })

  it('counts the session check, and never sends a save whose check came back too late', async () => {
    const check = deferred<ReturnType<typeof token>>()
    const { authRecovery, client, transport } = setup(async () => ({ status: 200, body: { saved: true } }))
    authRecovery.getTokenSnapshot.mockReturnValueOnce(check.promise)
    const commit = jest.fn()
    const seen = watch(client.write(save, { body: {}, commit }))
    await jest.advanceTimersByTimeAsync(REQUEST_LIMIT_MS)
    expect(seen.outcome).toMatchObject({ code: 'network' })
    expect(isUnsentWrite(seen.outcome)).toBe(true)

    check.resolve(token())
    await jest.advanceTimersByTimeAsync(REQUEST_LIMIT_MS)
    expect(transport.request).not.toHaveBeenCalled()
    expect(commit).not.toHaveBeenCalled()
  })

  it('counts the token refresh after a refused save, which was not saved but is not known to be', async () => {
    const { authRecovery, client, transport } = setup(async () => ({ status: 401, body: undefined }))
    authRecovery.refreshAfterUnauthorized.mockImplementation(never)
    const seen = watch(client.write(save, { body: {}, commit: jest.fn() }))
    await jest.advanceTimersByTimeAsync(REQUEST_LIMIT_MS)
    expect(seen.outcome).toMatchObject({ code: 'network' })
    expect(transport.request).toHaveBeenCalledTimes(1)
  })

  it('ends a save at once when the session ends meanwhile, and a late answer still commits nothing', async () => {
    const answer = deferred<HttpResponse>()
    const { client, scope, transport } = setup(() => answer.promise)
    const commit = jest.fn()
    const seen = watch(client.write(save, { body: {}, commit }))
    await jest.advanceTimersByTimeAsync(1_000)

    scope.invalidate()
    await jest.advanceTimersByTimeAsync(0)
    expect(isPostDispatchCancellation(seen.outcome)).toBe(true)
    expect(transport.request.mock.calls[0]![0].signal.aborted).toBe(true)
    expect(jest.getTimerCount()).toBe(0)

    answer.resolve({ status: 200, body: { saved: true } })
    await jest.advanceTimersByTimeAsync(REQUEST_LIMIT_MS)
    expect(seen.outcome).toMatchObject({ code: 'cancelled' })
    expect(commit).not.toHaveBeenCalled()
  })

  it('leaves nothing behind on the session after a request that was answered', async () => {
    const { client, scope } = setup(async (request) => ({ status: 200, body: request.method === 'GET' ? { loans: [] } : { saved: true } }))
    const { signal } = scope.capture()
    const added = jest.spyOn(signal, 'addEventListener')
    const removed = jest.spyOn(signal, 'removeEventListener')
    await client.write(save, { body: {}, commit: jest.fn() })
    await client.read(list)
    expect(added).toHaveBeenCalledTimes(2)
    expect(removed.mock.calls).toEqual(added.mock.calls)
    expect(jest.getTimerCount()).toBe(0)
  })

  it('ends a read the server never answers, wherever it hangs', async () => {
    const silent = setup(never)
    const checking = setup(never)
    checking.authRecovery.getTokenSnapshot.mockImplementation(never)
    const refreshing = setup(async () => ({ status: 401, body: undefined }))
    refreshing.authRecovery.refreshAfterUnauthorized.mockImplementation(never)
    const recovering = setup(async () => ({ status: 401, body: undefined }))
    recovering.authRecovery.recoverTrustedUnauthorized.mockImplementation(never)

    const reads = [silent, checking, refreshing, recovering].map(({ client }) => watch(client.read(list)))
    const csv = watch(silent.client.readRaw({ method: 'GET', path: '/v1/loan.csv' }))
    await jest.advanceTimersByTimeAsync(REQUEST_LIMIT_MS)
    for (const { outcome } of [...reads, csv]) expect(outcome).toMatchObject({ code: 'network' })
    expect(checking.transport.request).not.toHaveBeenCalled()
    expect(refreshing.transport.request).toHaveBeenCalledTimes(1)
  })

  it('still names a revoked session, though finding it out ends the session', async () => {
    const { authRecovery, client, scope } = setup(async () => ({ status: 401, body: undefined }))
    authRecovery.recoverTrustedUnauthorized.mockImplementation(async () => {
      scope.invalidate()
      return { status: 'session-revoked' as const }
    })
    await expect(client.read(list)).rejects.toMatchObject({ code: 'auth-session', status: 401 })
  })

  it('gives a request that is slow by nature its own time', async () => {
    const { client } = setup(never)
    const seen = watch(client.write(writeEndpoint({ method: 'POST', path: '/v1/account/transaction/ocr', schema: z.undefined() }), { body: {}, commit: jest.fn() }))
    await jest.advanceTimersByTimeAsync(REQUEST_LIMIT_MS * 4)
    expect(seen.outcome).toBeUndefined()
    await jest.advanceTimersByTimeAsync(REQUEST_LIMIT_MS * 4)
    expect(seen.outcome).toMatchObject({ code: 'network' })
  })

  describe('of an answer that is written as it goes', () => {
    const chat = { method: 'POST', path: '/v1/assistant/chat' } as const

    const start = () => {
      let write: (text: string) => void = () => undefined
      const done = deferred<HttpResponse>()
      const context = setup((request) => {
        write = request.onChunk!
        return done.promise
      })
      const stop = new AbortController()
      const received: string[] = []
      const seen = watch(context.client.stream(chat, { body: {}, onChunk: (text) => received.push(text), signal: stop.signal }))
      return { ...context, done, received, seen, stop, write: (text: string) => write(text) }
    }

    it('runs for as long as text keeps coming', async () => {
      const { done, received, seen, write } = start()
      for (let part = 0; part < 5; part += 1) {
        await jest.advanceTimersByTimeAsync(STREAM_SILENCE_LIMIT_MS - 1)
        write(`${part}`)
      }
      done.resolve({ status: 200, body: undefined })
      await jest.advanceTimersByTimeAsync(0)
      expect('outcome' in seen).toBe(true)
      expect(seen.outcome).toBeUndefined()
      expect(received).toEqual(['0', '1', '2', '3', '4'])
    })

    it('ends when it goes silent, and adds nothing that comes later', async () => {
      const { received, seen, transport, write } = start()
      await jest.advanceTimersByTimeAsync(1_000)
      write('Your ')
      await jest.advanceTimersByTimeAsync(STREAM_SILENCE_LIMIT_MS)
      expect(seen.outcome).toMatchObject({ code: 'network' })
      expect(transport.request.mock.calls[0]![0].signal.aborted).toBe(true)
      write('balance')
      expect(received).toEqual(['Your '])
      expect(jest.getTimerCount()).toBe(0)
    })

    it('ends at once when the person stops it', async () => {
      const { received, seen, stop, write } = start()
      await jest.advanceTimersByTimeAsync(1_000)
      stop.abort()
      await jest.advanceTimersByTimeAsync(0)
      expect(seen.outcome).toMatchObject({ code: 'cancelled' })
      write('late')
      expect(received).toEqual([])
    })
  })
})
