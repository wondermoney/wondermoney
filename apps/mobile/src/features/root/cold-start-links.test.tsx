import { type Href, router, Stack } from 'expo-router'
import { act, fireEvent, renderRouter, screen } from 'expo-router/testing-library'
// After the testing library, which installs its own stand-in for this module.
import * as Linking from 'expo-linking'
import { type ReactNode, useEffect, useState } from 'react'
import { Alert, Linking as ReactNativeLinking, Platform, Pressable, Text, TextInput } from 'react-native'

import { resetEarlyLinks } from '@/lib/navigation/early-link'
import { redirectSystemPath } from '@/app/+native-intent'
import NotFoundRoute from '@/app/+not-found'
import SignInRoute from '@/app/sign-in'
import WelcomeRoute from '@/app/welcome'
import ExampleDataRoute from '@/app/example'
import OnboardingLayout from '@/app/onboarding/_layout'
import { AppLockProvider } from '@/components/providers/app-lock-provider'
import { AppProviders, type SessionLifecycle } from '@/components/providers/app-providers'
import { AuthenticatedRouteBoundary } from '@/components/providers/authenticated-route-boundary'
import { ServerSwitchProvider } from '@/components/providers/server-switch-provider'
import { SessionPreferencesProvider } from '@/components/providers/session-preferences-provider'
import { ProductRuntimeProvider, useProductRuntime } from '@/components/providers/product-runtime-provider'
import { AppLockGate } from '@/features/security/app-lock-gate'
import { forgetServerLinks } from '@/features/auth/forget-server-links'
import { takePendingRecoveryTokens } from '@/features/auth/recovery-token-store'
import type { AuthSession } from '@/lib/auth/app-auth'
import { provisionAppUser } from '@/lib/auth/provision-app-user'
import type { SessionLifecycleState } from '@/lib/auth/session-lifecycle'
import { takePendingInviteToken } from '@/lib/auth/invite-token-store'
import { takeJoinInviteToken } from '@/lib/auth/join-invite-token-store'
import { getAppLockPreference } from '@/lib/security/app-lock-preference'

import { rememberSignedIn } from '@/lib/auth/first-run-intro'
import { requestSignUpAfterSignOut, takeSignUpAfterSignOut } from '@/lib/auth/sign-up-after-sign-out'

import { useFirstScreenReady } from './first-screen'
import { RootRouter } from './root-router'

jest.mock('@/lib/auth/provision-app-user', () => ({ provisionAppUser: jest.fn() }))
jest.mock('@/features/preferences/use-telemetry-preferences', () => ({ useTelemetryPreferences: () => undefined }))
jest.mock('@/features/onboarding/use-onboarding-goals', () => ({ useOnboardingGoalsUpload: () => undefined }))
jest.mock('@/lib/security/app-lock-preference', () => ({ getAppLockPreference: jest.fn(), setAppLockPreference: jest.fn() }))
jest.mock('@/lib/security/local-authentication-adapter', () => ({ authenticateWithDeviceAsync: jest.fn(async () => true), checkLocalAuthCapability: jest.fn() }))

// Expo Router prints this deprecation once per link and process, in whichever test comes first, so
// the whole file is watched and the check comes last.
const routerDeprecations: string[] = []
const warn = console.warn
beforeAll(() => {
  console.warn = (...args: unknown[]) => {
    if (/deprecated/.test(String(args[0])) && /redirectTo|Protected/.test(String(args[0]))) routerDeprecations.push(String(args[0]))
    warn(...args)
  }
})
afterAll(() => {
  console.warn = warn
  expect(routerDeprecations).toEqual([])
})

// The keychain outlives the app's process, so these tests share one.
const mockKeychain = new Map<string, string>()
jest.mock('expo-secure-store', () => ({
  getItem: (key: string) => mockKeychain.get(key) ?? null,
  setItem: (key: string, value: string) => { mockKeychain.set(key, value) },
  setItemAsync: async (key: string, value: string) => { mockKeychain.set(key, value) },
}))
jest.mock('expo-crypto', () => ({
  CryptoDigestAlgorithm: { SHA256: 'SHA-256' },
  CryptoEncoding: { HEX: 'hex' },
  digestStringAsync: async (_algorithm: string, value: string) => (
    jest.requireActual<typeof import('node:crypto')>('node:crypto').createHash('sha256').update(value).digest('hex')
  ),
}))
/** Where the app keeps that someone has signed in on this phone (`lib/auth/first-run-intro.ts`). */
const SIGNED_IN_BEFORE = 'wondermoney.auth.signedInBefore'
beforeEach(() => mockKeychain.clear())

const person = { user: { id: 'person' }, accessToken: 'token' } as unknown as AuthSession

/** A stored session that is read when the test says so, as the keychain and the server answer after the first render. */
function createLifecycle() {
  let state: SessionLifecycleState<AuthSession> = { status: 'loading' }
  const listeners = new Set<(next: SessionLifecycleState<AuthSession>) => void>()
  const value: SessionLifecycle<AuthSession> = {
    get state() { return state },
    start: async () => undefined,
    dispose: async () => undefined,
    subscribe: (listener) => {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
  }
  return {
    value,
    emit: (next: SessionLifecycleState<AuthSession>) => {
      state = next
      listeners.forEach((listener) => listener(next))
    },
  }
}

/** Every screen in the order it opened, so one that shows only for a moment counts too. */
let screensOpened: string[] = []
function useNoteOpened(name: string) {
  useEffect(() => { screensOpened.push(name) }, [name])
}

function Welcome() {
  useNoteOpened('welcome screen')
  return <Text>welcome screen</Text>
}

function SignIn() {
  useNoteOpened('sign-in screen')
  const { activationError, blockAccess } = useProductRuntime()
  return (
    <>
      <Text>{activationError ? 'sign-in with a notice' : 'sign-in screen'}</Text>
      <Pressable accessibilityLabel="ask for a code" onPress={() => blockAccess('mfa-required')} />
    </>
  )
}

function Access() {
  const { completeMfaVerification, signOut } = useProductRuntime()
  return (
    <>
      <Text>access screen</Text>
      <Pressable accessibilityLabel="accept the code" onPress={() => { void completeMfaVerification() }} />
      <Pressable accessibilityLabel="sign out" onPress={() => { void signOut() }} />
    </>
  )
}

/** A page that stands in for a real one: like them, it says when it can be shown. */
function Page({ name }: { name: string }) {
  useNoteOpened(name)
  useFirstScreenReady()
  return <Text>{name}</Text>
}

/** What a request that finds the second factor missing does, whatever is on the screen. */
let askForACode: () => void = () => undefined

/** Home remembers who signed in, as the signed-in shell does, when the test asks for it. */
function Home({ remembers }: { remembers: boolean }) {
  const { blockAccess, signOut } = useProductRuntime()
  useEffect(() => { askForACode = () => blockAccess('mfa-required') }, [blockAccess])
  useEffect(() => { if (remembers) rememberSignedIn() }, [remembers])
  return (
    <>
      <Page name="home screen" />
      <Pressable accessibilityLabel="sign out" onPress={() => { void signOut() }} />
      {/* As the demo banner does (features/navigation/demo-banner.tsx). */}
      <Pressable
        accessibilityLabel="create your account"
        onPress={() => {
          requestSignUpAfterSignOut()
          void signOut()
        }}
      />
    </>
  )
}

/** A sign-up form that keeps what is typed for as long as it stays open. */
function SignUpForm() {
  const [email, setEmail] = useState('')
  return <TextInput accessibilityLabel="email" onChangeText={setEmail} value={email} />
}

/** Reads its invite once, when it opens, as the sign-up and join screens do. */
function InviteScreen({ name, take }: { name: string; take: () => string | null }) {
  const [token] = useState(take)
  if (token) invitesRead.push(token)
  return <Page name={name} />
}
let invitesRead: string[] = []

const FIRST_SERVER = 'https://api.example.test'
const NEXT_SERVER = 'https://next.example.test'
const appStateListeners = new Set<(state: string) => void>()
const appState = {
  currentState: 'active',
  addEventListener: (_event: string, listener: (state: string) => void) => {
    appStateListeners.add(listener)
    return { remove: () => { appStateListeners.delete(listener) } }
  },
}

// Expo Router copies this module on first use, apart from the copy imported here, so both get one
// listener, set once, for whichever phone runs.
let listenToPhone: (listener: (event: { url: string }) => void) => { remove: () => void } = () => ({ remove: () => undefined })
for (const linking of [Linking, jest.requireMock('expo-linking')] as { addEventListener: unknown }[]) {
  linking.addEventListener = (_event: string, listener: (event: { url: string }) => void) => listenToPhone(listener)
}

/**
 * The phone's side of links: it keeps the last one until the app clears it, and tells whoever
 * listens at that moment. The first link of React Native's own module never changes in a run.
 */
function createPhone(startLink: string | null) {
  let last = startLink
  const listeners = new Set<(event: { url: string }) => void>()
  const listen = (listener: (event: { url: string }) => void) => {
    listeners.add(listener)
    return { remove: () => { listeners.delete(listener) } }
  }
  jest.spyOn(Linking, 'useLinkingURL').mockImplementation(function useLinkingURL() {
    const [url, setUrl] = useState(last)
    useEffect(() => {
      const subscription = listen((event) => setUrl(event.url))
      return () => subscription.remove()
    }, [])
    return url
  })
  jest.spyOn(Linking, 'getLinkingURL').mockImplementation(() => last)
  jest.spyOn(Linking, 'clearInitialURL').mockImplementation(() => { last = null })
  listenToPhone = listen
  jest.spyOn(ReactNativeLinking, 'getInitialURL').mockResolvedValue(startLink)
  jest.spyOn(ReactNativeLinking, 'addEventListener').mockImplementation(((_event: string, listener: never) => listen(listener)) as never)
  return {
    /** A tap after Expo Router read the start link and before anything listens for more. */
    openUnheard: (url: string) => { last = url },
    open: (url: string) => { last = url; listeners.forEach((listener) => listener({ url })) },
  }
}

/** Starts the app from a link the phone hands it, with the real providers and guards; only the screens are stand-ins. */
async function startApp(link: string, options: { signedInBefore?: boolean; tappedUnheard?: string; server?: string; ownServer?: boolean; remembers?: boolean; realStart?: boolean } = {}) {
  resetEarlyLinks()
  screensOpened = []
  if (options.signedInBefore) mockKeychain.set(SIGNED_IN_BEFORE, '1')
  const phone = createPhone(link)
  const route = redirectSystemPath({ path: link, initial: true }) ?? '/'
  if (options.tappedUnheard) phone.openUnheard(options.tappedUnheard)
  const lifecycle = createLifecycle()
  const createSessionLifecycle = () => lifecycle.value
  const auth = {
    signOutLocal: jest.fn(async () => ({ error: null })),
    getSession: jest.fn(async () => ({ data: { session: person }, error: null })),
  }
  let apiBaseUrl = options.server ?? FIRST_SERVER
  let usesDefaultServer = !options.ownServer
  const rebuilds = new Set<() => void>()
  const Providers = ({ children }: { children: ReactNode }) => {
    const [server, setServer] = useState(0)
    useEffect(() => {
      const rebuild = () => setServer((current) => current + 1)
      rebuilds.add(rebuild)
      return () => { rebuilds.delete(rebuild) }
    }, [])
    return (
      <ServerSwitchProvider value={{ apiBaseUrl, usesDefaultServer, switchServer: jest.fn() }}>
        <AppProviders key={server} createSessionLifecycle={createSessionLifecycle} locale="en">
          <ProductRuntimeProvider auth={auth as never} transport={{ request: jest.fn() } as never}>
            <AppLockProvider appState={appState}>{children}</AppLockProvider>
          </ProductRuntimeProvider>
        </AppProviders>
      </ServerSwitchProvider>
    )
  }
  const app = await renderRouter({
    // The start link is rewritten above; the router asks again for the address it is given here.
    '+native-intent': { redirectSystemPath: (link: { path: string; initial: boolean }) => (link.initial ? link.path : redirectSystemPath(link)) } as never,
    _layout: () => <SessionPreferencesProvider deviceLocale="en"><Providers><RootRouter /></Providers></SessionPreferencesProvider>,
    // Metro discovers sign-in before welcome in the production route map.
    // The real ones carry on to sign-up by themselves after the demo.
    'sign-in': options.realStart ? SignInRoute : SignIn,
    welcome: options.realStart ? WelcomeRoute : Welcome,
    'connect-server': () => null,
    'sign-up': () => <><InviteScreen name="sign-up screen" take={takePendingInviteToken} /><SignUpForm /></>,
    'forgot-password': () => null,
    'reset-password': () => <Text>reset-password screen</Text>,
    access: Access,
    '+not-found': NotFoundRoute,
    'onboarding/_layout': OnboardingLayout,
    'onboarding/create-account': () => <Page name="create-account screen" />,
    'onboarding/index': () => <Page name="onboarding screen" />,
    example: ExampleDataRoute,
    '(app)/_layout': () => <AuthenticatedRouteBoundary><AppLockGate><Stack /></AppLockGate></AuthenticatedRouteBoundary>,
    '(app)/(tabs)/_layout': () => <Stack />,
    '(app)/(tabs)/index': () => <Home remembers={options.remembers === true} />,
    '(app)/goals/index': () => <Page name="goals screen" />,
    '(app)/more/banking/index': () => <Page name="banking screen" />,
    '(app)/settings/household/join': () => <InviteScreen name="join screen" take={takeJoinInviteToken} />,
  }, { initialUrl: route.replace('wondermoney://', '/') })
  return {
    /** A link tapped while the app runs, loading included. */
    tap: (url: string) => act(async () => { phone.open(url) }),
    /** The root layout rebuilds every provider on a server switch, and the session is read again. */
    switchServer: (to: { ownServer?: boolean } = {}) => act(async () => {
      lifecycle.emit({ status: 'loading' })
      await forgetServerLinks(apiBaseUrl)
      apiBaseUrl = NEXT_SERVER
      usesDefaultServer = !to.ownServer
      rebuilds.forEach((rebuild) => rebuild())
    }),
    /** The system ends the app: only the keychain and the link that started it are left. */
    end: async () => {
      await app.unmount()
      invitesRead = []
      takePendingInviteToken()
      takeJoinInviteToken()
      takePendingRecoveryTokens()
    },
    path: () => app.getPathnameWithParams(),
    /** The app leaves the foreground and comes back: with the app lock on it is locked from then on. */
    leaveAndReturn: () => act(async () => { for (const state of ['inactive', 'background', 'active']) appStateListeners.forEach((listener) => listener(state)) }),
    sessionRead: (session: AuthSession | null) => act(async () => { lifecycle.emit({ status: 'ready', session }) }),
    sessionFailed: () => act(async () => { lifecycle.emit({ status: 'recoverable-error' }) }),
  }
}

const settle = () => act(async () => { await jest.advanceTimersByTimeAsync(600) })

describe('a link that starts the app', () => {
  beforeEach(() => {
    jest.mocked(provisionAppUser).mockReset().mockResolvedValue('provisioned')
    jest.mocked(getAppLockPreference).mockReset().mockResolvedValue(false)
  })

  it('opens its page once the stored session is read', async () => {
    const app = await startApp('wondermoney://goals')
    expect(screen.queryByText('goals screen')).not.toBeOnTheScreen()

    await app.sessionRead(person)

    expect(await screen.findByText('goals screen')).toBeOnTheScreen()
    expect(app.path()).toBe('/goals')
  })

  it('waits for the account check before it opens anything', async () => {
    let provisioned!: (outcome: 'provisioned') => void
    jest.mocked(provisionAppUser).mockReturnValue(new Promise((resolve) => { provisioned = resolve }))
    const app = await startApp('wondermoney://goals')
    await app.sessionRead(person)
    expect(screen.queryByText(/screen$/)).not.toBeOnTheScreen()
    expect(screen.getByRole('progressbar')).toBeOnTheScreen()

    await act(async () => { provisioned('provisioned') })

    expect(await screen.findByText('goals screen')).toBeOnTheScreen()
  })

  it('brings a bank connection back to its page with the outcome', async () => {
    const app = await startApp('wondermoney://more/banking?enableBankingConnection=success')
    await app.sessionRead(person)
    expect(await screen.findByText('banking screen')).toBeOnTheScreen()
    expect(app.path()).toBe('/more/banking?justStarted=1&connection=success')
  })

  it('keeps the page behind the app lock until it is unlocked', async () => {
    jest.mocked(getAppLockPreference).mockResolvedValue(true)
    const app = await startApp('wondermoney://goals')
    await app.sessionRead(person)
    const unlock = await screen.findByRole('button', { name: 'Unlock' })
    expect(screen.queryByText('goals screen')).not.toBeOnTheScreen()

    await fireEvent.press(unlock)

    expect(await screen.findByText('goals screen')).toBeOnTheScreen()
  })

  it('opens the signed-out screens for someone signed out', async () => {
    const app = await startApp('wondermoney://goals')
    await app.sessionRead(null)
    expect(await screen.findByText('welcome screen')).toBeOnTheScreen()
    expect(screen.queryByText('goals screen')).not.toBeOnTheScreen()
  })

  it.each([
    ['its page', 'wondermoney://goals', 'goals screen'],
    ['the household invite', 'wondermoney://join?token=invite-token-0123456789abcdef', 'join screen'],
  ])('says the server cannot be reached during the account check, and opens %s after a retry', async (_case, link, expected) => {
    jest.mocked(provisionAppUser).mockResolvedValue('unavailable')
    const app = await startApp(link)
    await app.sessionRead(person)
    expect(await screen.findByText(/server at api\.example\.test can't be reached/)).toBeOnTheScreen()
    expect(screen.queryByText(/screen$/)).not.toBeOnTheScreen()

    jest.mocked(provisionAppUser).mockResolvedValue('provisioned')
    await fireEvent.press(screen.getByRole('button', { name: 'Retry' }))

    expect(await screen.findByText(expected)).toBeOnTheScreen()
  })

  it('ends an account check that is never answered with a retry', async () => {
    jest.mocked(provisionAppUser).mockReturnValue(new Promise(() => undefined))
    const app = await startApp('wondermoney://goals')
    await app.sessionRead(person)
    await act(async () => { await jest.advanceTimersByTimeAsync(60_000) })
    expect(screen.getByRole('button', { name: 'Retry' })).toBeOnTheScreen()

    jest.mocked(provisionAppUser).mockResolvedValue('provisioned')
    await fireEvent.press(screen.getByRole('button', { name: 'Retry' }))
    expect(await screen.findByText('goals screen')).toBeOnTheScreen()
  })

  it.each([
    ['signed in', person, 'home screen'],
    ['signed out', null, 'welcome screen'],
  ])('that nothing answers shows a page with a way home: %s', async (_case, session, home) => {
    const app = await startApp('wondermoney://no/such/page')
    await app.sessionRead(session)
    expect(await screen.findByRole('header', { name: 'Page not found' })).toBeOnTheScreen()

    await fireEvent.press(screen.getByRole('button', { name: 'Go home' }))

    expect(await screen.findByText(home)).toBeOnTheScreen()
  })

  it('never shows the unknown-page screen while someone signs in', async () => {
    const app = await startApp('wondermoney://')
    await app.sessionRead(null)
    expect(await screen.findByText('welcome screen')).toBeOnTheScreen()
    jest.mocked(provisionAppUser).mockReturnValue(new Promise(() => undefined))
    await app.sessionRead(person)
    expect(screen.queryByText('Page not found')).not.toBeOnTheScreen()
    expect(screen.queryByText(/sitemap/i)).not.toBeOnTheScreen()
    expect(screen.getByRole('progressbar')).toBeOnTheScreen()
  })

  it.each([
    ['Home', 'wondermoney://', 'home screen'],
    ['a page', 'wondermoney://goals', 'goals screen'],
  ])('opens Home for someone who signs out and in again after starting on %s', async (_case, link, first) => {
    const app = await startApp(link)
    await app.sessionRead(person)
    expect(await screen.findByText(first)).toBeOnTheScreen()
    await app.sessionRead(null)
    expect(await screen.findByText('welcome screen')).toBeOnTheScreen()
    await app.sessionRead(person)
    await settle()
    expect(screen.getByText('home screen')).toBeOnTheScreen()
  })

  it('still opens after the session could not be read at first', async () => {
    const app = await startApp('wondermoney://goals')
    await app.sessionFailed()
    await fireEvent.press(screen.getByRole('button', { name: 'Retry' }))
    await app.sessionRead(person)
    expect(await screen.findByText('goals screen')).toBeOnTheScreen()
  })

  it.each([
    ['a page', 'wondermoney://goals', person, 'goals screen'],
    ['a page, which stays closed to someone signed out', 'wondermoney://goals', null, 'welcome screen'],
    ['an invite', 'wondermoney://join?token=invite-token-0123456789abcdef', person, 'join screen'],
  ])('follows one tapped before the app listened for links: %s', async (_case, tapped, session, expected) => {
    const app = await startApp('wondermoney://', { tappedUnheard: tapped })
    await app.sessionRead(session)
    expect(await screen.findByText(expected)).toBeOnTheScreen()
  })

  it('follows a page tapped before the app listened once, not again on the next server', async () => {
    const app = await startApp('wondermoney://', { tappedUnheard: 'wondermoney://goals' })
    await app.sessionRead(person)
    expect(await screen.findByText('goals screen')).toBeOnTheScreen()
    await app.switchServer()
    await app.sessionRead(null)
    await app.sessionRead(person)
    expect(await screen.findByText('home screen')).toBeOnTheScreen()
  })

  it('opens Home for a plain start', async () => {
    const app = await startApp('wondermoney://')
    await app.sessionRead(person)
    expect(await screen.findByText('home screen')).toBeOnTheScreen()
  })

  it('never opens the example data: its address leads Home', async () => {
    const app = await startApp('wondermoney://example')
    await app.sessionRead(person)
    await settle()
    expect(await screen.findByText('home screen')).toBeOnTheScreen()
    expect(app.path()).toBe('/')
    expect(screen.queryByTestId('example-frame')).toBeNull()
  })

  it('keeps a pairing code for sign-in', async () => {
    const app = await startApp('wondermoney://pair?server=https%3A%2F%2Fapi.example.test&code=abcdefghijklmnop')
    await app.sessionRead(null)
    expect(await screen.findByText('sign-in screen')).toBeOnTheScreen()
    expect(app.path()).toContain('pairCode=abcdefghijklmnop')
  })

  it('opens the household invite for someone signed in', async () => {
    const app = await startApp('wondermoney://join?token=invite-token-0123456789abcdef')
    await app.sessionRead(person)
    expect(await screen.findByText('join screen')).toBeOnTheScreen()
  })

  it.each([[false], [true]])('opens sign-up from a household invite for someone signed out (signed in here before: %s)', async (signedInBefore) => {
    const app = await startApp('wondermoney://join?token=invite-token-0123456789abcdef', { signedInBefore })
    await app.sessionRead(null)
    expect(await screen.findByText('sign-up screen')).toBeOnTheScreen()
  })

  it('opens a password reset for someone signed out', async () => {
    const app = await startApp('wondermoney://reset-password?token=abc')
    await app.sessionRead(null)
    expect(await screen.findByText('reset-password screen')).toBeOnTheScreen()
  })

  it('keeps the onboarding pages behind the app lock too', async () => {
    jest.mocked(getAppLockPreference).mockResolvedValue(true)
    const app = await startApp('wondermoney://onboarding/create-account?version=1')
    await app.sessionRead(person)
    const unlock = await screen.findByRole('button', { name: 'Unlock' })
    expect(screen.queryByText(/screen$/)).not.toBeOnTheScreen()

    await fireEvent.press(unlock)

    expect(await screen.findByText('create-account screen')).toBeOnTheScreen()
    expect(app.path()).toBe('/onboarding/create-account?version=1')
  })

  it.each(['onboarding', 'onboarding/create-account'])('opens %s without a lock for someone who has none', async (page) => {
    const app = await startApp(`wondermoney://${page}`)
    await app.sessionRead(person)
    expect(await screen.findByText(page === 'onboarding' ? 'onboarding screen' : 'create-account screen')).toBeOnTheScreen()
    expect(screen.queryByRole('button', { name: 'Unlock' })).not.toBeOnTheScreen()
  })
})

describe('the first signed-out screen', () => {
  beforeEach(() => {
    jest.mocked(provisionAppUser).mockReset().mockResolvedValue('provisioned')
    jest.mocked(getAppLockPreference).mockReset().mockResolvedValue(false)
  })

  it.each([
    ['someone new', {}, 'welcome screen', '/welcome'],
    ['someone who signed in here before', { signedInBefore: true }, 'sign-in screen', '/sign-in'],
    ['someone new on their own server', { ownServer: true }, 'sign-in screen', '/sign-in'],
  ])('is the only one that opens: %s', async (_case, options, expected, path) => {
    for (const link of ['wondermoney://', 'wondermoney://goals']) {
      const app = await startApp(link, options)
      await app.sessionRead(null)
      await settle()
      expect(screen.getByText(expected)).toBeOnTheScreen()
      expect(screen.queryByRole('progressbar')).not.toBeOnTheScreen()
      expect(screensOpened).toEqual([expected])
      expect(app.path()).toBe(path)
      await app.end()
    }
  })

  it('is sign-in after signing out, for someone who was new when the app started', async () => {
    const app = await startApp('wondermoney://', { remembers: true })
    await app.sessionRead(null)
    expect(await screen.findByText('welcome screen')).toBeOnTheScreen()
    await app.sessionRead(person)
    await settle()
    screensOpened = []

    await fireEvent.press(screen.getByLabelText('sign out'))
    await settle()

    expect(screen.getByText('sign-in screen')).toBeOnTheScreen()
    expect(screensOpened).toEqual(['sign-in screen'])
  })

  it('gives way to the intro when another person creates an account on the same phone', async () => {
    const app = await startApp('wondermoney://', { signedInBefore: true })
    await app.sessionRead(null)
    expect(await screen.findByText('sign-in screen')).toBeOnTheScreen()

    await act(async () => { router.push('/welcome' as Href) })
    await settle()

    expect(screen.getByText('welcome screen')).toBeOnTheScreen()
    expect(app.path()).toBe('/welcome')
  })

  it('is the intro after signing out of the demo, which is not remembered', async () => {
    const app = await startApp('wondermoney://')
    await app.sessionRead(person)
    await settle()
    screensOpened = []

    await fireEvent.press(screen.getByLabelText('sign out'))
    await settle()

    expect(screen.getByText('welcome screen')).toBeOnTheScreen()
    expect(screensOpened).toEqual(['welcome screen'])
  })

  it.each([
    ['someone new', {}],
    ['someone who signed in here before', { signedInBefore: true }],
    ['someone on their own server', { ownServer: true }],
  ])('carries on to sign-up from the demo: %s', async (_case, options) => {
    takeSignUpAfterSignOut()
    const app = await startApp('wondermoney://', { ...options, realStart: true })
    await app.sessionRead(person)
    await settle()

    await fireEvent.press(screen.getByLabelText('create your account'))
    await settle()

    expect(app.path()).toBe('/sign-up?from_demo=1')
    expect(screen.getByText('sign-up screen')).toBeOnTheScreen()
    expect(takeSignUpAfterSignOut()).toBe(false)
  })

  it.each([
    ['someone new', {}, '/welcome'],
    ['someone who signed in here before', { signedInBefore: true }, '/sign-in'],
  ])('keeps what is typed in sign-up when a page link is tapped: %s', async (_case, options, start) => {
    const app = await startApp('wondermoney://', options)
    await app.sessionRead(null)
    await settle()
    await act(async () => { router.push('/sign-up' as Href) })
    await fireEvent.changeText(screen.getByLabelText('email'), 'someone')

    await app.tap('wondermoney://goals')
    await settle()

    expect(app.path()).toBe('/sign-up')
    expect(screen.getByLabelText('email').props.value).toBe('someone')
    await act(async () => { router.back() })
    expect(app.path()).toBe(start)
  })

  it('still opens a pairing code tapped on a signed-out screen, and a page once signed in', async () => {
    const app = await startApp('wondermoney://')
    await app.sessionRead(null)
    await settle()
    await app.tap('wondermoney://pair?server=https%3A%2F%2Fapi.example.test&code=abcdefghijklmnop')
    await settle()
    expect(app.path()).toContain('pairCode=abcdefghijklmnop')

    await app.sessionRead(person)
    await settle()
    await app.tap('wondermoney://goals')
    expect(await screen.findByText('goals screen')).toBeOnTheScreen()
  })

  it('is sign-in when the session expires on a page', async () => {
    const app = await startApp('wondermoney://goals', { signedInBefore: true })
    await app.sessionRead(person)
    expect(await screen.findByText('goals screen')).toBeOnTheScreen()

    await app.sessionRead(null)
    await settle()

    expect(screen.getByText('sign-in screen')).toBeOnTheScreen()
    expect(screensOpened).toEqual(['goals screen', 'sign-in screen'])
  })

  it('is sign-in after leaving the two-factor step', async () => {
    const app = await startApp('wondermoney://', { signedInBefore: true })
    await app.sessionRead(null)
    await fireEvent.press(await screen.findByLabelText('ask for a code'))
    expect(await screen.findByText('access screen')).toBeOnTheScreen()
    screensOpened = []

    await fireEvent.press(screen.getByLabelText('sign out'))
    await settle()

    expect(screen.getByText('sign-in screen')).toBeOnTheScreen()
    expect(screensOpened).toEqual(['sign-in screen'])
  })

  it('does not leave the hosted intro behind sign-in after a switch to their own server', async () => {
    const app = await startApp('wondermoney://')
    await app.sessionRead(null)
    expect(await screen.findByText('welcome screen')).toBeOnTheScreen()
    await act(async () => { router.push('/sign-in' as Href) })
    await act(async () => { router.push('/connect-server' as Href) })
    screensOpened = []

    await app.switchServer({ ownServer: true })
    await app.sessionRead(null)
    await settle()
    while (router.canGoBack()) await act(async () => { router.back() })
    await settle()

    expect(screen.getByText('sign-in screen')).toBeOnTheScreen()
    expect(screensOpened).not.toContain('welcome screen')
  })
})

const INVITE = 'wondermoney://join?token=invite-token-0123456789abcdef'
const RESET = 'wondermoney://reset-password?token=abc'

describe('a link tapped while the app is still loading', () => {
  beforeEach(() => {
    jest.mocked(provisionAppUser).mockReset().mockResolvedValue('provisioned')
    jest.mocked(getAppLockPreference).mockReset().mockResolvedValue(false)
  })

  it.each([
    ['an invite, signed out', INVITE, null, 'sign-up screen'],
    ['a password reset, signed out', RESET, null, 'reset-password screen'],
    ['an invite, signed in', INVITE, person, 'join screen'],
  ])('is followed once the app is ready: %s', async (_case, link, session, expected) => {
    const app = await startApp('wondermoney://')
    await app.tap(link)
    await app.sessionRead(session)
    expect(await screen.findByText(expected)).toBeOnTheScreen()
  })

  it('is followed when it arrives during the account check', async () => {
    let provisioned!: (outcome: 'provisioned') => void
    jest.mocked(provisionAppUser).mockReturnValue(new Promise((resolve) => { provisioned = resolve }))
    const app = await startApp('wondermoney://')
    await app.sessionRead(person)
    await app.tap(INVITE)
    await act(async () => { provisioned('provisioned') })
    expect(await screen.findByText('join screen')).toBeOnTheScreen()
  })
})

describe('a link tapped while the app lock covers an open page', () => {
  beforeEach(() => {
    jest.mocked(provisionAppUser).mockReset().mockResolvedValue('provisioned')
    jest.mocked(getAppLockPreference).mockReset().mockResolvedValue(true)
  })

  /** Home, unlocked once and locked again. */
  async function lockedHome() {
    const app = await startApp('wondermoney://')
    await app.sessionRead(person)
    await unlock()
    expect(await screen.findByText('home screen')).toBeOnTheScreen()
    await app.leaveAndReturn()
    expect(screen.queryByText('home screen')).toBeNull()
    return app
  }
  const unlock = async () => fireEvent.press(await screen.findByRole('button', { name: 'Unlock' }))

  it('keeps the page mounted, and the link waits for the unlock', async () => {
    const app = await lockedHome()
    await app.tap('wondermoney://goals')
    await settle()
    expect(screen.getByText('home screen', { includeHiddenElements: true })).toBeTruthy()
    expect(screensOpened).toEqual(['home screen'])
    expect(app.path()).toBe('/')

    await unlock()
    expect(await screen.findByText('goals screen')).toBeOnTheScreen()
    expect(screensOpened).toEqual(['home screen', 'goals screen'])
  })

  it('follows the last of two links', async () => {
    const app = await lockedHome()
    await app.tap('wondermoney://goals')
    await app.tap('wondermoney://onboarding/create-account')
    await unlock()
    expect(await screen.findByText('create-account screen')).toBeOnTheScreen()
    expect(screensOpened).not.toContain('goals screen')
  })

  it('opens an invite after the unlock', async () => {
    const app = await lockedHome()
    await app.tap('wondermoney://join?token=invite-1')
    await settle()
    expect(screensOpened).toEqual(['home screen'])
    await unlock()
    expect(await screen.findByText('join screen')).toBeOnTheScreen()
  })

  it('removes the page and the lock screen when the server asks for the second factor', async () => {
    await lockedHome()
    await act(async () => { askForACode() })
    await settle()
    expect(await screen.findByText('access screen')).toBeOnTheScreen()
    expect(screen.queryByText('home screen', { includeHiddenElements: true })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Unlock' })).toBeNull()
  })

  it('removes the page, the lock screen and the waiting link when the session ends', async () => {
    const app = await lockedHome()
    await app.tap('wondermoney://goals')
    await app.sessionRead(null)
    await settle()
    expect(screen.queryByText('home screen', { includeHiddenElements: true })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Unlock' })).toBeNull()

    // Signed in again, with the lock on: nothing is open before the unlock, and no old link after it.
    screensOpened = []
    await app.sessionRead(person)
    await settle()
    expect(screensOpened).toEqual([])
    await unlock()
    expect(await screen.findByText('home screen')).toBeOnTheScreen()
    expect(screensOpened).toEqual(['home screen'])
  })
})

describe('a page link tapped while the app is still loading', () => {
  beforeEach(() => {
    jest.mocked(provisionAppUser).mockReset().mockResolvedValue('provisioned')
    jest.mocked(getAppLockPreference).mockReset().mockResolvedValue(false)
  })

  it('opens its page once the app is ready', async () => {
    const app = await startApp('wondermoney://')
    await app.tap('wondermoney://goals')
    await app.sessionRead(person)
    expect(await screen.findByText('goals screen')).toBeOnTheScreen()
  })

  it('waits behind the app lock', async () => {
    jest.mocked(getAppLockPreference).mockResolvedValue(true)
    const app = await startApp('wondermoney://')
    await app.tap('wondermoney://goals')
    await app.sessionRead(person)
    const unlock = await screen.findByRole('button', { name: 'Unlock' })
    expect(screen.queryByText('goals screen')).not.toBeOnTheScreen()
    await fireEvent.press(unlock)
    expect(await screen.findByText('goals screen')).toBeOnTheScreen()
  })

  it('opens the signed-out screens for someone signed out', async () => {
    const app = await startApp('wondermoney://')
    await app.tap('wondermoney://goals')
    await app.sessionRead(null)
    await settle()
    expect(await screen.findByText('welcome screen')).toBeOnTheScreen()
    expect(app.path()).toBe('/welcome')
  })

  it('keeps a pairing code for sign-in', async () => {
    const app = await startApp('wondermoney://')
    await app.tap('wondermoney://pair?server=https%3A%2F%2Fapi.example.test&code=abcdefghijklmnop')
    await app.sessionRead(null)
    expect(await screen.findByText('sign-in screen')).toBeOnTheScreen()
    expect(app.path()).toContain('pairCode=abcdefghijklmnop')
  })

  it('does not open again on the next server', async () => {
    const app = await startApp('wondermoney://')
    await app.tap('wondermoney://goals')
    await app.switchServer()
    await app.sessionRead(person)
    await settle()
    expect(screen.getByText('home screen')).toBeOnTheScreen()
  })
})

describe('an invite tapped at an awkward moment', () => {
  beforeEach(() => {
    jest.mocked(provisionAppUser).mockReset().mockResolvedValue('provisioned')
    jest.mocked(getAppLockPreference).mockReset().mockResolvedValue(false)
    invitesRead = []
  })

  it('is kept on the two-factor screen until the code is accepted', async () => {
    const app = await startApp('wondermoney://', { signedInBefore: true })
    await app.sessionRead(null)
    expect(await screen.findByText('sign-in screen')).toBeOnTheScreen()
    await fireEvent.press(screen.getByLabelText('ask for a code'))
    expect(await screen.findByText('access screen')).toBeOnTheScreen()

    await app.tap(INVITE)
    await settle()
    expect(screen.getByText('access screen')).toBeOnTheScreen()

    await fireEvent.press(screen.getByLabelText('accept the code'))
    await settle()

    expect(await screen.findByText('join screen')).toBeOnTheScreen()
    expect(invitesRead).toEqual(['invite-token-0123456789abcdef'])
  })

  it.each([
    ['signed in', person, 'join screen'],
    ['signed out', null, 'sign-up screen'],
  ])('opens again when the same invite is tapped a second time: %s', async (_case, session, expected) => {
    const app = await startApp('wondermoney://')
    await app.sessionRead(session)
    await app.tap(INVITE)
    expect(await screen.findByText(expected)).toBeOnTheScreen()
    expect(invitesRead).toHaveLength(1)

    await app.tap(INVITE)
    await settle()

    expect(invitesRead).toEqual(['invite-token-0123456789abcdef', 'invite-token-0123456789abcdef'])
    expect(screen.getByText(expected)).toBeOnTheScreen()
  })

  it('is not handed to another server chosen when the first one could not be reached', async () => {
    jest.mocked(provisionAppUser).mockResolvedValue('unavailable')
    const app = await startApp(INVITE)
    await app.sessionRead(person)
    await app.switchServer()
    await app.sessionRead(null)
    await settle()
    expect(invitesRead).toEqual([])
  })
})

describe('a link already followed', () => {
  beforeEach(() => {
    jest.mocked(provisionAppUser).mockReset().mockResolvedValue('provisioned')
    jest.mocked(getAppLockPreference).mockReset().mockResolvedValue(false)
    invitesRead = []
    takePendingRecoveryTokens()
  })

  it.each([
    ['an invite', INVITE, 'sign-up screen', () => invitesRead.pop() ?? null],
    ['a password reset', RESET, 'reset-password screen', takePendingRecoveryTokens],
  ])('is not handed to the next server: %s', async (_case, link, expected, takeToken) => {
    const app = await startApp(link)
    await app.sessionRead(null)
    expect(await screen.findByText(expected)).toBeOnTheScreen()
    expect(takeToken()).not.toBeNull()

    await app.switchServer()
    await app.sessionRead(null)
    await settle()

    expect(takeToken()).toBeNull()
  })

  it('opens again when it is tapped again on the next server', async () => {
    const app = await startApp(INVITE)
    await app.sessionRead(null)
    expect(await screen.findByText('sign-up screen')).toBeOnTheScreen()
    await app.switchServer()
    await app.sessionRead(null)
    await settle()

    await app.tap(INVITE)

    expect(invitesRead).toHaveLength(2)
    expect(await screen.findByText('sign-up screen')).toBeOnTheScreen()
  })
})

describe('a link Android replays when the app is reopened from Recents', () => {
  const alert = jest.spyOn(Alert, 'alert')
  beforeEach(() => {
    jest.replaceProperty(Platform, 'OS', 'android')
    alert.mockReset()
    jest.mocked(provisionAppUser).mockReset().mockResolvedValue('provisioned')
    jest.mocked(getAppLockPreference).mockReset().mockResolvedValue(false)
    invitesRead = []
    takePendingRecoveryTokens()
  })

  const links = [
    ['an invite', INVITE, 'sign-up screen', () => invitesRead.pop() ?? null],
    ['a password reset', RESET, 'reset-password screen', takePendingRecoveryTokens],
  ] as const

  it.each(links)('never reaches a server other than the one it was followed on: %s', async (_case, link, expected, takeToken) => {
    const first = await startApp(link)
    await first.sessionRead(null)
    expect(await screen.findByText(expected)).toBeOnTheScreen()
    await first.switchServer()
    await first.sessionRead(null)
    await first.end()

    const reopened = await startApp(link, { server: NEXT_SERVER })
    await reopened.sessionRead(null)
    await settle()

    expect(takeToken()).toBeNull()
    expect(screen.queryByText(expected)).not.toBeOnTheScreen()
  })

  it.each(links)('opens once it is tapped again: %s', async (_case, link, expected, takeToken) => {
    const first = await startApp(link)
    await first.sessionRead(null)
    await first.switchServer()
    await first.end()
    const reopened = await startApp(link, { server: NEXT_SERVER })
    await reopened.sessionRead(null)
    await settle()

    await reopened.tap(link)

    expect(await screen.findByText(expected)).toBeOnTheScreen()
    expect(takeToken()).not.toBeNull()
    await reopened.end()
    // The tap is what counts from here on.
    const again = await startApp(link, { server: NEXT_SERVER })
    await again.sessionRead(null)
    expect(await screen.findByText(expected)).toBeOnTheScreen()
  })

  it.each(links)('still opens on the server it was followed on: %s', async (_case, link, expected) => {
    const first = await startApp(link)
    await first.sessionRead(null)
    await first.end()
    const reopened = await startApp(link)
    await reopened.sessionRead(null)
    expect(await screen.findByText(expected)).toBeOnTheScreen()
  })

  it.each(links)('never reaches the next server when the first could not be reached at all: %s', async (_case, link, expected, takeToken) => {
    const first = await startApp(link)
    await first.sessionFailed()
    await first.switchServer()
    await first.end()
    const reopened = await startApp(link, { server: NEXT_SERVER })
    await reopened.sessionRead(null)
    await settle()
    expect(takeToken()).toBeNull()
    expect(screen.queryByText(expected)).not.toBeOnTheScreen()
  })

  it.each(links)('says once that it was opened on another server and can be tapped again: %s', async (_case, link) => {
    const first = await startApp(link)
    await first.sessionRead(null)
    await first.switchServer()
    await first.end()
    expect(alert).not.toHaveBeenCalled()

    for (let start = 0; start < 2; start += 1) {
      const reopened = await startApp(link, { server: NEXT_SERVER })
      await reopened.sessionRead(null)
      await settle()
      await reopened.end()
    }

    expect(alert).toHaveBeenCalledTimes(1)
    expect(alert).toHaveBeenCalledWith('Link opened on another server', 'To open it on next.example.test, tap the link again while the app is open.')
  })

  it.each(links)('is a tap on an iPhone, which starts the app with a link only when one is tapped: %s', async (_case, link, expected) => {
    jest.replaceProperty(Platform, 'OS', 'ios')
    const first = await startApp(link)
    await first.sessionRead(null)
    await first.switchServer()
    await first.end()
    const started = await startApp(link, { server: NEXT_SERVER })
    await started.sessionRead(null)
    expect(await screen.findByText(expected)).toBeOnTheScreen()
    expect(alert).not.toHaveBeenCalled()
  })

  it('never reaches the next server either when another link was tapped last', async () => {
    const first = await startApp(INVITE)
    await first.sessionFailed()
    await first.tap('wondermoney://goals')
    await first.switchServer()
    await first.end()
    const reopened = await startApp(INVITE, { server: NEXT_SERVER })
    await reopened.sessionRead(null)
    await settle()
    expect(invitesRead).toEqual([])
  })

  it('opens when it is tapped again while the app is still loading', async () => {
    const first = await startApp(INVITE)
    await first.sessionRead(null)
    await first.switchServer()
    await first.end()
    const reopened = await startApp(INVITE, { server: NEXT_SERVER })
    await reopened.tap(INVITE)
    await reopened.sessionRead(null)
    expect(await screen.findByText('sign-up screen')).toBeOnTheScreen()
  })
})

describe('the end of a single sign-on', () => {
  const COMPLETE = 'wondermoney:///auth/complete?cookie=session-secret'

  beforeEach(() => {
    jest.mocked(provisionAppUser).mockReset().mockResolvedValue('provisioned')
    jest.mocked(getAppLockPreference).mockReset().mockResolvedValue(false)
  })

  it('goes to the auth session alone and leaves Home after signing in', async () => {
    const app = await startApp('wondermoney://', { signedInBefore: true })
    await app.sessionRead(null)
    expect(await screen.findByText('sign-in screen')).toBeOnTheScreen()
    await app.tap(COMPLETE)
    expect(app.path()).toBe('/sign-in')
    await app.sessionRead(person)
    await settle()
    expect(screen.queryByText('Page not found')).not.toBeOnTheScreen()
    expect(screen.getByText('home screen')).toBeOnTheScreen()
  })

  it.each([[null, 'sign-in screen'], [person, 'home screen']])('is no page when it starts the app', async (session, expected) => {
    const app = await startApp(COMPLETE, { signedInBefore: true })
    await app.sessionRead(session)
    expect(await screen.findByText(expected)).toBeOnTheScreen()
    expect(app.path()).not.toContain('cookie')
  })
})
