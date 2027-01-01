import { z } from 'zod'

import { classifyAccountWriteFailure } from '@/features/accounts/use-account-metadata-mutation'
import { classifyAccountSharingFailure } from '@/features/accounts/use-account-shares'
import { captureError } from '@/lib/telemetry/error-reporting'

import { createAuthRecoveryCoordinator, type AuthRecoverySession, type AuthSessionResult } from '../auth/auth-recovery'
import { createSessionOperationScope } from '../auth/session-operation-scope'
import { ApiError, isPostDispatchCancellation, isUnsentWrite, mayHaveBeenSaved } from './errors'
import {
  createApiClient,
  type ApiClientDependencies,
  type AuthRecoveryCoordinatorPort,
  type HttpRequest,
  type HttpResponse,
} from './client'
import { REQUEST_LIMIT_MS } from './request-limits'
import { readEndpoint, writeEndpoint } from './runtime-schema'

jest.mock('@/lib/telemetry/error-reporting', () => ({ captureError: jest.fn() }))
const mockCaptureError = jest.mocked(captureError)

const okEndpoint = readEndpoint({
  method: 'GET',
  path: '/safe-fixture',
  schema: z.object({ amount: z.string().regex(/^\d+$/) }).transform(({ amount }) => Number(amount)),
})

const token = (accessToken = 'token-0', tokenGeneration = 0) => ({
  status: 'available' as const,
  snapshot: { accessToken, tokenGeneration },
})

const recovery = (): jest.Mocked<AuthRecoveryCoordinatorPort> => ({
  getTokenSnapshot: jest.fn(async () => token()),
  refreshAfterUnauthorized: jest.fn(async (_failedSnapshot) => token('token-1', 1)),
  recoverTrustedUnauthorized: jest.fn(async () => ({ status: 'auth-session' as const })),
})

const setup = (
  request: ApiClientDependencies['transport']['request'],
  authRecovery = recovery(),
  operationScope = createSessionOperationScope(),
) => {
  const transport = { request: jest.fn(request) }
  const client = createApiClient({ transport, authRecovery, operationScope })
  return { client, transport, authRecovery, operationScope }
}

const expectCode = async (promise: Promise<unknown>, code: ApiError['code'], status?: number) => {
  await expect(promise).rejects.toMatchObject({
    name: 'ApiError',
    code,
    ...(status === undefined ? {} : { status }),
  })
}

describe('API client', () => {
  beforeEach(() => mockCaptureError.mockClear())

  it('parses and transforms successful unknown response bodies', async () => {
    const { client } = setup(async () => ({ status: 200, body: { amount: '42' } }))
    await expect(client.read(okEndpoint)).resolves.toBe(42)
  })

  it('sanitizes invalid responses without retaining Zod or payload details', async () => {
    const { client } = setup(async () => ({ status: 200, body: { amount: 'secret-value' } }))
    const error = await client.read(okEndpoint).catch((caught: unknown) => caught)

    expect(error).toEqual(expect.objectContaining({ code: 'invalid-response' }))
    expect(error).toBeInstanceOf(ApiError)
    if (!(error instanceof ApiError)) throw new Error('Expected ApiError')
    expect(error).not.toHaveProperty('cause')
    expect(JSON.stringify(error)).not.toContain('secret-value')
    expect(error.message).toBe('The server response was invalid. GET (unknown route): amount (invalid_format)')
    expect(error.message).not.toContain('secret-value')
  })

  it('names the route template and the failing schema path of a drifted response, with no ids or values', async () => {
    const accountsEndpoint = readEndpoint({
      method: 'GET',
      path: '/v1/account/481/metrics?fromDate=2026-11-01',
      schema: z.object({ accounts: z.array(z.object({ accountName: z.string(), balance: z.number() })) }),
    })
    const { client } = setup(async () => ({
      status: 200,
      body: { accounts: [{ accountName: 'Joana savings', balance: 10 }, { accountName: 'Joana current', balance: '1234.56' }] },
    }))

    const error = await client.read(accountsEndpoint).catch((caught: unknown) => caught)

    expect(error).toBeInstanceOf(ApiError)
    if (!(error instanceof ApiError)) throw new Error('Expected ApiError')
    expect(error.code).toBe('invalid-response')
    expect(error.contractDrift).toEqual({
      route: 'GET /v1/account/:param/metrics',
      schemaIssues: ['accounts[].balance (invalid_type, expected number)'],
    })
    expect(mockCaptureError).toHaveBeenCalledWith(error)
    expect(error.message).toBe('The server response was invalid. GET /v1/account/:param/metrics: accounts[].balance (invalid_type, expected number)')
    for (const value of ['481', '2026-11-01', 'Joana', '1234.56']) {
      expect(error.message).not.toContain(value)
      expect(error.stack ?? '').not.toContain(value)
      expect(JSON.stringify(error)).not.toContain(value)
    }
  })

  it('names the write endpoint whose response drifted', async () => {
    const endpoint = writeEndpoint({ method: 'PATCH', path: '/v1/goals/9', schema: z.object({ goal: z.object({ name: z.string() }) }) })
    const { client } = setup(async () => ({ status: 200, body: { goal: {} } }))

    const error = await client.write(endpoint, { body: {}, commit: () => undefined }).catch((caught: unknown) => caught)

    expect(error).toMatchObject({ code: 'invalid-response', message: 'The server response was invalid. PATCH /v1/goals/:param: goal.name (invalid_type, expected string)' })
  })

  it('captures no lowercase route parameter or dynamic key that resembles a schema field', async () => {
    const endpoint = readEndpoint({
      method: 'GET',
      path: '/v1/financial-markets/ticker/sample/quote?search=private#private',
      schema: z.object({ name: z.string(), totals: z.record(z.string(), z.object({ amount: z.number() })) }),
    })
    const { client } = setup(async () => ({ status: 200, body: { name: 'Private', totals: { name: { amount: 'secret' } } } }))

    const error = await client.read(endpoint).catch((caught: unknown) => caught)

    expect(error).toBeInstanceOf(ApiError)
    if (!(error instanceof ApiError)) throw new Error('Expected ApiError')
    expect(error.message).toBe('The server response was invalid. GET /v1/financial-markets/ticker/:param/quote: totals[*].amount (invalid_type, expected number)')
    expect(mockCaptureError).toHaveBeenCalledWith(error)
    for (const diagnostic of [error.message, error.stack, JSON.stringify(error)]) {
      for (const value of ['sample', 'private', 'Private', 'secret', 'totals.name']) expect(diagnostic).not.toContain(value)
    }
  })

  it('sanitizes exceptions thrown while an endpoint schema executes', async () => {
    const sensitivePayload = 'customer-secret-4821'
    const throwingEndpoint = readEndpoint({
      method: 'GET',
      path: '/throwing-schema',
      schema: z.string().transform((value) => {
        throw new Error(`transform rejected sensitive payload: ${value}`)
      }),
    })
    const { client } = setup(async () => ({ status: 200, body: sensitivePayload }))

    const error = await client.read(throwingEndpoint).catch((caught: unknown) => caught)

    expect(error).toBeInstanceOf(ApiError)
    expect(error).toMatchObject({
      name: 'ApiError',
      code: 'invalid-response',
      message: 'The server response was invalid. GET (unknown route)',
    })
    expect(error).not.toHaveProperty('cause')
    expect(error).not.toHaveProperty('issues')
    expect(error).not.toHaveProperty('status')
    expect(JSON.stringify(error)).not.toContain(sensitivePayload)
    expect(String(error)).not.toContain(sensitivePayload)
  })

  it('reports contract drift as the sanitized ApiError, never the error carrying the payload', async () => {
    const sensitivePayload = 'customer-secret-4821'
    const throwingEndpoint = readEndpoint({
      method: 'GET',
      path: '/throwing-schema',
      schema: z.string().transform((value) => {
        throw new Error(`transform rejected sensitive payload: ${value}`)
      }),
    })
    const { client } = setup(async () => ({ status: 200, body: sensitivePayload }))

    const thrown = await client.read(throwingEndpoint).catch((caught: unknown) => caught)

    expect(mockCaptureError).toHaveBeenCalledTimes(1)
    const reported = mockCaptureError.mock.calls[0]?.[0]
    // The same instance the caller sees: one classification, one fixed message,
    // and no `cause` chaining the original back into it.
    expect(reported).toBe(thrown)
    expect(reported).toBeInstanceOf(ApiError)
    if (!(reported instanceof ApiError)) throw new Error('Expected ApiError')
    expect(reported.message).toBe('The server response was invalid. GET (unknown route)')
    expect(reported).not.toHaveProperty('cause')
    expect(reported.stack ?? '').not.toContain(sensitivePayload)
  })

  it('reports nothing for responses that parse, or for ordinary transport and HTTP failures', async () => {
    const { client } = setup(async () => ({ status: 200, body: { amount: '42' } }))
    await expect(client.read(okEndpoint)).resolves.toBe(42)

    const failing = setup(async () => ({ status: 500, body: undefined }))
    await expectCode(failing.client.read(okEndpoint), 'http', 500)

    const offline = setup(async () => { throw new Error('Network request failed to https://api?token=abc') })
    await expectCode(offline.client.read(okEndpoint), 'network')

    expect(mockCaptureError).not.toHaveBeenCalled()
  })

  it('sends only client-owned bearer auth plus operation metadata and a live signal', async () => {
    const scope = createSessionOperationScope()
    const { client, transport } = setup(
      async () => ({ status: 200, body: { amount: '1' } }),
      recovery(),
      scope,
    )

    await client.read(okEndpoint)
    expect(transport.request).toHaveBeenCalledWith({
      method: 'GET',
      path: '/safe-fixture',
      headers: { Authorization: 'Bearer token-0' },
      signal: expect.any(AbortSignal),
      tokenGeneration: 0,
      authAttempt: 0,
    })
    expect(Object.keys(transport.request.mock.calls[0][0].headers)).toEqual(['Authorization'])
    expect(transport.request.mock.calls[0][0].signal.aborted).toBe(false)
  })

  it.each([
    [{ code: 'demo_read_only', message: 'Demo account is read-only' }, 'demo-forbidden'],
    [{ code: 'household_read_only', message: 'Viewers have read-only access.' }, 'household-read-only'],
    [{ code: 'account_read_only', message: 'You can view this account but not change it.' }, 'account-read-only'],
    [{ code: 'account_share_manager_required', message: 'Only the owner can change sharing.' }, 'account-share-manager-required'],
    [{ code: 'email_verification_required', message: 'Verify your email address first.' }, 'email-verification-required'],
    [{ code: 'ai_allowance_exhausted', message: 'Daily allowance used up.' }, 'ai-allowance-exhausted'],
    // The code decides, never the prose: an unlabelled or unknown 403 is a plain http error.
    [{ message: 'Demo account is read-only' }, 'http'],
    [{ code: 'household_owner_required', message: 'Only the household owner can manage the household.' }, 'http'],
    [{ code: 'anything', message: 'Forbidden' }, 'http'],
  ] as const)('maps 403 envelope %p to %s', async (body, expected) => {
    const { client } = setup(async () => ({ status: 403, body }))
    await expectCode(client.read(okEndpoint), expected, 403)
  })

  it('keeps the name of the member who holds a portfolio link, and only that', async () => {
    const { client } = setup(async () => ({ status: 403, body: { code: 'portfolio_link_held_by_member', message: 'Held.', details: { linkedBy: ' Ana ' } } }))
    const error = await client.read(okEndpoint).catch((caught: unknown) => caught)
    expect(error).toMatchObject({ name: 'ApiError', code: 'portfolio-link-held', status: 403, linkedBy: 'Ana' })
    // Never in the message or the error's enumerable fields, which an error report serializes.
    expect((error as Error).message).not.toContain('Ana')
    expect(Object.keys(error as object)).not.toContain('linkedBy')
    expect(JSON.stringify(error)).not.toContain('Ana')
  })

  it.each([
    ['no details', { code: 'portfolio_link_held_by_member' }],
    ['a blank name', { code: 'portfolio_link_held_by_member', details: { linkedBy: '  ' } }],
    ['a malformed name', { code: 'portfolio_link_held_by_member', details: { linkedBy: 42 } }],
    ['malformed details', { code: 'portfolio_link_held_by_member', details: 'Ana' }],
  ])('maps a held link with %s to the code without a name', async (_label, body) => {
    const { client } = setup(async () => ({ status: 403, body }))
    const error = await client.read(okEndpoint).catch((caught: unknown) => caught)
    expect(error).toMatchObject({ code: 'portfolio-link-held', status: 403 })
    expect((error as ApiError).linkedBy).toBeUndefined()
  })

  it.each([
    [400, { code: 'reimbursement_amount_exceeded', message: 'Too much.' }, 'reimbursement_amount_exceeded'],
    [409, { code: 'reimbursement_link_exists', message: 'Linked.' }, 'reimbursement_link_exists'],
    [404, { code: 'not_found' }, 'not_found'],
    // Only a code-shaped word is kept, and nothing from a 5xx.
    [400, { code: 'Not a code: 12 €' }, undefined],
    [400, { message: 'No code' }, undefined],
    [500, { code: 'internal_error' }, undefined],
  ] as const)('keeps the API code of a %i as serverCode (%p)', async (status, body, expected) => {
    const { client } = setup(async () => ({ status, body }))
    const error = await client.read(okEndpoint).catch((caught: unknown) => caught)
    expect(error).toMatchObject({ code: 'http', status })
    expect((error as ApiError).serverCode).toBe(expected)
    expect(Object.keys(error as object)).not.toContain('serverCode')
  })

  it('keeps the API code and the crypto wallet address index of a 400, never its message', async () => {
    const { client } = setup(async () => ({ status: 400, body: { code: 'crypto_wallet_address_invalid', message: 'Not an address: bc1qnope', details: { addressIndex: '1' } } }))
    const error = await client.read(okEndpoint).catch((caught: unknown) => caught)
    expect(error).toMatchObject({ name: 'ApiError', code: 'http', status: 400, serverCode: 'crypto_wallet_address_invalid', addressIndex: 1 })
    expect((error as Error).message).not.toContain('bc1qnope')
    expect(Object.keys(error as object)).not.toContain('serverCode')
  })

  it('keeps where in the request a 400 is about, never its message', async () => {
    const { client } = setup(async () => ({ status: 400, body: { code: 'rule_reference_not_found', message: 'Merchant not found', details: { path: 'body.actions[0].merchantId' } } }))
    const error = await client.read(okEndpoint).catch((caught: unknown) => caught)
    expect(error).toMatchObject({ code: 'http', status: 400, serverCode: 'rule_reference_not_found', requestPath: 'body.actions[0].merchantId' })
    expect((error as Error).message).not.toContain('Merchant')
  })

  const asked = { answers: 'keep,update', entryAmount: '100', entryCurrency: 'USD', paymentAmount: '-60.5', paymentCurrency: 'EUR', question: '0123456789abcdef0123456789abcdef', reason: 'currency', suggestedAmount: '65.25' }

  it('keeps the question about the entry added with a transfer out of the message and the error\'s own fields', async () => {
    const { client } = setup(async () => ({ status: 409, body: { code: 'transfer_decision_required', details: asked } }))
    const error = await client.read(okEndpoint).catch((caught: unknown) => caught) as ApiError
    expect(error.pairedEntryQuestion).toEqual({ ...asked, answers: ['update', 'keep'], entryAmount: 100, paymentAmount: 60.5, suggestedAmount: 65.25 })
    expect(`${error.message}${JSON.stringify(error)}${Object.keys(error).join()}`).not.toMatch(/65\.25|pairedEntryQuestion/)
  })

  it.each([
    ['no details, as on undo', undefined],
    ['no answer it knows', { ...asked, answers: 'split' }],
    ['a malformed amount', { ...asked, entryAmount: 'many' }],
    ['no name for the question', { ...asked, question: '' }],
  ])('has no such question with %s', async (_case, details) => {
    const { client } = setup(async () => ({ status: 409, body: { code: 'transfer_decision_required', ...(details && { details }) } }))
    const error = await client.read(okEndpoint).catch((caught: unknown) => caught) as ApiError
    expect(error.serverCode).toBe('transfer_decision_required')
    expect(error.pairedEntryQuestion).toBeUndefined()
  })

  it('leaves a reason from a newer server unsaid', async () => {
    const { client } = setup(async () => ({ status: 409, body: { code: 'transfer_decision_required', details: { ...asked, reason: 'somethingNew' } } }))
    await expect(client.read(okEndpoint)).rejects.toMatchObject({ pairedEntryQuestion: { reason: 'other' } })
  })

  it('keeps the most an amount can be, with its currency, out of a report of the error', async () => {
    const { client } = setup(async () => ({ status: 400, body: { code: 'transaction_amount_above_original', details: { currency: 'EUR', max: '1234.56' } } }))
    const error = await client.read(okEndpoint).catch((caught: unknown) => caught)
    expect(error).toMatchObject({ max: 1234.56, currency: 'EUR' })
    expect(Object.keys(error as object)).not.toEqual(expect.arrayContaining(['max', 'currency']))
  })

  it.each([['200', 200], ['many', undefined], ['-5', undefined]])('reads the limit a 400 names from %s', async (sent, max) => {
    const { client } = setup(async () => ({ status: 400, body: { code: 'rule_limit_reached', details: { max: sent } } }))
    const error = await client.read(okEndpoint).catch((caught: unknown) => caught)
    expect((error as ApiError).serverCode).toBe('rule_limit_reached')
    expect((error as ApiError).max).toBe(max)
  })

  it.each(['the merchant Corner shop', 'body.actions[0] = 5', 7])('keeps no request path for %s', async (path) => {
    const { client } = setup(async () => ({ status: 400, body: { code: 'rule_reference_not_found', details: { path } } }))
    const error = await client.read(okEndpoint).catch((caught: unknown) => caught)
    expect((error as ApiError).requestPath).toBeUndefined()
  })

  it.each([
    ['a code that is not an identifier', { code: 'Not An Identifier', details: { addressIndex: 'x' } }],
    ['no envelope', 'Bad request'],
  ])('keeps no API code or address index for %s', async (_label, body) => {
    const { client } = setup(async () => ({ status: 400, body }))
    const error = await client.read(okEndpoint).catch((caught: unknown) => caught)
    expect(error).toMatchObject({ code: 'http', status: 400 })
    expect((error as ApiError).serverCode).toBeUndefined()
    expect((error as ApiError).addressIndex).toBeUndefined()
  })

  it('uses the coordinator shared refresh promise and replays each concurrent GET once', async () => {
    let resolveRefresh!: (value: ReturnType<typeof token>) => void
    const sharedRefresh = new Promise<ReturnType<typeof token>>((resolve) => { resolveRefresh = resolve })
    const authRecovery = recovery()
    authRecovery.refreshAfterUnauthorized.mockImplementation(() => sharedRefresh)
    const calls: HttpRequest[] = []
    const { client } = setup(async (request) => {
      calls.push(request)
      return request.authAttempt === 0
        ? { status: 401, body: { message: 'untrusted' } }
        : { status: 200, body: { amount: '7' } }
    }, authRecovery)

    const first = client.read(okEndpoint)
    const second = client.read(okEndpoint)
    await Promise.resolve()
    resolveRefresh(token('rotated', 1))

    await expect(Promise.all([first, second])).resolves.toEqual([7, 7])
    expect(authRecovery.refreshAfterUnauthorized).toHaveBeenCalledTimes(2)
    expect(calls.filter(({ authAttempt }) => authAttempt === 1)).toHaveLength(2)
    expect(calls.filter(({ authAttempt }) => authAttempt === 1)[0]).toMatchObject({
      headers: { Authorization: 'Bearer rotated' }, tokenGeneration: 1,
    })
  })

  it('replays HEAD once and parses undefined when the schema accepts it', async () => {
    const endpoint = readEndpoint({ method: 'HEAD', path: '/probe', schema: z.undefined() })
    const { client, transport } = setup(async (request) => (
      request.authAttempt === 0 ? { status: 401, body: 'ignored' } : { status: 204, body: 'ignored' }
    ))
    await expect(client.read(endpoint)).resolves.toBeUndefined()
    expect(transport.request).toHaveBeenCalledTimes(2)
  })

  it('does not loop after a replayed 401 and uses trusted recovery', async () => {
    const authRecovery = recovery()
    const { client, transport } = setup(async () => ({ status: 401, body: { message: 'mfa-required' } }), authRecovery)
    await expectCode(client.read(okEndpoint), 'auth-session', 401)
    expect(transport.request).toHaveBeenCalledTimes(2)
    expect(authRecovery.refreshAfterUnauthorized).toHaveBeenCalledTimes(1)
    expect(authRecovery.recoverTrustedUnauthorized).toHaveBeenCalledTimes(1)
  })

  it.each(['POST', 'PATCH', 'PUT', 'DELETE'] as const)(
    'never replays unsafe %s and never commits after 401',
    async (method) => {
      const endpoint = writeEndpoint({ method, path: '/write', schema: z.object({ saved: z.boolean() }) })
      const commit = jest.fn()
      const { client, transport, authRecovery } = setup(async () => ({ status: 401, body: {} }))
      await expectCode(client.write(endpoint, { body: { value: 1 }, commit }), 'auth-session', 401)
      expect(transport.request).toHaveBeenCalledTimes(1)
      expect(authRecovery.refreshAfterUnauthorized).toHaveBeenCalledTimes(1)
      expect(authRecovery.recoverTrustedUnauthorized).toHaveBeenCalledTimes(1)
      expect(commit).not.toHaveBeenCalled()
    },
  )

  it('parses a write before synchronously committing', async () => {
    const endpoint = writeEndpoint({
      method: 'POST',
      path: '/write',
      schema: z.object({ saved: z.literal('yes') }).transform(() => 'committed'),
    })
    const scope = createSessionOperationScope()
    const commit = jest.fn()
    const { client, transport } = setup(
      async () => ({ status: 201, body: { saved: 'yes' } }),
      recovery(),
      scope,
    )

    await expect(client.write(endpoint, { body: { input: true }, commit })).resolves.toBe('committed')
    expect(commit).toHaveBeenCalledWith('committed')
    expect(transport.request.mock.calls[0][0]).toMatchObject({
      method: 'POST', body: { input: true },
    })
  })

  it('commits only an endpoint-declared success status', async () => {
    const endpoint = writeEndpoint({ method: 'POST', path: '/write', schema: z.undefined(), successStatuses: [201] })
    const commit201 = jest.fn()
    const accepted = setup(async () => ({ status: 201, body: undefined }))
    await expect(accepted.client.write(endpoint, { commit: commit201 })).resolves.toBeUndefined()
    expect(commit201).toHaveBeenCalledWith(undefined)

    const commit200 = jest.fn()
    const rejected = setup(async () => ({ status: 200, body: undefined }))
    await expectCode(rejected.client.write(endpoint, { commit: commit200 }), 'http', 200)
    expect(commit200).not.toHaveBeenCalled()
  })

  it('keeps a 400 message only for an endpoint that opts in, and never in the enumerable fields', async () => {
    const body = { code: 'bad_request', message: ' This setup token was already used. ' }
    const optedIn = writeEndpoint({ method: 'POST', path: '/write', schema: z.undefined(), keepsBadRequestMessage: true })
    const kept = await setup(async () => ({ status: 400, body })).client.write(optedIn, { commit: jest.fn() }).catch((caught: unknown) => caught)
    expect(kept).toMatchObject({ name: 'ApiError', code: 'http', status: 400, serverMessage: 'This setup token was already used.' })
    expect((kept as Error).message).not.toContain('setup token')
    expect(Object.keys(kept as object)).not.toContain('serverMessage')
    expect(JSON.stringify(kept)).not.toContain('setup token')
    expect((kept as ApiError).serverCode).toBe('bad_request')
    expect(Object.keys(kept as object)).not.toContain('serverCode')

    const plain = writeEndpoint({ method: 'POST', path: '/write', schema: z.undefined() })
    const dropped = await setup(async () => ({ status: 400, body })).client.write(plain, { commit: jest.fn() }).catch((caught: unknown) => caught)
    expect(dropped).toMatchObject({ code: 'http', status: 400 })
    expect((dropped as ApiError).serverMessage).toBeUndefined()
    // Every 4xx keeps its code; only the message needs the opt-in.
    expect((dropped as ApiError).serverCode).toBe('bad_request')

    // Only a 400: another status keeps its usual classification and no text.
    const otherStatus = await setup(async () => ({ status: 502, body })).client.write(optedIn, { commit: jest.fn() }).catch((caught: unknown) => caught)
    expect(otherStatus).toMatchObject({ code: 'http', status: 502 })
    expect((otherStatus as ApiError).serverMessage).toBeUndefined()

    // A blank or missing message reads as absent.
    const blank = await setup(async () => ({ status: 400, body: { message: '  ' } })).client.write(optedIn, { commit: jest.fn() }).catch((caught: unknown) => caught)
    expect((blank as ApiError).serverMessage).toBeUndefined()

    // A code without a message still comes through; a malformed code does not.
    const codeOnly = await setup(async () => ({ status: 400, body: { code: 'simplefin_token_invalid' } })).client.write(optedIn, { commit: jest.fn() }).catch((caught: unknown) => caught)
    expect(codeOnly).toMatchObject({ serverCode: 'simplefin_token_invalid' })
    const badCode = await setup(async () => ({ status: 400, body: { code: 'Not A Code!' } })).client.write(optedIn, { commit: jest.fn() }).catch((caught: unknown) => caught)
    expect((badCode as ApiError).serverCode).toBeUndefined()
  })

  it('does not commit an invalid write response', async () => {
    const endpoint = writeEndpoint({ method: 'PUT', path: '/write', schema: z.object({ saved: z.boolean() }) })
    const commit = jest.fn()
    const { client } = setup(async () => ({ status: 200, body: { saved: 'private-invalid' } }))
    await expectCode(client.write(endpoint, { commit }), 'invalid-response')
    expect(commit).not.toHaveBeenCalled()
  })

  it('uses a coordinator-provided externally rotated snapshot without extra client behavior', async () => {
    const authRecovery = recovery()
    authRecovery.refreshAfterUnauthorized.mockResolvedValue(token('external-token', 9))
    const { client, transport } = setup(async (request) => request.authAttempt === 0
      ? { status: 401, body: undefined }
      : { status: 200, body: { amount: '9' } }, authRecovery)

    await expect(client.read(okEndpoint)).resolves.toBe(9)
    expect(authRecovery.getTokenSnapshot).toHaveBeenCalledTimes(1)
    expect(transport.request.mock.calls[1][0]).toMatchObject({
      headers: { Authorization: 'Bearer external-token' }, tokenGeneration: 9,
    })
  })

  it('sanitizes transport rejection as network while current', async () => {
    const { client } = setup(async () => { throw new Error('transport secret and URL /private') })
    const error = await client.read(okEndpoint).catch((caught: unknown) => caught)
    expect(error).toMatchObject({ code: 'network', message: 'The network request failed.' })
    expect(error).not.toHaveProperty('cause')
    expect(JSON.stringify(error)).not.toContain('transport secret')
  })

  it('prevents transport when the captured operation is already aborted', async () => {
    const controller = new AbortController()
    controller.abort()
    const scope = {
      capture: () => ({ generation: 0, signal: controller.signal }),
      isCurrent: () => false,
      invalidate: jest.fn(),
    }
    const { client, transport } = setup(async () => ({ status: 200, body: { amount: '1' } }), recovery(), scope)
    await expectCode(client.read(okEndpoint), 'cancelled')
    expect(transport.request).not.toHaveBeenCalled()
  })

  describe('a write whose session check before it gives no token', () => {
    const endpoint = writeEndpoint({ method: 'PUT', path: '/write', schema: z.object({ saved: z.boolean() }) })
    const failWith = async (arrange: (authRecovery: jest.Mocked<AuthRecoveryCoordinatorPort>) => void) => {
      const authRecovery = recovery()
      authRecovery.getTokenSnapshot.mockResolvedValue({ status: 'unavailable' })
      arrange(authRecovery)
      const commit = jest.fn()
      const { client, transport } = setup(async () => ({ status: 200, body: { saved: true } }), authRecovery)
      const error: unknown = await client.write(endpoint, { body: {}, commit }).catch((caught: unknown) => caught)
      expect(transport.request).not.toHaveBeenCalled()
      expect(commit).not.toHaveBeenCalled()
      return error
    }

    it.each([
      ['the server could not be reached', (_port: jest.Mocked<AuthRecoveryCoordinatorPort>): void => undefined],
      ['the check itself failed', (port: jest.Mocked<AuthRecoveryCoordinatorPort>) => { port.getTokenSnapshot.mockRejectedValue(new Error('offline')) }],
      ['the reason could not be read', (port: jest.Mocked<AuthRecoveryCoordinatorPort>) => { port.recoverTrustedUnauthorized.mockRejectedValue(new Error('offline')) }],
    ] as const)('never left the phone when %s, and is no loss of access', async (_what, arrange) => {
      const error = await failWith(arrange)
      expect(isUnsentWrite(error)).toBe(true)
      expect(mayHaveBeenSaved(error)).toBe(false)
      expect(classifyAccountWriteFailure(error)).toBe('general')
      expect(classifyAccountSharingFailure(error)).toBe('general')
    })

    it.each([['session-revoked', 'auth-session'], ['mfa-required', 'mfa-required']] as const)('keeps a %s session as it is', async (status, code) => {
      const error = await failWith((port) => { port.recoverTrustedUnauthorized.mockResolvedValue({ status }) })
      expect(error).toMatchObject({ code, status: 401 })
    })
  })

  describe('a write the server refuses with a 401', () => {
    const endpoint = writeEndpoint({ method: 'PUT', path: '/write', schema: z.object({ saved: z.boolean() }) })
    const answers = <Value>(value: Value) => async () => ({ data: value, error: null })
    const session = { session: { accessToken: 'token-0' } }
    /** A server that renews the session each time, and then knows it by its new token. */
    const renewing = () => {
      let renewals = 0
      const current = async () => ({ data: { session: { accessToken: `token-${renewals}` } }, error: null })
      return { getSession: current, refreshSession: () => { renewals += 1; return current() } }
    }
    const open = (
      auth: Partial<Parameters<typeof createAuthRecoveryCoordinator>[0]['auth']>,
      transition: () => Promise<void> = async () => undefined,
    ) => {
      const authRecovery = createAuthRecoveryCoordinator({
        auth: {
          getSession: answers(session),
          refreshSession: async () => ({ data: { session: null }, error: { status: 503 } }),
          getAuthenticatorAssuranceLevel: answers({ currentLevel: 'aal1', nextLevel: 'aal1' }),
          classifyAuthError: (error) => ((error as { status?: number }).status === 401 ? 'invalid-session' : 'transient'),
          ...auth,
        },
        transitionAuthenticatedContext: transition,
      })
      const answer: { -readonly [Key in keyof HttpResponse]: HttpResponse[Key] } = { status: 401, body: { code: 'unauthorized' } }
      const transport = { request: jest.fn(async () => answer.status === 200 ? { status: 200, body: { amount: '1' } } : { ...answer }) }
      return { answer, transport, client: createApiClient({ transport, authRecovery, operationScope: createSessionOperationScope() }) }
    }
    const commit = jest.fn()
    const save = (client: ReturnType<typeof createApiClient>) => client.write(endpoint, { body: {}, commit }).catch((caught: unknown) => caught)
    const refuse = async (...args: Parameters<typeof open>) => {
      const { client, transport } = open(...args)
      const error = await save(client)
      expect(transport.request).toHaveBeenCalledTimes(1)
      expect(commit).not.toHaveBeenCalled()
      return error
    }

    it('was not saved, and is no loss of access, when the session cannot be renewed for want of an answer', async () => {
      const error = await refuse({})
      expect(isUnsentWrite(error)).toBe(true)
      expect(mayHaveBeenSaved(error)).toBe(false)
      expect(classifyAccountWriteFailure(error)).toBe('general')
    })

    it('was not saved when the renewal takes longer than the request may', async () => {
      jest.useFakeTimers()
      try {
        const never = () => new Promise<never>(() => undefined)
        let checks = 0
        const result = refuse({ refreshSession: never, getSession: () => (checks++ < 2 ? answers(session)() : never()) })
        await jest.advanceTimersByTimeAsync(REQUEST_LIMIT_MS)
        expect(isUnsentWrite(await result)).toBe(true)
      } finally {
        jest.useRealTimers()
      }
    })

    it.each([
      ['the renewal is refused', { refreshSession: async () => ({ data: { session: null }, error: { status: 401 } }) }],
      ['there is no session left', { refreshSession: answers({ session: null }) }],
    ])('ends the session when %s', async (_what, auth) => {
      const transition = jest.fn(async () => undefined)
      expect(await refuse(auth, transition)).toMatchObject({ code: 'auth-session', status: 401 })
      expect(transition).toHaveBeenCalledWith('session-revoked')
    })

    it('still says that the session is over when what it left could not be cleared', async () => {
      const error = await refuse({ refreshSession: answers({ session: null }) }, async () => { throw new Error('not cleared') })
      expect(error).toMatchObject({ code: 'auth-session', status: 401 })
    })

    it('still asks for a missing second factor', async () => {
      const error = await refuse({ getAuthenticatorAssuranceLevel: answers({ currentLevel: 'aal1', nextLevel: 'aal2' }) })
      expect(error).toMatchObject({ code: 'mfa-required', status: 401 })
    })

    it('was not saved when the session was renewed after the refusal', async () => {
      const error = await refuse(renewing())
      expect(isUnsentWrite(error)).toBe(true)
      expect(mayHaveBeenSaved(error)).toBe(false)
    })

    it('is a loss of access when the renewed session is refused as well', async () => {
      const { client, answer } = open(renewing())
      expect(isUnsentWrite(await save(client))).toBe(true)
      expect(await save(client)).toMatchObject({ code: 'auth-session', status: 401 })
      // A session that worked in between is simply old again.
      answer.status = 200
      await client.read(okEndpoint)
      answer.status = 401
      expect(isUnsentWrite(await save(client))).toBe(true)
    })

    it.each([[{}], [{ code: 'bank_credential_invalid' }]])('keeps a refusal it cannot tell was about the session (%j)', async (body) => {
      const { client, answer } = open(renewing())
      answer.body = body
      expect(await save(client)).toMatchObject({ code: 'auth-session', status: 401 })
    })
  })

  describe('a read whose session check gives no token', () => {
    const coordinator = (session: () => Promise<AuthSessionResult<AuthRecoverySession>>, nextLevel = 'aal1') => {
      const transition = jest.fn(async () => undefined)
      const authRecovery = createAuthRecoveryCoordinator({
        auth: {
          getSession: session,
          refreshSession: async () => ({ data: { session: null }, error: new Error('offline') }),
          getAuthenticatorAssuranceLevel: async () => ({ data: { currentLevel: 'aal1', nextLevel }, error: null }),
          classifyAuthError: () => 'transient',
        },
        transitionAuthenticatedContext: transition,
      })
      return { authRecovery, transition }
    }
    const read = async (authRecovery: AuthRecoveryCoordinatorPort, status = 200) => {
      const transport = { request: jest.fn(async () => ({ status, body: { amount: '1' } })) }
      const client = createApiClient({ transport, authRecovery, operationScope: createSessionOperationScope() })
      return client.read(okEndpoint).catch((caught: unknown) => caught)
    }

    it.each([
      ['answers with an error', async () => ({ data: { session: null }, error: new Error('offline') })],
      ['fails', async () => { throw new Error('offline') }],
    ])('is a lost connection, not a loss of access, when the check %s', async (_what, session) => {
      const { authRecovery, transition } = coordinator(session)
      const error = await read(authRecovery)
      expect(error).toMatchObject({ code: 'network' })
      expect(error).not.toHaveProperty('status')
      expect(isUnsentWrite(error)).toBe(false)
      expect(transition).not.toHaveBeenCalled()
    })

    it('is a lost connection when a refused session could not be renewed for want of an answer', async () => {
      const { authRecovery, transition } = coordinator(async () => ({ data: { session: { accessToken: 'token-0' } }, error: null }))
      expect(await read(authRecovery, 401)).toMatchObject({ code: 'network' })
      expect(transition).not.toHaveBeenCalled()
    })

    it('still ends a session that is over', async () => {
      const { authRecovery, transition } = coordinator(async () => ({ data: { session: null }, error: null }))
      expect(await read(authRecovery)).toMatchObject({ code: 'auth-session', status: 401 })
      expect(transition).toHaveBeenCalledWith('session-revoked')
    })

    it('still asks for a missing second factor', async () => {
      const { authRecovery } = coordinator(async () => ({ data: { session: { accessToken: 'token-0' } }, error: null }), 'aal2')
      expect(await read(authRecovery, 401)).toMatchObject({ code: 'mfa-required', status: 401 })
    })
  })

  it('marks an unsafe write cancelled before transport as pre-dispatch', async () => {
    const controller = new AbortController()
    controller.abort()
    const scope = {
      capture: () => ({ generation: 0, signal: controller.signal }),
      isCurrent: () => false,
      invalidate: jest.fn(),
    }
    const endpoint = writeEndpoint({ method: 'POST', path: '/write', schema: z.undefined() })
    const commit = jest.fn()
    const { client, transport } = setup(async () => ({ status: 201, body: undefined }), recovery(), scope)
    const error = await client.write(endpoint, { commit }).catch((caught: unknown) => caught)
    expect(error).toMatchObject({ code: 'cancelled', writeDispatchState: 'pre-dispatch' })
    expect(isPostDispatchCancellation(error)).toBe(false)
    expect(transport.request).not.toHaveBeenCalled()
    expect(commit).not.toHaveBeenCalled()
  })

  it.each(['resolution', 'rejection'] as const)(
    'maps ignored-abort late transport %s to cancelled',
    async (outcome) => {
      let settle!: () => void
      const pending = new Promise<{ status: number; body: unknown }>((resolve, reject) => {
        settle = () => outcome === 'resolution'
          ? resolve({ status: 200, body: { saved: true } })
          : reject(new Error('late secret'))
      })
      const endpoint = writeEndpoint({ method: 'POST', path: '/write', schema: z.object({ saved: z.boolean() }) })
      const commit = jest.fn()
      const { client, operationScope, transport } = setup(() => pending)
      const result = client.write(endpoint, { commit })
      await Promise.resolve()
      operationScope.invalidate()
      settle()
      const error = await result.catch((caught: unknown) => caught)
      expect(error).toMatchObject({ code: 'cancelled', writeDispatchState: 'post-dispatch' })
      expect(isPostDispatchCancellation(error)).toBe(true)
      expect(transport.request).toHaveBeenCalledTimes(1)
      expect(commit).not.toHaveBeenCalled()
    },
  )

  it('cancellation during shared refresh prevents only that caller replay', async () => {
    let resolveRefresh!: (value: ReturnType<typeof token>) => void
    let markRefreshStarted!: () => void
    const refreshStarted = new Promise<void>((resolve) => { markRefreshStarted = resolve })
    const authRecovery = recovery()
    authRecovery.refreshAfterUnauthorized.mockImplementation(() => new Promise((resolve) => {
      resolveRefresh = resolve
      markRefreshStarted()
    }))
    const scope = createSessionOperationScope()
    const { client, transport } = setup(async (request) => request.authAttempt === 0
      ? { status: 401, body: undefined }
      : { status: 200, body: { amount: '1' } }, authRecovery, scope)

    const result = client.read(okEndpoint)
    const assertion = expectCode(result, 'cancelled')
    await refreshStarted
    scope.invalidate()
    resolveRefresh(token('rotated', 1))
    await assertion
    expect(transport.request).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['auth-session', 'network', undefined],
    ['session-revoked', 'auth-session', 401],
    ['mfa-required', 'mfa-required', 401],
  ] as const)('maps trusted %s recovery and ignores an API MFA claim', async (trusted, expected, status) => {
    const authRecovery = recovery()
    authRecovery.refreshAfterUnauthorized.mockResolvedValue({ status: 'unavailable' })
    authRecovery.recoverTrustedUnauthorized.mockResolvedValue({ status: trusted })
    const { client } = setup(async () => ({
      status: 401,
      body: { code: 'mfa-required', message: 'MFA required' },
    }), authRecovery)
    await expectCode(client.read(okEndpoint), expected, status)
  })

  it('parses 204 as undefined only when the endpoint explicitly accepts it', async () => {
    const endpoint = readEndpoint({ method: 'GET', path: '/empty', schema: z.undefined() })
    const { client } = setup(async () => ({ status: 204, body: { ignored: true } }))
    await expect(client.read(endpoint)).resolves.toBeUndefined()
  })

  describe('authenticator code on a write', () => {
    const sensitiveEndpoint = writeEndpoint({ method: 'POST', path: '/sensitive', schema: z.object({ ok: z.boolean() }) })

    it('sends the code as x-totp-code beside the bearer token', async () => {
      const { client, transport } = setup(async () => ({ status: 200, body: { ok: true } }))
      await client.write(sensitiveEndpoint, { commit: () => undefined, totpCode: '654321' })
      expect(transport.request.mock.calls[0][0].headers).toEqual({ Authorization: 'Bearer token-0', 'x-totp-code': '654321' })
    })

    it('sends no code header without one', async () => {
      const { client, transport } = setup(async () => ({ status: 200, body: { ok: true } }))
      await client.write(sensitiveEndpoint, { commit: () => undefined, totpCode: '' })
      expect(Object.keys(transport.request.mock.calls[0][0].headers)).toEqual(['Authorization'])
    })

    it('keeps the API code of a refused sensitive action', async () => {
      const { client } = setup(async () => ({ status: 403, body: { code: 'session_not_fresh', message: 'Please sign in again to continue.' } }))
      const error = await client.write(sensitiveEndpoint, { commit: () => undefined }).catch((caught: unknown) => caught)
      expect(error).toMatchObject({ code: 'http', status: 403, serverCode: 'session_not_fresh' })
    })
  })

  describe('stream', () => {
    const chat = { method: 'POST' as const, path: '/v1/assistant/chat' }

    it('hands over the answer as it arrives, after refreshing an expired token', async () => {
      const received: string[] = []
      const { client, transport } = setup(async (request) => {
        if (request.authAttempt === 0) return { status: 401, body: undefined }
        request.onChunk?.('one ')
        request.onChunk?.('two')
        return { status: 200, body: undefined }
      })
      await client.stream(chat, { body: { messages: [] }, onChunk: (text) => received.push(text), signal: new AbortController().signal })
      expect(received).toEqual(['one ', 'two'])
      expect(transport.request.mock.calls[1][0]).toMatchObject({ body: { messages: [] }, headers: { Authorization: 'Bearer token-1' }, method: 'POST' })
    })

    it('keeps the reason of a refusal', async () => {
      const { client } = setup(async () => ({ status: 403, body: { code: 'ai_allowance_exhausted' } }))
      await expectCode(client.stream(chat, { body: {}, onChunk: jest.fn(), signal: new AbortController().signal }), 'ai-allowance-exhausted', 403)
    })

    it.each(['the person stops it', 'the session ends'])('ends the request and drops late text when %s', async (reason) => {
      const stop = new AbortController()
      const received: string[] = []
      const operationScope = createSessionOperationScope()
      const { client } = setup((request) => new Promise((_resolve, reject) => {
        request.signal.addEventListener('abort', () => {
          request.onChunk?.('late')
          reject(new Error('aborted'))
        })
        request.onChunk?.('early')
        if (reason === 'the session ends') operationScope.invalidate()
        else stop.abort()
      }), recovery(), operationScope)
      await expectCode(client.stream(chat, { body: {}, onChunk: (text) => received.push(text), signal: stop.signal }), 'cancelled')
      expect(received).toEqual(['early'])
    })
  })

  describe('readRaw', () => {
    const csvEndpoint = { method: 'GET' as const, path: '/report.csv' }

    it('returns the raw response text unparsed, with no schema involved', async () => {
      const { client, transport } = setup(async () => ({ status: 200, body: 'month,net\n2026-08,500' }))
      await expect(client.readRaw(csvEndpoint)).resolves.toBe('month,net\n2026-08,500')
      expect(transport.request.mock.calls[0][0]).toMatchObject({ responseType: 'text' })
    })

    it('sends only client-owned bearer auth, same as read', async () => {
      const { client, transport } = setup(async () => ({ status: 200, body: 'a,b' }))
      await client.readRaw(csvEndpoint)
      expect(transport.request).toHaveBeenCalledWith({
        method: 'GET',
        path: '/report.csv',
        headers: { Authorization: 'Bearer token-0' },
        signal: expect.any(AbortSignal),
        tokenGeneration: 0,
        authAttempt: 0,
        responseType: 'text',
      })
    })

    it('refreshes once on 401 and replays with the rotated token', async () => {
      const authRecovery = recovery()
      const { client, transport } = setup(async (request) => (
        request.authAttempt === 0 ? { status: 401, body: 'ignored' } : { status: 200, body: 'csv-body' }
      ), authRecovery)

      await expect(client.readRaw(csvEndpoint)).resolves.toBe('csv-body')
      expect(transport.request).toHaveBeenCalledTimes(2)
      expect(authRecovery.refreshAfterUnauthorized).toHaveBeenCalledTimes(1)
      expect(transport.request.mock.calls[1][0]).toMatchObject({ headers: { Authorization: 'Bearer token-1' } })
    })

    it('does not loop after a replayed 401 and uses trusted recovery', async () => {
      const authRecovery = recovery()
      const { client, transport } = setup(async () => ({ status: 401, body: 'ignored' }), authRecovery)
      await expectCode(client.readRaw(csvEndpoint), 'auth-session', 401)
      expect(transport.request).toHaveBeenCalledTimes(2)
      expect(authRecovery.recoverTrustedUnauthorized).toHaveBeenCalledTimes(1)
    })

    it('maps a non-2xx response to an http error, matching read', async () => {
      const { client } = setup(async () => ({ status: 500, body: 'server error' }))
      await expectCode(client.readRaw(csvEndpoint), 'http', 500)
    })

    it('sanitizes a transport rejection as network', async () => {
      const { client } = setup(async () => { throw new Error('transport secret') })
      const error = await client.readRaw(csvEndpoint).catch((caught: unknown) => caught)
      expect(error).toMatchObject({ code: 'network' })
      expect(JSON.stringify(error)).not.toContain('transport secret')
    })

    it('prevents transport when the captured operation is already aborted', async () => {
      const controller = new AbortController()
      controller.abort()
      const scope = {
        capture: () => ({ generation: 0, signal: controller.signal }),
        isCurrent: () => false,
        invalidate: jest.fn(),
      }
      const { client, transport } = setup(async () => ({ status: 200, body: 'csv' }), recovery(), scope)
      await expectCode(client.readRaw(csvEndpoint), 'cancelled')
      expect(transport.request).not.toHaveBeenCalled()
    })
  })
})
