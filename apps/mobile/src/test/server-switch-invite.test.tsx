import { act, render } from '@testing-library/react-native'
import * as Linking from 'expo-linking'
import { useLayoutEffect } from 'react'
import { Text } from 'react-native'

import { RootRuntime } from '@/app/_layout'
import { createDefaultProductRuntime, useProductRuntime } from '@/components/providers/product-runtime-provider'
import { type ServerSwitch, useServerSwitch } from '@/components/providers/server-switch-provider'
import type { HttpRequest } from '@/lib/api/client'
import type { AuthSession, SignUpOutcome } from '@/lib/auth/app-auth'
import { setPendingInviteToken, takePendingInviteToken } from '@/lib/auth/invite-token-store'
import { setJoinInviteToken, takeJoinInviteToken } from '@/lib/auth/join-invite-token-store'
import { bindTokenToServer } from '@/lib/auth/link-server'
import type { LiveAppDependencies } from '@/lib/runtime/live-app-dependencies'
import { readSavedServerUrl, saveServerUrl } from '@/lib/server/server-connection'

/*
 * Two servers, the real root runtime and providers. What each server is sent is recorded, so
 * the tests read what left the phone.
 */
const FIRST = 'https://first.example.test'
const SECOND = 'https://second.example.test'
const TOKEN = 'invite-token-0123456789abcdef'

type FakeServer = Readonly<{
  requests: HttpRequest[]
  dependencies: LiveAppDependencies
  signedIn: (session: AuthSession | null) => void
}>
const mockServers = new Map<string, FakeServer>()

jest.mock('expo-splash-screen', () => ({ preventAutoHideAsync: jest.fn(), hideAsync: jest.fn(async () => undefined) }))
jest.mock('@sentry/react-native', () => ({ __esModule: true, init: jest.fn(), captureException: jest.fn() }))
jest.mock('@/lib/server/server-connection', () => {
  let saved: string | null = null
  return {
    ...jest.requireActual('@/lib/server/server-connection'),
    readSavedServerUrl: () => saved,
    saveServerUrl: async (url: string | null) => { saved = url },
  }
})
jest.mock('@/lib/auth/link-server', () => ({ ...jest.requireActual('@/lib/auth/link-server'), bindTokenToServer: jest.fn(async () => 'usable') }))
jest.mock('@/lib/auth/session-namespace', () => ({
  ...jest.requireActual('@/lib/auth/session-namespace'),
  clearBetterAuthSession: jest.fn(async () => undefined),
}))
jest.mock('@/lib/runtime/live-app-dependencies', () => ({
  createLiveAppDependencies: (_env: unknown, _appState: unknown, _fetch: unknown, url: string | null) => {
    // Undefined while this file's imports run: the layout builds its default runtime on import.
    const server = (mockServers as Map<string, FakeServer> | undefined)?.get(url ?? 'https://first.example.test')
    return server ? { status: 'available', dependencies: server.dependencies } : { status: 'unavailable' }
  },
}))
jest.mock('@/features/root/root-router', () => ({ RootRouter: () => <mockProbe.Component /> }))

const mockProbe = { Component: Probe }
type Seen = { runtime: ReturnType<typeof useProductRuntime>; server: ServerSwitch }
const seen = {} as Seen
function Probe() {
  const runtime = useProductRuntime()
  const server = useServerSwitch() as ServerSwitch
  useLayoutEffect(() => { Object.assign(seen, { runtime, server }) }, [runtime, server])
  return <Text>{runtime.routeState.status}</Text>
}

function createServer(apiBaseUrl: string, signUp: SignUpOutcome): FakeServer {
  const requests: HttpRequest[] = []
  const listeners = new Set<(state: never) => void>()
  const session = { user: { id: 'person' }, accessToken: 'bearer' } as unknown as AuthSession
  return {
    requests,
    signedIn: (next) => listeners.forEach((listener) => listener({ status: 'ready', session: next } as never)),
    dependencies: {
      apiBaseUrl,
      usesDefaultServer: false,
      analytics: {},
      errorReporting: {},
      passwordRecovery: {},
      runtimeFactory: createDefaultProductRuntime,
      transport: {
        request: async (request: HttpRequest) => {
          requests.push(request)
          return { status: 200, body: {} }
        },
      },
      auth: {
        getSession: async () => ({ data: { session }, error: null }),
        getState: async () => ({ status: 'authenticated', session }),
        refreshSession: async () => ({ data: { session }, error: null }),
        getAuthenticatorAssuranceLevel: async () => ({ data: { currentLevel: 'aal2', nextLevel: 'aal2' }, error: null }),
        signOutLocal: async () => ({ error: null }),
        signUp: async () => signUp,
        signInWithIdToken: async () => ({ status: 'unavailable' }),
        signInWithBrowser: async () => ({ status: 'unavailable' }),
      },
      createSessionLifecycle: () => ({
        state: { status: 'ready', session: null },
        start: async () => undefined,
        dispose: async () => undefined,
        subscribe: (listener: (state: never) => void) => {
          listeners.add(listener)
          return () => { listeners.delete(listener) }
        },
      }),
    } as unknown as LiveAppDependencies,
  }
}

async function startOnFirst(signUp: SignUpOutcome) {
  const first = createServer(FIRST, signUp)
  const second = createServer(SECOND, { status: 'unavailable' })
  mockServers.set(FIRST, first).set(SECOND, second)
  await render(<RootRuntime dependencies={{ status: 'available', dependencies: first.dependencies }} locale="en" />)
  await act(async () => {})
  return { first, second }
}

const sent = (requests: readonly HttpRequest[]) => JSON.stringify(requests.map(({ path, body }) => ({ path, body })))

describe('an invite token and a server switch', () => {
  beforeEach(() => {
    takePendingInviteToken()
    takeJoinInviteToken()
    jest.restoreAllMocks()
    void saveServerUrl(null)
  })

  it.each<SignUpOutcome['status']>(['unavailable', 'email-taken', 'accepted'])(
    'never reaches the next server after a sign-up that ended %s',
    async (status) => {
      const { second } = await startOnFirst({ status })
      // What the sign-up route does on Continue (app/sign-up.tsx).
      setPendingInviteToken(TOKEN)
      await act(async () => { await seen.runtime.signUp('person@example.test', 'pw12345678', TOKEN) })

      await act(async () => { await seen.server.switchServer(SECOND) })
      await act(async () => { second.signedIn({ user: { id: 'person' }, accessToken: 'bearer' } as unknown as AuthSession) })

      expect(second.requests.map((request) => request.path)).toEqual(['/v1/auth/callback'])
      expect(sent(second.requests)).not.toContain(TOKEN)
    },
  )

  it('is dropped with the last link and a waiting join when the server changes', async () => {
    await startOnFirst({ status: 'accepted' })
    const clear = jest.spyOn(Linking, 'clearInitialURL').mockImplementation(() => undefined)
    setJoinInviteToken(TOKEN)
    await act(async () => { await seen.server.switchServer(SECOND) })
    expect(takeJoinInviteToken()).toBeNull()
    expect(clear).toHaveBeenCalled()
  })

  it('stays when the switch keeps the server, as pairing on it does', async () => {
    await startOnFirst({ status: 'accepted' })
    setPendingInviteToken(TOKEN)
    await act(async () => { await seen.server.switchServer(FIRST) })
    expect(takePendingInviteToken()).toBe(TOKEN)
  })

  it.each([
    ['password', () => seen.runtime.signUp('person@example.test', 'pw12345678', TOKEN)],
    ['Apple or Google', () => seen.runtime.signInWithIdToken('google', 'id-token', 'nonce')],
    ['single sign-on', () => seen.runtime.signInWithSso()],
  ])('is not kept for a later sign-in after a refused %s sign-up', async (_way, submit) => {
    const { first } = await startOnFirst({ status: 'unavailable' })
    setPendingInviteToken(TOKEN)
    await act(async () => { await submit() })
    await act(async () => { first.signedIn({ user: { id: 'someone-else' }, accessToken: 'bearer' } as unknown as AuthSession) })
    expect(sent(first.requests)).not.toContain(TOKEN)
  })

  it('is not kept after a refused Apple or Google sign-up on an account with a second factor', async () => {
    const { first } = await startOnFirst({ status: 'unavailable' })
    Object.assign(first.dependencies.auth, { signInWithIdToken: async () => ({ status: 'mfa-pending' }) as never })
    setPendingInviteToken(TOKEN)
    await act(async () => { await seen.runtime.signInWithIdToken('google', 'id-token', 'nonce') })
    await act(async () => { first.signedIn({ user: { id: 'someone-else' }, accessToken: 'bearer' } as unknown as AuthSession) })
    expect(sent(first.requests)).not.toContain(TOKEN)
  })

  it('is not kept when someone leaves the second factor of a single sign-on', async () => {
    const { first } = await startOnFirst({ status: 'unavailable' })
    Object.assign(first.dependencies.auth, { signInWithBrowser: async () => ({ status: 'mfa-pending' }) as never })
    setPendingInviteToken(TOKEN)
    await act(async () => { await seen.runtime.signInWithSso() })
    await act(async () => { seen.runtime.blockAccess('mfa-required') })
    expect(seen.runtime.routeState.status).toBe('mfa-required')
    await act(async () => { await seen.runtime.signOut() })
    expect(takePendingInviteToken()).toBeNull()
  })

  it('has its server on record before the next address is saved, for an app that ends in between', async () => {
    await startOnFirst({ status: 'accepted' })
    jest.spyOn(Linking, 'getLinkingURL').mockReturnValue(`wondermoney://join?token=${TOKEN}`)
    const order: string[] = []
    jest.mocked(bindTokenToServer).mockImplementation(async (_token, server) => { order.push(`${server} on ${readSavedServerUrl()}`); return 'usable' })
    await act(async () => { await seen.server.switchServer(SECOND) })
    expect(order[0]).toBe(`${FIRST} on null`)
  })

  it('goes with an accepted sign-up to its own server', async () => {
    const { first } = await startOnFirst({ status: 'accepted' })
    setPendingInviteToken(TOKEN)
    await act(async () => { await seen.runtime.signUp('person@example.test', 'pw12345678', TOKEN) })
    await act(async () => { first.signedIn({ user: { id: 'person' }, accessToken: 'bearer' } as unknown as AuthSession) })
    expect(sent(first.requests)).toContain(TOKEN)
  })
})
