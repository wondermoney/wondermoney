import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, render, waitFor } from '@testing-library/react-native'
import { getInstallReferrerAsync } from 'expo-application'
import * as SecureStore from 'expo-secure-store'
import { useEffect } from 'react'
import { Platform } from 'react-native'

import type { HttpRequest } from '@/lib/api/client'
import { SERVER_ANSWER_DEADLINE_MS } from '@/lib/async/with-deadline'
import { setPendingInviteToken, takePendingInviteToken } from '@/lib/auth/invite-token-store'
import { INSTALL_SOURCE_USED_KEY, playInstallSource } from '@/lib/telemetry/install-source'
import { ANALYTICS_PREFERENCE_KEY, resetTelemetryPreferencesCache } from '@/lib/telemetry/telemetry-preference'

import { AppSessionProvider } from './app-session-context'
import { ProductRuntimeProvider, useProductRuntime, type ProductRuntimeContextValue } from './product-runtime-provider'

jest.mock('expo-application', () => ({ getInstallReferrerAsync: jest.fn() }))

const referrer = 'utm_source=toolMortgage&utm_campaign=footer'
const originalPlatform = Platform.OS
const stored = new Map<string, string>()
const session = (id: string, token = `token-${id}`) => ({ user: { id }, accessToken: token })
type Session = ReturnType<typeof session>

function Probe({ capture }: { capture: (value: ProductRuntimeContextValue) => void }) {
  const value = useProductRuntime()
  useEffect(() => capture(value), [capture, value])
  return null
}

/** The API's accounts, answering `POST /v1/auth/callback` as `controller/auth.ts` does. */
function fakeApi(existing: Record<string, 'demo' | 'login'> = {}) {
  const accounts = new Map(Object.entries(existing))
  const signups: Record<string, unknown>[] = []
  const requests: HttpRequest[] = []
  const faults: ('down' | Promise<void>)[] = []
  const request = async (input: HttpRequest) => {
    requests.push(input)
    const fault = faults.shift()
    if (fault === 'down') return { status: 503, body: {} }
    await fault
    const body = input.body as Record<string, unknown>
    const user = String(input.headers.Authorization).replace(/^Bearer token-(\w+).*$/, '$1')
    const outcome = accounts.get(user)
    if (outcome) return { status: 200, body: { appuserKey: 1, outcome } }
    if (body.askBeforeCreating) return { status: 200, body: { outcome: 'new' } }
    accounts.set(user, 'login')
    signups.push(body)
    return { status: 200, body: { appuserKey: 1, outcome: 'signup' } }
  }
  return { faults, request, requests, signups }
}

async function openApp(api: ReturnType<typeof fakeApi>, start: Session | null = null) {
  let current: Session | null = start
  let latest!: ProductRuntimeContextValue
  const queryClient = new QueryClient()
  const signsIn = (status = 'accepted') => jest.fn(async () => ({ status }))
  const auth = {
    classifyAuthError: jest.fn(() => 'transient'),
    getSession: jest.fn(async () => ({ data: { session: current }, error: null })),
    refreshSession: jest.fn(async () => ({ data: { session: current }, error: null })),
    signInWithBrowser: signsIn(),
    signInWithIdToken: signsIn(),
    signInWithPasskey: signsIn(),
    signInWithPassword: signsIn(),
    signOutLocal: jest.fn(async () => ({ error: null })),
    signUp: signsIn(),
  }
  const tree = () => (
    <QueryClientProvider client={queryClient}>
      <AppSessionProvider session={current as never}>
        <ProductRuntimeProvider
          auth={auth as never}
          beforeSignOut={async () => undefined}
          installSource={playInstallSource}
          transport={{ request: api.request } as never}
        >
          <Probe capture={(value) => { latest = value }} />
        </ProductRuntimeProvider>
      </AppSessionProvider>
    </QueryClientProvider>
  )
  const view = await render(tree())
  const becomes = (status: string) => waitFor(() => expect(latest.routeState.status).toBe(status))
  const attempts = {
    email: () => latest.signUp('person@example.test', 'pw12345678'),
    google: () => latest.signInWithIdToken('google', 'id-token', 'nonce'),
    passkey: () => latest.signInWithPasskey(),
    password: () => latest.signInWithPassword('person@example.test', 'pw12345678'),
    sso: () => latest.signInWithSso(),
  }
  const setSession = async (next: Session | null) => {
    current = next
    await view.rerender(tree())
  }
  return {
    becomes,
    current: () => latest,
    close: async () => {
      await view.unmount()
      queryClient.clear()
    },
    setSession,
    store: (next: Session) => { current = next },
    signIn: async (how: keyof typeof attempts, as: Session, status = 'authenticated') => {
      await act(async () => { await attempts[how]() })
      await setSession(as)
      await becomes(status)
    },
    signOut: async () => {
      await act(async () => { await latest.signOut() })
      await setSession(null)
      await becomes('signed-out')
    },
  }
}

beforeEach(() => {
  Platform.OS = 'android'
  stored.clear()
  resetTelemetryPreferencesCache()
  takePendingInviteToken()
  jest.spyOn(SecureStore, 'getItem').mockImplementation((key) => stored.get(key) ?? null)
  jest.spyOn(SecureStore, 'setItem').mockImplementation((key, value) => { stored.set(key, value) })
  jest.mocked(getInstallReferrerAsync).mockReset().mockResolvedValue(referrer)
})
afterEach(() => {
  Platform.OS = originalPlatform
  jest.restoreAllMocks()
})

describe('the page an Android install came from', () => {
  it.each(['email', 'google', 'sso'] as const)('goes with an account created through %s', async (how) => {
    const api = fakeApi()
    const app = await openApp(api)
    await app.signIn(how, session('new'))
    expect(api.signups).toEqual([expect.objectContaining({ landingSource: 'toolMortgage' })])
    await app.close()
  })

  // Usage analytics may be off on the account. Nothing on this phone says so yet.
  it.each(['google', 'sso', 'password', 'passkey'] as const)('is neither read nor sent for an account that exists (%s)', async (how) => {
    const api = fakeApi({ old: 'login' })
    const app = await openApp(api)
    await app.signIn(how, session('old'))
    expect(getInstallReferrerAsync).not.toHaveBeenCalled()
    expect(JSON.stringify(api.requests.map(({ body }) => body))).not.toContain('landingSource')
    expect(api.requests).toHaveLength(1)
    await app.close()
  })

  it('is not read when a phone that is already signed in starts, as after an update', async () => {
    const api = fakeApi({ old: 'login' })
    const app = await openApp(api, session('old'))
    await app.becomes('authenticated')
    expect(getInstallReferrerAsync).not.toHaveBeenCalled()
    expect(api.requests[0].body).not.toHaveProperty('askBeforeCreating')
    await app.close()
  })

  it('is still there for a sign-up after the demo, and only for the first', async () => {
    const api = fakeApi({ demo: 'demo' })
    // Opening the demo rebuilds the providers on its session.
    const app = await openApp(api, session('demo'))
    await app.becomes('authenticated')
    expect(getInstallReferrerAsync).not.toHaveBeenCalled()
    await app.signOut()
    await app.signIn('email', session('first'))
    await app.signOut()
    await app.signIn('email', session('second'))
    expect(api.signups.map((body) => body.landingSource)).toEqual(['toolMortgage', undefined])
    expect(getInstallReferrerAsync).toHaveBeenCalledTimes(1)
    await app.close()
  })

  it('is neither read nor asked about with usage analytics off on the phone', async () => {
    stored.set(ANALYTICS_PREFERENCE_KEY, 'off')
    const api = fakeApi()
    const app = await openApp(api)
    await app.signIn('email', session('new'))
    expect(getInstallReferrerAsync).not.toHaveBeenCalled()
    expect(api.requests).toHaveLength(1)
    expect(api.signups[0]).not.toHaveProperty('landingSource')
    await app.close()
  })

  it('survives an account check that failed, also when the person then signs in with the new password', async () => {
    const api = fakeApi()
    api.faults.push('down')
    const app = await openApp(api)
    setPendingInviteToken('invite-1')
    await app.signIn('email', session('new'), 'signed-out')
    expect(api.signups).toEqual([])
    await app.signIn('password', session('new', 'token-new-2'))
    expect(api.signups).toEqual([expect.objectContaining({ inviteToken: 'invite-1', landingSource: 'toolMortgage' })])
    await app.close()
  })

  it.each([
    ['new', { inviteToken: 'invite-1', landingSource: 'toolMortgage' }],
    ['other', {}],
  ])('keeps the sign-up when the session changes during the check, for the same person only (%s)', async (user, kept) => {
    const api = fakeApi()
    let release!: () => void
    api.faults.push(new Promise<void>((resolve) => { release = resolve }))
    const app = await openApp(api)
    setPendingInviteToken('invite-1')
    await act(async () => { await app.current().signUp('person@example.test', 'pw12345678', 'invite-1') })
    await app.setSession(session('new'))
    await app.setSession(session(user, `token-${user}-2`))
    await act(async () => { release() })
    await app.becomes('authenticated')
    const { locale: _locale, ...sent } = api.signups[0]
    expect(sent).toEqual(kept)
    expect(api.signups).toHaveLength(1)
    await app.close()
  })

  describe('when the API says "new" only after the person gave up on the check', () => {
    /** Signs in to the wrong Google account and waits until the app says it did not work. */
    const giveUpOnTheWrongAccount = async () => {
      const api = fakeApi()
      let answer!: () => void
      api.faults.push(new Promise<void>((resolve) => { answer = resolve }))
      const app = await openApp(api)
      jest.useFakeTimers()
      try {
        await act(async () => { await app.current().signInWithIdToken('google', 'id-token', 'nonce') })
        await app.setSession(session('wrong'))
        await act(async () => { await jest.advanceTimersByTimeAsync(SERVER_ANSWER_DEADLINE_MS) })
      } finally {
        jest.useRealTimers()
      }
      expect(app.current().routeState.status).toBe('signed-out')
      return { answer: () => act(async () => { answer(); await new Promise((resolve) => setTimeout(resolve, 20)) }), api, app }
    }

    it.each<[string, (app: Awaited<ReturnType<typeof openApp>>) => void]>([
      ['the Google sheet opens again', (app) => app.current().dropOverdueCheck()],
      ['a new sign-in starts', (app) => { void app.current().signInWithPassword('person@example.test', 'pw12345678') }],
    ])('asks Play nothing and creates nothing once %s', async (_case, giveUp) => {
      const { answer, api, app } = await giveUpOnTheWrongAccount()
      await act(async () => { giveUp(app) })
      await answer()
      expect(getInstallReferrerAsync).not.toHaveBeenCalled()
      expect(api.requests).toHaveLength(1)
      expect(stored.has(INSTALL_SOURCE_USED_KEY)).toBe(false)
      await app.close()
    })

    it('leaves the source and the invite to the account the person then creates', async () => {
      const { answer, api, app } = await giveUpOnTheWrongAccount()
      await act(async () => { app.current().dropOverdueCheck() })
      setPendingInviteToken('invite-right')
      await act(async () => { await app.current().signInWithIdToken('google', 'id-token', 'nonce') })
      // The new session is stored before the providers hear of it.
      app.store(session('right'))
      await answer()
      expect(api.signups).toEqual([])
      await app.setSession(session('right'))
      await app.becomes('authenticated')
      expect(api.signups).toEqual([expect.objectContaining({ inviteToken: 'invite-right', landingSource: 'toolMortgage' })])
      expect(String(api.requests.at(-1)?.headers.Authorization)).toContain('token-right')
      await app.close()
    })
  })
})
