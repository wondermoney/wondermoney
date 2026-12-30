import { act, fireEvent, render, waitFor } from '@testing-library/react-native'
import { I18nextProvider } from 'react-i18next'

import { initMobileI18n } from '@/lib/i18n'
import { setPendingInviteToken, takePendingInviteToken } from '@/lib/auth/invite-token-store'
import { takePendingFromDemoSignup } from '@/lib/auth/sign-up-after-sign-out'
import { captureAnalyticsEvent } from '@/lib/telemetry/analytics'

import SignUpRoute from './sign-up'

jest.mock('@/lib/telemetry/analytics', () => ({ captureAnalyticsEvent: jest.fn() }))
const captured = jest.mocked(captureAnalyticsEvent)
let mockAnalyticsEnabled = true
jest.mock('@/lib/telemetry/telemetry-preference', () => ({
  readTelemetryPreferences: () => ({ analytics: mockAnalyticsEnabled }),
}))

const mockReplace = jest.fn()
const mockBack = jest.fn()
const mockSignUp = jest.fn()
const mockValidateHouseholdInvite = jest.fn()
let capturedSignUpProps: Record<string, unknown> | null = null
let capturedInvalidProps: Record<string, unknown> | null = null
let capturedSocialProps: Record<string, unknown> | null = null
let capturedSsoProps: Record<string, unknown> | null = null

const mockActivation: { error: 'provision-failed' | null } = { error: null }
const mockSearchParams: { from_demo?: string; via?: string } = {}
jest.mock('expo-router', () => ({
  useLocalSearchParams: () => mockSearchParams,
  useRouter: () => ({ replace: mockReplace, canGoBack: () => true, back: mockBack }),
  Link: ({ children }: { children: React.ReactNode }) => children,
}))

jest.mock('@/components/providers/product-runtime-provider', () => ({
  useProductRuntime: () => ({ activationError: mockActivation.error, signUp: mockSignUp, validateHouseholdInvite: mockValidateHouseholdInvite }),
}))

jest.mock('@/features/auth/sign-up-screen', () => ({
  SignUpScreen: (props: Record<string, unknown>) => {
    capturedSignUpProps = props
    return null
  },
}))

jest.mock('@/features/auth/social-sign-in', () => ({
  SocialSignIn: (props: Record<string, unknown>) => {
    capturedSocialProps = props
    return null
  },
}))

const mockServer: { passwordSignIn: boolean; setup: { host: string; name: string } | null } = { passwordSignIn: true, setup: null }
jest.mock('@/lib/server/use-instance', () => ({
  usePasswordSignIn: () => mockServer.passwordSignIn,
  useServerSetup: () => mockServer.setup,
}))

let capturedSetupProps: Record<string, unknown> | null = null
jest.mock('@/features/auth/server-setup', () => ({
  ServerSetup: (props: Record<string, unknown>) => {
    capturedSetupProps = props
    return null
  },
}))

jest.mock('@/features/auth/sso-sign-in', () => ({
  SsoSignIn: (props: Record<string, unknown>) => {
    capturedSsoProps = props
    return null
  },
}))

jest.mock('@/features/auth/invite-invalid-screen', () => ({
  InviteInvalidScreen: (props: Record<string, unknown>) => {
    capturedInvalidProps = props
    return null
  },
}))

async function renderRoute() {
  const i18n = await initMobileI18n('en')
  return render(
    <I18nextProvider i18n={i18n}>
      <SignUpRoute />
    </I18nextProvider>,
  )
}

describe('SignUpRoute', () => {
  beforeEach(() => {
    mockAnalyticsEnabled = true
    delete mockSearchParams.via
    delete mockSearchParams.from_demo
    mockActivation.error = null
    mockReplace.mockClear()
    mockSignUp.mockReset()
    mockValidateHouseholdInvite.mockReset()
    capturedSignUpProps = null
    capturedInvalidProps = null
    capturedSocialProps = null
    capturedSsoProps = null
    capturedSetupProps = null
    mockServer.setup = null
    mockServer.passwordSignIn = true
    captured.mockClear()
  })

  it('attributes the form view and the next provisioning call to a demo signup', async () => {
    mockSearchParams.from_demo = '1'
    mockSignUp.mockResolvedValue({ status: 'accepted' })
    await renderRoute()
    const onSubmit = capturedSignUpProps?.onSubmit as (email: string, password: string) => Promise<string>
    await onSubmit('person@example.com', 'pw12345678')
    expect(takePendingFromDemoSignup()).toBe(true)
    expect(takePendingFromDemoSignup()).toBe(false)
    expect(captured.mock.calls).toEqual([['signup_started', { from_demo: true }]])
  })

  it('omits demo attribution from provisioning when analytics are off', async () => {
    mockSearchParams.from_demo = '1'
    mockAnalyticsEnabled = false
    mockSignUp.mockResolvedValue({ status: 'accepted' })
    await renderRoute()
    const onSubmit = capturedSignUpProps?.onSubmit as (email: string, password: string) => Promise<string>
    await onSubmit('person@example.com', 'pw12345678')
    expect(takePendingFromDemoSignup()).toBe(false)
  })

  it('records only the form view for an accepted sign-up because the server records signup', async () => {
    mockSignUp.mockResolvedValue({ status: 'accepted' })
    await renderRoute()
    const onSubmit = capturedSignUpProps?.onSubmit as (email: string, password: string) => Promise<string>

    await onSubmit('person@example.com', 'pw12345678')

    expect(captured.mock.calls).toEqual([['signup_started']])
  })

  it('captures only the form view when sign-up is refused, and never reports an invite', async () => {
    setPendingInviteToken('tok-1')
    mockValidateHouseholdInvite.mockResolvedValue({
      status: 'valid',
      invite: { email: 'partner@example.com', expiresAt: '2024-01-08T00:00:00.000Z', inviterName: 'Alex' },
    })
    mockSignUp.mockResolvedValue({ status: 'email-taken' })
    await renderRoute()
    await waitFor(() => expect(capturedSignUpProps?.emailLocked).toBe(true))
    const onSubmit = capturedSignUpProps?.onSubmit as (email: string, password: string) => Promise<string>

    await onSubmit('partner@example.com', 'pw12345678')

    expect(captured.mock.calls).toEqual([['signup_started']])
    takePendingInviteToken()
  })

  it('is the setup screen on a server with no accounts yet, not the sign-up form', async () => {
    mockServer.setup = { host: 'money.example.com', name: 'Casa' }
    await renderRoute()

    expect(captured).not.toHaveBeenCalled()
    expect(capturedSetupProps).toEqual({ server: { host: 'money.example.com', name: 'Casa' } })
    expect(capturedSignUpProps).toBeNull()
  })

  it('says when the account check after a sign-up failed, as sign-in does', async () => {
    await renderRoute()
    expect(capturedSignUpProps?.notice).toBeUndefined()
    mockActivation.error = 'provision-failed'
    await renderRoute()
    expect(capturedSignUpProps?.notice).toBe("We couldn't finish setting up your account. Try again")
  })

  it('renders a normal, unlocked sign-up form when there is no pending invite', async () => {
    await renderRoute()
    expect(capturedSignUpProps).not.toBeNull()
    expect(capturedSignUpProps?.emailLocked).toBe(false)
    expect(capturedSignUpProps?.initialEmail).toBeUndefined()
    expect(mockValidateHouseholdInvite).not.toHaveBeenCalled()
  })

  it('validates a pending invite token and locks the email on success', async () => {
    setPendingInviteToken('tok-1')
    mockValidateHouseholdInvite.mockResolvedValue({
      status: 'valid',
      invite: { email: 'partner@example.com', expiresAt: '2024-01-08T00:00:00.000Z', inviterName: 'Alex' },
    })

    await renderRoute()

    await waitFor(() => expect(capturedSignUpProps?.emailLocked).toBe(true))
    expect(mockValidateHouseholdInvite).toHaveBeenCalledWith('tok-1')
    expect(capturedSignUpProps?.initialEmail).toBe('partner@example.com')
    expect(capturedSignUpProps?.greeting).toBe('Alex invited you to their household')
  })

  it('renders a generic greeting when the invite has no inviter name', async () => {
    setPendingInviteToken('tok-1')
    mockValidateHouseholdInvite.mockResolvedValue({
      status: 'valid',
      invite: { email: 'partner@example.com', expiresAt: '2024-01-08T00:00:00.000Z', inviterName: null },
    })

    await renderRoute()

    await waitFor(() => expect(capturedSignUpProps?.greeting).toBe("You've been invited to a household"))
  })

  it('renders the invalid-invite screen when the token is invalid', async () => {
    setPendingInviteToken('tok-1')
    mockValidateHouseholdInvite.mockResolvedValue({ status: 'invalid' })

    await renderRoute()

    await waitFor(() => expect(capturedInvalidProps).not.toBeNull())
    expect(capturedSignUpProps).toBeNull()
  })

  it('says an unanswered invite check can be tried again, and keeps the invite for it', async () => {
    setPendingInviteToken('tok-1')
    mockValidateHouseholdInvite.mockResolvedValueOnce({ status: 'unavailable' })
    mockValidateHouseholdInvite.mockResolvedValue({
      status: 'valid',
      invite: { email: 'partner@example.com', expiresAt: '2024-01-08T00:00:00.000Z', inviterName: 'Alex' },
    })

    const view = await renderRoute()
    expect(await view.findByText(/server can't be reached/)).toBeOnTheScreen()
    expect(capturedInvalidProps).toBeNull()
    expect(capturedSignUpProps).toBeNull()

    await fireEvent.press(view.getByRole('button', { name: 'Retry' }))

    await waitFor(() => expect(capturedSignUpProps?.initialEmail).toBe('partner@example.com'))
    expect(mockValidateHouseholdInvite).toHaveBeenCalledTimes(2)
    expect(mockValidateHouseholdInvite).toHaveBeenLastCalledWith('tok-1')
  })

  it('re-arms the invite token store right before calling signUp so activation can consume it', async () => {
    setPendingInviteToken('tok-1')
    mockValidateHouseholdInvite.mockResolvedValue({
      status: 'valid',
      invite: { email: 'partner@example.com', expiresAt: '2024-01-08T00:00:00.000Z', inviterName: 'Alex' },
    })
    mockSignUp.mockResolvedValue({ status: 'accepted' })

    await renderRoute()
    await waitFor(() => expect(capturedSignUpProps?.emailLocked).toBe(true))

    const onSubmit = capturedSignUpProps?.onSubmit as (email: string, password: string) => Promise<string>
    const outcome = await onSubmit('partner@example.com', 'pw12345678')

    expect(outcome).toBe('accepted')
    expect(mockSignUp).toHaveBeenCalledWith('partner@example.com', 'pw12345678', 'tok-1')
  })

  it('leaves Apple and Google out when opened from the intro, which offered them beside it', async () => {
    takePendingInviteToken()
    mockSearchParams.via = 'intro'
    await renderRoute()
    await waitFor(() => expect(capturedSignUpProps).not.toBeNull())
    expect(capturedSignUpProps?.footer).toBeUndefined()
    const back = capturedSignUpProps?.onBack as () => void
    back()
    expect(mockBack).toHaveBeenCalled()
  })

  it('re-arms the invite token before a native provider sign-up too', async () => {
    setPendingInviteToken('tok-1')
    mockValidateHouseholdInvite.mockResolvedValue({
      status: 'valid',
      invite: { email: 'partner@example.com', expiresAt: '2024-01-08T00:00:00.000Z', inviterName: 'Alex' },
    })

    const i18n = await initMobileI18n('en')
    await renderRoute()
    await waitFor(() => expect(capturedSignUpProps?.emailLocked).toBe(true))
    await render(
      <I18nextProvider i18n={i18n}>{capturedSignUpProps?.footer as React.ReactElement}</I18nextProvider>,
    )

    expect(capturedSocialProps).not.toBeNull()
    await act(async () => (capturedSocialProps?.onBeforeSignIn as () => void)())

    expect(takePendingInviteToken()).toBe('tok-1')
  })

  it('backs out of the invalid state into a normal sign-up form on "continue without invite"', async () => {
    setPendingInviteToken('tok-1')
    mockValidateHouseholdInvite.mockResolvedValue({ status: 'invalid' })

    await renderRoute()
    await waitFor(() => expect(capturedInvalidProps).not.toBeNull())

    const onContinue = capturedInvalidProps?.onContinueWithoutInvite as () => void
    await act(async () => onContinue())

    await waitFor(() => expect(capturedSignUpProps).not.toBeNull())
    expect(capturedSignUpProps?.emailLocked).toBe(false)
  })

  it('drops the password form under OIDC_ONLY and makes single sign-on the way in', async () => {
    mockServer.passwordSignIn = false
    await renderRoute()
    const i18n = await initMobileI18n('en')
    await render(
      <I18nextProvider i18n={i18n}>{capturedSignUpProps?.footer as React.ReactElement}</I18nextProvider>,
    )

    expect(capturedSignUpProps?.passwordSignIn).toBe(false)
    expect(capturedSsoProps?.primary).toBe(true)
  })

  it('re-arms the invite token before a single sign-on sign-up too', async () => {
    setPendingInviteToken('tok-1')
    mockValidateHouseholdInvite.mockResolvedValue({
      status: 'valid',
      invite: { email: 'partner@example.com', expiresAt: '2024-01-08T00:00:00.000Z', inviterName: 'Alex' },
    })

    const i18n = await initMobileI18n('en')
    await renderRoute()
    await waitFor(() => expect(capturedSignUpProps?.emailLocked).toBe(true))
    await render(
      <I18nextProvider i18n={i18n}>{capturedSignUpProps?.footer as React.ReactElement}</I18nextProvider>,
    )
    await act(async () => (capturedSsoProps?.onBeforeSignIn as () => void)())

    expect(takePendingInviteToken()).toBe('tok-1')
  })
})
