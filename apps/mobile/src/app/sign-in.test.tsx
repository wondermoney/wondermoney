import { fireEvent, render, waitFor } from '@testing-library/react-native'
import { I18nextProvider } from 'react-i18next'

import { clearReturnAfterSignIn, hasReturnAfterSignIn, requestReturnAfterSignIn } from '@/lib/auth/return-after-sign-in'
import { requestSignUpAfterSignOut, takeSignUpAfterSignOut } from '@/lib/auth/sign-up-after-sign-out'
import { initMobileI18n } from '@/lib/i18n'
import { captureAnalyticsEvent } from '@/lib/telemetry/analytics'

import SignInRoute from './sign-in'

const mockSignInWithPassword = jest.fn()
const mockClearActivationError = jest.fn()
const mockParams: { notice?: string; pairCode?: string; pairServer?: string } = {}
const mockPairRequest = jest.fn()
const mockPairConfirm = jest.fn()
const mockSignInWithSso = jest.fn()
const mockBlockAccess = jest.fn()
const mockServer: { demo: boolean; oidc: { name: string } | null; passkey: boolean; passwordSignIn: boolean } = { demo: false, oidc: null, passkey: false, passwordSignIn: true }
const mockSignInWithPasskey = jest.fn()
const mockReplace = jest.fn()
const mockHrefs = new Set<string>()
jest.mock('@/lib/telemetry/analytics', () => ({ captureAnalyticsEvent: jest.fn() }))
const captured = jest.mocked(captureAnalyticsEvent)

jest.mock('expo-router', () => ({
  useLocalSearchParams: () => mockParams,
  useRouter: () => ({ replace: mockReplace, canGoBack: () => false, back: jest.fn() }),
  Link: ({ href, children }: { href: string; children: React.ReactNode }) => {
    mockHrefs.add(href)
    return children
  },
}))

const mockServerSwitch = { usesDefaultServer: true }
jest.mock('@/components/providers/server-switch-provider', () => ({
  useServerSwitch: () => ({ apiBaseUrl: 'https://api.example.test', usesDefaultServer: mockServerSwitch.usesDefaultServer, switchServer: jest.fn() }),
}))

const mockRememberSignedIn = jest.fn()
jest.mock('@/lib/auth/first-run-intro', () => ({ rememberSignedIn: () => mockRememberSignedIn() }))

// The hook as the screen sees it: a code waits for confirmation, and Confirm adopts it.
jest.mock('@/features/auth/use-pairing', () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const React = require('react')
  return {
    usePairing: () => {
      const [pending, setPending] = React.useState(null)
      return {
        cancel: () => setPending(null),
        confirm: () => {
          mockPairConfirm()
          setPending(null)
        },
        minAppVersion: null,
        pending,
        request: (payload: unknown) => {
          mockPairRequest(payload)
          setPending(payload)
        },
        reset: jest.fn(),
        status: 'idle',
      }
    },
  }
})

jest.mock('@/components/providers/product-runtime-provider', () => ({
  useProductRuntime: () => ({
    signInWithPassword: mockSignInWithPassword,
    signInWithSso: mockSignInWithSso,
    signInWithPasskey: mockSignInWithPasskey,
    blockAccess: mockBlockAccess,
    activationError: null,
    clearActivationError: mockClearActivationError,
  }),
}))

jest.mock('@/lib/server/use-instance', () => ({
  useConfirmedFeature: (select: (features: { demo?: boolean }) => boolean | undefined) => select({ demo: mockServer.demo }) === true,
  useOidcProvider: () => mockServer.oidc,
  usePasswordSignIn: () => mockServer.passwordSignIn,
  usePasskeyAvailable: () => mockServer.passkey,
  // The setup screen's choice is covered against real instance responses in sign-in-setup.test.tsx.
  useServerSetup: () => null,
}))

jest.mock('@/features/auth/social-sign-in', () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const React = require('react')
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { Text: NativeText } = require('react-native')
  return { SocialSignIn: () => React.createElement(NativeText, null, 'social-sign-in-block') }
})

async function renderRoute() {
  const i18n = await initMobileI18n('en')
  return render(<I18nextProvider i18n={i18n}><SignInRoute /></I18nextProvider>)
}

async function submitCredentials(view: Awaited<ReturnType<typeof renderRoute>>) {
  await fireEvent.changeText(view.getByLabelText('Email'), 'person@example.com')
  await fireEvent.press(view.getByRole('button', { name: 'Continue' }))
  await fireEvent.changeText(view.getByLabelText('Password'), 'pw12345678')
  await fireEvent.press(view.getByRole('button', { name: 'Sign in' }))
}

describe('SignInRoute', () => {
  beforeEach(() => {
    mockHrefs.clear()
    captured.mockClear()
    mockSignInWithPassword.mockReset()
    mockPairConfirm.mockReset()
    mockPairRequest.mockReset()
    delete mockParams.notice
    delete mockParams.pairCode
    delete mockParams.pairServer
    mockServer.oidc = null
    mockServer.passwordSignIn = true
    mockServer.demo = false
    mockServer.passkey = false
    mockSignInWithPasskey.mockReset()
    mockReplace.mockReset()
    takeSignUpAfterSignOut()
    mockSignInWithSso.mockReset()
    mockBlockAccess.mockReset()
    mockRememberSignedIn.mockReset()
    mockServerSwitch.usesDefaultServer = true
  })

  it.each([
    [true, '/welcome?via=signup'],
    [false, '/sign-up'],
  ] as const)('shows the hosted intro only on the default server (default=%s)', async (usesDefaultServer, href) => {
    mockServerSwitch.usesDefaultServer = usesDefaultServer
    await renderRoute()
    expect(mockHrefs).toContain(href)
  })

  it('sends no analytics for an accepted sign-in: the server records it as login', async () => {
    mockSignInWithPassword.mockResolvedValue({ status: 'accepted' })
    const view = await renderRoute()

    await submitCredentials(view)

    await waitFor(() => expect(mockSignInWithPassword).toHaveBeenCalledTimes(1))
    expect(captured).not.toHaveBeenCalled()
  })

  it('captures nothing when the credentials are refused', async () => {
    mockSignInWithPassword.mockResolvedValue({ status: 'invalid-credentials' })
    const view = await renderRoute()

    await submitCredentials(view)

    await waitFor(() => expect(mockSignInWithPassword).toHaveBeenCalled())
    expect(captured).not.toHaveBeenCalled()
  })

  it('composes the native provider buttons into the screen footer, not the screen itself', async () => {
    const view = await renderRoute()

    // The email step still comes from the provider-agnostic SignInScreen…
    expect(view.getByRole('button', { name: 'Continue' })).toBeOnTheScreen()
    // …and Apple/Google only exist because the route composed them in.
    expect(view.getByText('social-sign-in-block')).toBeOnTheScreen()
    expect(view.getByText('Not a member?')).toBeOnTheScreen()
    expect(view.getByRole('link', { name: 'Create an account' })).toBeOnTheScreen()

    await fireEvent.changeText(view.getByLabelText('Email'), 'person@example.com')
    await fireEvent.press(view.getByRole('button', { name: 'Continue' }))
    expect(view.getByRole('link', { name: 'Forgot your password?' })).toBeOnTheScreen()
  })

  it('leaves the demo, the QR code and the server to other screens (#799)', async () => {
    mockServer.demo = true
    const i18n = await initMobileI18n('en')
    const view = await renderRoute()
    expect(view.queryByRole('button', { name: i18n.t('auth.demo.button') })).toBeNull()
    expect(view.queryByRole('button', { name: 'Scan QR code' })).toBeNull()
    expect(view.getByText('Self-hosting?')).toBeOnTheScreen()
    expect(view.getByRole('link', { name: 'Connect your server' })).toBeOnTheScreen()
  })

  it('keeps the demo on sign-in on someone\'s own server, where there is no intro', async () => {
    mockServer.demo = true
    mockServerSwitch.usesDefaultServer = false
    const i18n = await initMobileI18n('en')
    const view = await renderRoute()
    expect(view.getByRole('button', { name: i18n.t('auth.demo.button') })).toBeOnTheScreen()
  })

  it('remembers a sign-in that stops at the second factor, so cancelling lands on sign-in', async () => {
    mockSignInWithPassword.mockResolvedValue({ status: 'mfa-pending' })
    const view = await renderRoute()
    await submitCredentials(view)
    await waitFor(() => expect(mockBlockAccess).toHaveBeenCalledWith('mfa-required'))
    expect(mockRememberSignedIn).toHaveBeenCalled()
  })

  it('offers a passkey only where the app can use this server\'s passkeys, beside the password form', async () => {
    const without = await renderRoute()
    expect(without.queryByRole('button', { name: 'Sign in with a passkey' })).toBeNull()
    expect(without.getByRole('button', { name: 'Continue' })).toBeOnTheScreen()
    await without.unmount()

    mockServer.passkey = true
    mockSignInWithPasskey.mockResolvedValue({ status: 'accepted' })
    const view = await renderRoute()
    expect(view.getByRole('button', { name: 'Continue' })).toBeOnTheScreen()
    await fireEvent.press(view.getByRole('button', { name: 'Sign in with a passkey' }))
    await waitFor(() => expect(mockSignInWithPasskey).toHaveBeenCalledTimes(1))
    expect(mockSignInWithPassword).not.toHaveBeenCalled()
  })

  it('carries on to sign-up when signing out of the demo was to create an account', async () => {
    requestSignUpAfterSignOut()
    await renderRoute()

    expect(mockReplace).toHaveBeenCalledWith('/sign-up?from_demo=1')
    expect(takeSignUpAfterSignOut()).toBe(false)
  })

  it('says why when signed out to sign in again, and leaves the return for after sign-in', async () => {
    requestReturnAfterSignIn({ href: '/more/banking/connect', principalId: 'user-1', server: 'https://api.example.test' })
    const view = await renderRoute()

    expect(view.getByText('For your security, sign in again. WonderMoney takes you back to where you were.')).toBeTruthy()
    expect(hasReturnAfterSignIn()).toBe(true)
    clearReturnAfterSignIn()
  })

  it('stays on sign-in after an ordinary sign-out', async () => {
    await renderRoute()

    expect(mockReplace).not.toHaveBeenCalled()
  })

  it('holds a pairing code that arrived as a deep link for confirmation, once', async () => {
    mockParams.pairServer = 'https://api.example.test'
    mockParams.pairCode = 'abcdefghijklmnop'

    await renderRoute()

    await waitFor(() => expect(mockPairRequest).toHaveBeenCalledTimes(1))
    expect(mockPairRequest).toHaveBeenCalledWith({ code: 'abcdefghijklmnop', server: 'https://api.example.test' })
  })

  it('shows the server a deep-linked code names, and signs in only on Confirm', async () => {
    mockParams.pairServer = 'https://pair.example.test'
    mockParams.pairCode = 'abcdefghijklmnop'

    const view = await renderRoute()

    // The address the code names, in full, and nothing signed in until it is confirmed.
    expect(view.getByRole('header', { name: 'Confirm this server' })).toBeOnTheScreen()
    expect(view.getByText('https://pair.example.test')).toBeOnTheScreen()
    expect(mockPairConfirm).not.toHaveBeenCalled()

    await fireEvent.press(view.getByRole('button', { name: 'Confirm' }))

    expect(mockPairConfirm).toHaveBeenCalledTimes(1)
    await waitFor(() => expect(view.queryByText('https://pair.example.test')).toBeNull())
  })

  describe('single sign-on', () => {
    it('offers "Sign in with <name>" next to the password form when the server has it', async () => {
      mockServer.oidc = { name: 'Home SSO' }
      const view = await renderRoute()

      expect(view.getByRole('button', { name: 'Sign in with Home SSO' })).toBeOnTheScreen()
      expect(view.getByLabelText('Email')).toBeOnTheScreen()
    })

    it('has no single sign-on button on a server without it', async () => {
      const view = await renderRoute()

      expect(view.queryByRole('button', { name: /Sign in with/ })).toBeNull()
    })

    it('leaves out the password form under OIDC_ONLY', async () => {
      mockServer.oidc = { name: 'Home SSO' }
      mockServer.passwordSignIn = false
      const view = await renderRoute()

      expect(view.queryByLabelText('Email')).toBeNull()
      expect(view.queryByLabelText('Password')).toBeNull()
      expect(view.queryByRole('link', { name: 'Forgot your password?' })).toBeNull()
      expect(view.getByText('This server signs in through Home SSO.')).toBeOnTheScreen()
      expect(view.getByRole('button', { name: 'Sign in with Home SSO' })).toBeOnTheScreen()
    })

    it('hands a two-factor account to the TOTP challenge', async () => {
      mockServer.oidc = { name: 'Home SSO' }
      mockSignInWithSso.mockResolvedValue({ status: 'mfa-pending' })
      const view = await renderRoute()

      await fireEvent.press(view.getByRole('button', { name: 'Sign in with Home SSO' }))

      await waitFor(() => expect(mockBlockAccess).toHaveBeenCalledWith('mfa-required'))
    })

    it('says so when the sign-in did not finish', async () => {
      mockServer.oidc = { name: 'Home SSO' }
      mockSignInWithSso.mockResolvedValue({ status: 'unavailable' })
      const view = await renderRoute()

      await fireEvent.press(view.getByRole('button', { name: 'Sign in with Home SSO' }))

      expect(await view.findByRole('alert')).toHaveTextContent(/Sign-in with Home SSO didn't finish/)
      expect(mockBlockAccess).not.toHaveBeenCalled()
      expect(captured).not.toHaveBeenCalled()
    })
  })
})
