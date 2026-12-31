import type { ApiClient } from '@/lib/api/client'
import { ApiError } from '@/lib/api/errors'
import { authCallbackEndpoint, provisionAppUser } from './provision-app-user'

const clientWith = (write: ApiClient['write']): ApiClient => ({ read: jest.fn(), write, readRaw: jest.fn(), stream: jest.fn() })

describe('provisionAppUser', () => {
  it('POSTs the callback with the locale and returns provisioned on success', async () => {
    const write = jest.fn().mockImplementation(async (_endpoint, opts) => { opts.commit({}); return {} })
    const result = await provisionAppUser(clientWith(write), 'pt')
    expect(write).toHaveBeenCalledWith(authCallbackEndpoint, expect.objectContaining({ body: { locale: 'pt' } }))
    expect(result).toBe('provisioned')
  })

  describe('with an install source', () => {
    const source = (page?: string, isWanted = true) => ({
      claim: jest.fn(() => isWanted), close: jest.fn(), isWanted: () => isWanted, read: jest.fn(async () => page),
    })
    const bodies = (write: jest.Mock) => write.mock.calls.map(([, options]) => options.body)

    it.each(['login', 'demo', 'signup', undefined])('never asks Play about an account the API does not call new (%s)', async (outcome) => {
      const write = jest.fn().mockResolvedValue({ appuserKey: 1, outcome })
      const install = source('pageHome')
      await expect(provisionAppUser(clientWith(write), 'en', undefined, undefined, install)).resolves.toBe('provisioned')
      expect(bodies(write)).toEqual([{ askBeforeCreating: true, locale: 'en' }])
      expect(install.read).not.toHaveBeenCalled()
      expect(install.close).not.toHaveBeenCalled()
    })

    it.each([['pageHome', { landingSource: 'pageHome' }], [undefined, {}]])('creates a new account with the page %s and the rest of its sign-up', async (page, sent) => {
      const write = jest.fn().mockResolvedValueOnce({ outcome: 'new' })
        .mockResolvedValueOnce({ appuserKey: 1, joinScope: 'a'.repeat(64), outcome: 'signup' })
      const install = source(page)
      await expect(provisionAppUser(clientWith(write), 'en', 'invite', true, install)).resolves.toEqual({ joinScope: 'a'.repeat(64) })
      expect(bodies(write)[1]).toEqual({ fromDemo: true, inviteToken: 'invite', locale: 'en', ...sent })
      expect(install.close).toHaveBeenCalledTimes(1)
    })

    it.each([
      ['before the API said anything', jest.fn().mockRejectedValue(new ApiError('network')), 0],
      ['as the account was created', jest.fn().mockResolvedValueOnce({ outcome: 'new' }).mockRejectedValue(new ApiError('network')), 1],
    ])('keeps the source for another try when the connection drops %s', async (_case, write, reads) => {
      const install = source('pageHome')
      await expect(provisionAppUser(clientWith(write), 'en', undefined, undefined, install)).resolves.toBe('unavailable')
      expect(install.read).toHaveBeenCalledTimes(reads)
      expect(install.close).not.toHaveBeenCalled()
    })

    it('asks Play nothing and creates nothing once the check is no longer wanted', async () => {
      const write = jest.fn().mockResolvedValue({ outcome: 'new' })
      const install = source('pageHome', false)
      await expect(provisionAppUser(clientWith(write), 'en', undefined, undefined, install)).resolves.toBe('unavailable')
      expect(write).toHaveBeenCalledTimes(1)
      expect(install.read).not.toHaveBeenCalled()
      expect(install.close).not.toHaveBeenCalled()
    })
  })

  it('returns failed when the server refuses the callback', async () => {
    const write = jest.fn().mockRejectedValue(new ApiError('http', 400))
    await expect(provisionAppUser(clientWith(write), 'en')).resolves.toBe('failed')
    expect(write).toHaveBeenCalledTimes(1)
  })

  it.each([['it'], ['fr'], ['de']] as const)('signs in with en on a server that predates %s', async (locale) => {
    // A server without the account language rejects it in its locale enum with a plain validation
    // 400 before any handler runs; refusing the callback there would sign out everyone whose
    // phone speaks that language.
    const write = jest.fn()
      .mockRejectedValueOnce(new ApiError('http', 400, { serverCode: 'bad_request' }))
      .mockImplementationOnce(async (_endpoint, opts) => { opts.commit({}); return {} })
    await expect(provisionAppUser(clientWith(write), locale, 'invite-tok-1')).resolves.toBe('provisioned')
    expect(write.mock.calls.map(([, opts]) => opts.body)).toEqual([
      { inviteToken: 'invite-tok-1', locale },
      { inviteToken: 'invite-tok-1', locale: 'en' },
    ])
  })

  it.each([['it'], ['fr'], ['de']] as const)('returns failed when the server refuses the en retry after %s too', async (locale) => {
    const write = jest.fn().mockRejectedValue(new ApiError('http', 400, { serverCode: 'bad_request' }))
    await expect(provisionAppUser(clientWith(write), locale)).resolves.toBe('failed')
    expect(write).toHaveBeenCalledTimes(2)
  })

  it.each([['it'], ['fr'], ['de']] as const)('does not ask again in %s after the unverified reconnect, which has already sent its email', async (locale) => {
    const write = jest.fn().mockRejectedValue(new ApiError('http', 400, { serverCode: 'account_reconnect_email_unverified' }))
    await expect(provisionAppUser(clientWith(write), locale)).resolves.toBe('failed')
    expect(write).toHaveBeenCalledTimes(1)
  })

  it.each([['en'], ['pt'], ['es']] as const)('does not ask again in en for a %s validation reject', async (locale) => {
    const write = jest.fn().mockRejectedValue(new ApiError('http', 400, { serverCode: 'bad_request' }))
    await expect(provisionAppUser(clientWith(write), locale)).resolves.toBe('failed')
    expect(write).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['a 400 without a code', new ApiError('http', 400), 'failed'],
    ['a forbidden callback', new ApiError('http', 403), 'failed'],
    ['a transient failure', new ApiError('http', 503), 'unavailable'],
  ] as const)('does not ask again in en after %s', async (_label, error, outcome) => {
    const write = jest.fn().mockRejectedValue(error)
    await expect(provisionAppUser(clientWith(write), 'it')).resolves.toBe(outcome)
    expect(write).toHaveBeenCalledTimes(1)
  })

  it('returns failed for a non-API error', async () => {
    const write = jest.fn().mockRejectedValue(new Error('boom'))
    await expect(provisionAppUser(clientWith(write), 'en')).resolves.toBe('failed')
  })

  it.each([
    ['a network failure', new ApiError('network')],
    ['a server error', new ApiError('http', 503)],
    ['rate limiting', new ApiError('http', 429)],
  ])('returns unavailable (transient) for %s', async (_label, error) => {
    const write = jest.fn().mockRejectedValue(error)
    await expect(provisionAppUser(clientWith(write), 'en')).resolves.toBe('unavailable')
  })

  it('includes the invite token in the body when provided', async () => {
    const write = jest.fn().mockImplementation(async (_endpoint, opts) => { opts.commit({}); return {} })
    const result = await provisionAppUser(clientWith(write), 'en', 'invite-tok-1')
    expect(write).toHaveBeenCalledWith(authCallbackEndpoint, expect.objectContaining({
      body: { inviteToken: 'invite-tok-1', locale: 'en' },
    }))
    expect(result).toBe('provisioned')
  })

  it('only carries a guide into the session when the server confirms the join', async () => {
    const joinScope = 'a'.repeat(64)
    const write = jest.fn().mockResolvedValueOnce({ outcome: 'login' }).mockResolvedValue({ joinScope })
    const client = clientWith(write)
    await expect(provisionAppUser(client, 'en', 'synthetic')).resolves.toBe('provisioned')
    await expect(provisionAppUser(client, 'en', 'synthetic')).resolves.toEqual({ joinScope })
    await expect(provisionAppUser(client, 'en')).resolves.toBe('provisioned')
  })

  it('omits the invite token when not provided', async () => {
    const write = jest.fn().mockImplementation(async (_endpoint, opts) => { opts.commit({}); return {} })
    await provisionAppUser(clientWith(write), 'en', undefined)
    expect(write).toHaveBeenCalledWith(authCallbackEndpoint, expect.objectContaining({ body: { locale: 'en' } }))
  })

  it('includes fromDemo when signing up from the demo banner', async () => {
    const write = jest.fn().mockImplementation(async (_endpoint, opts) => { opts.commit({}); return {} })
    await provisionAppUser(clientWith(write), 'en', undefined, true)
    expect(write).toHaveBeenCalledWith(authCallbackEndpoint, expect.objectContaining({ body: { fromDemo: true, locale: 'en' } }))
  })

  it('targets POST /v1/auth/callback', () => {
    expect(authCallbackEndpoint.method).toBe('POST')
    expect(authCallbackEndpoint.path).toBe('/v1/auth/callback')
  })
})
