import { createAppAuthAdapter, type BetterAuthClientPort } from './app-auth-adapter'
import { createApiAuthClient } from './auth-client'
import type { BetterAuthExpoStorage } from './secure-session-storage'

// As in cold-start-session.integration.test.ts: only expo-linking's URL builder is used.
jest.mock('expo-linking', () => ({
  createURL: (path: string) => `wondermoney://${path.replace(/^\//, '')}`,
}))

/**
 * Two-factor on and off through the real better-auth client, against a server faked at the fetch
 * boundary that answers as the API does: no password in the body is a validation error, and a wrong
 * one (or any, for an account without one) is `INVALID_PASSWORD`. The app once sent no password and
 * its tests, which mocked the client's success, never noticed (#2146).
 */
const SERVER = 'http://localhost:3011'
const PASSWORD = 'account-password'

const createServer = (accountPassword: string | null) => {
  let enabled = false
  let offline = false
  const bodies: { path: string; body: Record<string, unknown> }[] = []
  const answer = (status: number, body: unknown) => new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  })
  const fetchImpl = async (input: RequestInfo | URL, init?: RequestInit) => {
    if (offline) throw new TypeError('Network request failed')
    const path = new URL(input instanceof Request ? input.url : String(input)).pathname.replace('/api/auth', '')
    if (path === '/get-session') {
      return answer(200, { session: { id: 's1', token: 't1' }, user: { id: 'u1', twoFactorEnabled: enabled } })
    }
    if (path === '/list-accounts') {
      return answer(200, [{ id: 'a1', providerId: 'google' }, ...(accountPassword === null ? [] : [{ id: 'a2', providerId: 'credential' }])])
    }
    const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>
    bodies.push({ path, body })
    if (typeof body.password !== 'string') {
      return answer(400, { code: 'VALIDATION_ERROR', message: '[body.password] Invalid input: expected string, received undefined' })
    }
    if (body.password !== accountPassword) return answer(400, { code: 'INVALID_PASSWORD', message: 'Invalid password' })
    if (path === '/two-factor/enable') {
      enabled = true
      return answer(200, { method: 'totp', totpURI: 'otpauth://totp/WonderMoney:me?secret=JBSWY3DPEHPK3PXP', backupCodes: ['abcde-12345'] })
    }
    enabled = false
    return answer(200, { status: true })
  }
  return { bodies, fetchImpl, isEnabled: () => enabled, goOffline: () => { offline = true } }
}

describe('two-factor and the account password', () => {
  const originalFetch = globalThis.fetch
  afterEach(() => { globalThis.fetch = originalFetch })

  const start = (accountPassword: string | null) => {
    const server = createServer(accountPassword)
    globalThis.fetch = server.fetchImpl as typeof fetch
    const values = new Map<string, string>()
    const storage: BetterAuthExpoStorage = {
      getItem: (key) => values.get(key) ?? null,
      getItemAsync: async (key) => values.get(key) ?? null,
      setItem: (key, value) => { values.set(key, value) },
      setItemAsync: async (key, value) => { values.set(key, value) },
    }
    const client = createApiAuthClient({ baseUrl: SERVER, scheme: 'wondermoney', storage })
    return { auth: createAppAuthAdapter(client as unknown as BetterAuthClientPort), server, values }
  }

  it('sends the password the server asks for, turning two-factor on and then off', async () => {
    const { auth, server, values } = start(PASSWORD)

    await expect(auth.mfaEnrollTotp(PASSWORD)).resolves.toMatchObject({
      status: 'enrolled',
      totp: { secret: 'JBSWY3DPEHPK3PXP' },
      backupCodes: ['abcde-12345'],
    })
    await expect(auth.mfaUnenroll('totp', PASSWORD)).resolves.toEqual({ status: 'unenrolled' })

    expect(server.bodies).toEqual([
      { path: '/two-factor/enable', body: { method: 'totp', password: PASSWORD } },
      { path: '/two-factor/disable', body: { password: PASSWORD } },
    ])
    // Nothing the app keeps on the device holds it.
    expect(JSON.stringify([...values])).not.toContain(PASSWORD)
  })

  it('changes nothing for a wrong password, and says it was wrong', async () => {
    const { auth, server } = start(PASSWORD)
    await expect(auth.mfaEnrollTotp('not-it')).resolves.toEqual({ status: 'invalid-password' })
    expect(server.isEnabled()).toBe(false)

    await auth.mfaEnrollTotp(PASSWORD)
    await expect(auth.mfaUnenroll('totp', 'not-it')).resolves.toEqual({ status: 'invalid-password' })
    expect(server.isEnabled()).toBe(true)
  })

  it('knows an account that has no password from one that does', async () => {
    await expect(start(null).auth.hasPassword()).resolves.toBe(false)
    await expect(start(PASSWORD).auth.hasPassword()).resolves.toBe(true)
  })

  it('does not take a failed lookup for an account without a password', async () => {
    const { auth, server } = start(null)
    server.goOffline()
    await expect(auth.hasPassword()).resolves.toBeNull()
  })
})
