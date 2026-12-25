import { type Href, Redirect, Stack } from 'expo-router'
import { act, fireEvent, renderRouter, screen } from 'expo-router/testing-library'
// After the testing library, which installs its own stand-in for this module.
import * as Linking from 'expo-linking'
import type { ReactNode } from 'react'
import { Text } from 'react-native'

import { redirectSystemPath } from '@/app/+native-intent'
import { AppLockProvider } from '@/components/providers/app-lock-provider'
import { AppProviders, type SessionLifecycle } from '@/components/providers/app-providers'
import { AuthenticatedRouteBoundary } from '@/components/providers/authenticated-route-boundary'
import { ProductRuntimeProvider, useProductRuntime } from '@/components/providers/product-runtime-provider'
import { AppLockGate } from '@/features/security/app-lock-gate'
import type { AuthSession } from '@/lib/auth/app-auth'
import { provisionAppUser } from '@/lib/auth/provision-app-user'
import type { SessionLifecycleState } from '@/lib/auth/session-lifecycle'
import { getAppLockPreference } from '@/lib/security/app-lock-preference'

import { RootRouter } from './root-router'

jest.mock('@/lib/auth/provision-app-user', () => ({ provisionAppUser: jest.fn() }))
jest.mock('@/features/preferences/use-telemetry-preferences', () => ({ useTelemetryPreferences: () => undefined }))
jest.mock('@/features/onboarding/use-onboarding-goals', () => ({ useOnboardingGoalsUpload: () => undefined }))
jest.mock('@/lib/security/app-lock-preference', () => ({ getAppLockPreference: jest.fn(), setAppLockPreference: jest.fn() }))
jest.mock('@/lib/security/local-authentication-adapter', () => ({ authenticateWithDeviceAsync: jest.fn(async () => true), checkLocalAuthCapability: jest.fn() }))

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

function SignIn() {
  const { activationError } = useProductRuntime()
  return <Text>{activationError ? 'sign-in with a notice' : 'sign-in screen'}</Text>
}

const appState = { currentState: 'active', addEventListener: () => ({ remove: () => undefined }) }

/** Starts the app from a link the phone hands it, with the real providers and guards; only the screens are stand-ins. */
async function startApp(link: string, options: { signedInBefore?: boolean } = {}) {
  jest.spyOn(Linking, 'useURL').mockReturnValue(link)
  const route = redirectSystemPath({ path: link, initial: true }) ?? '/'
  const lifecycle = createLifecycle()
  const createSessionLifecycle = () => lifecycle.value
  const auth = { signOutLocal: jest.fn(async () => ({ error: null })) }
  const Providers = ({ children }: { children: ReactNode }) => (
    <AppProviders createSessionLifecycle={createSessionLifecycle} locale="en">
      <ProductRuntimeProvider auth={auth as never} transport={{ request: jest.fn() } as never}>
        <AppLockProvider appState={appState}>{children}</AppLockProvider>
      </ProductRuntimeProvider>
    </AppProviders>
  )
  const app = await renderRouter({
    _layout: () => <Providers><RootRouter /></Providers>,
    welcome: () => (options.signedInBefore ? <Redirect href={'/sign-in' as Href} /> : <Text>welcome screen</Text>),
    'sign-in': SignIn,
    'connect-server': () => null,
    'sign-up': () => <Text>sign-up screen</Text>,
    'forgot-password': () => null,
    'reset-password': () => <Text>reset-password screen</Text>,
    access: () => <Text>access screen</Text>,
    'onboarding/_layout': () => <Stack />,
    'onboarding/index': () => <Text>onboarding screen</Text>,
    '(app)/_layout': () => <AuthenticatedRouteBoundary><AppLockGate><Stack /></AppLockGate></AuthenticatedRouteBoundary>,
    '(app)/(tabs)/_layout': () => <Stack />,
    '(app)/(tabs)/index': () => <Text>home screen</Text>,
    '(app)/goals/index': () => <Text>goals screen</Text>,
    '(app)/more/banking/index': () => <Text>banking screen</Text>,
    '(app)/settings/household/join': () => <Text>join screen</Text>,
  }, { initialUrl: route.replace('wondermoney://', '/') })
  return {
    path: () => app.getPathnameWithParams(),
    sessionRead: (session: AuthSession | null) => act(async () => { lifecycle.emit({ status: 'ready', session }) }),
    sessionFailed: () => act(async () => { lifecycle.emit({ status: 'recoverable-error' }) }),
  }
}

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

  it('opens the signed-out screens when the account check fails', async () => {
    jest.mocked(provisionAppUser).mockResolvedValue('unavailable')
    const app = await startApp('wondermoney://goals')
    await app.sessionRead(person)
    expect(await screen.findByText('welcome screen')).toBeOnTheScreen()
    expect(screen.queryByText('goals screen')).not.toBeOnTheScreen()
  })

  it('still opens after the session could not be read at first', async () => {
    const app = await startApp('wondermoney://goals')
    await app.sessionFailed()
    await fireEvent.press(screen.getByRole('button', { name: 'Retry' }))
    await app.sessionRead(person)
    expect(await screen.findByText('goals screen')).toBeOnTheScreen()
  })

  it('opens Home for a plain start', async () => {
    const app = await startApp('wondermoney://')
    await app.sessionRead(person)
    expect(await screen.findByText('home screen')).toBeOnTheScreen()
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
})
