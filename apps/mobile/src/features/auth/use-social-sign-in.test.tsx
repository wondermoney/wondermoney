import { act, renderHook, waitFor } from '@testing-library/react-native'

import { setPendingInviteToken, takePendingInviteToken } from '@/lib/auth/invite-token-store'
import { setPendingFromDemoSignup, takePendingFromDemoSignup } from '@/lib/auth/sign-up-after-sign-out'
import type { NativeIdentityProviders } from '@/lib/auth/native-identity'
import { captureAnalyticsEvent } from '@/lib/telemetry/analytics'

import { useSocialSignIn } from './use-social-sign-in'

const mockSignInWithIdToken = jest.fn()
const mockDropOverdueCheck = jest.fn()
const mockBlockAccess = jest.fn()
const mockRememberSignedIn = jest.fn()
jest.mock('@/components/providers/product-runtime-provider', () => ({
  useProductRuntime: () => ({
    blockAccess: mockBlockAccess,
    dropOverdueCheck: mockDropOverdueCheck,
    signInWithIdToken: mockSignInWithIdToken,
  }),
}))
jest.mock('@/lib/auth/first-run-intro', () => ({ rememberSignedIn: () => mockRememberSignedIn() }))
jest.mock('@/lib/telemetry/analytics', () => ({ captureAnalyticsEvent: jest.fn() }))
const captured = jest.mocked(captureAnalyticsEvent)

const providers = () => ({
  apple: {
    isAvailable: jest.fn(async () => true),
    requestIdentity: jest.fn(async () => ({ status: 'obtained', idToken: 'apple-token', nonce: 'apple-nonce' })),
  },
  google: {
    isAvailable: jest.fn(async () => true),
    requestIdentity: jest.fn(async () => ({ status: 'obtained', idToken: 'google-token', nonce: 'google-nonce' })),
  },
}) as unknown as NativeIdentityProviders & {
  apple: { isAvailable: jest.Mock; requestIdentity: jest.Mock }
  google: { isAvailable: jest.Mock; requestIdentity: jest.Mock }
}

const renderSocialSignIn = async (fakes: ReturnType<typeof providers>) => {
  const hook = await renderHook(() => useSocialSignIn(fakes))
  await waitFor(() => expect(hook.result.current.available.length).toBeGreaterThan(0))
  return hook
}

describe('useSocialSignIn', () => {
  beforeEach(() => {
    mockSignInWithIdToken.mockReset()
    mockBlockAccess.mockClear()
    mockRememberSignedIn.mockClear()
    captured.mockClear()
    takePendingInviteToken()
  })

  it('offers Apple ahead of Google wherever both are supported', async () => {
    const hook = await renderSocialSignIn(providers())

    expect(hook.result.current.available).toEqual(['apple', 'google'])
  })

  it('offers Google alone where Sign in with Apple is unsupported', async () => {
    const fakes = providers()
    fakes.apple.isAvailable.mockResolvedValue(false)

    const hook = await renderSocialSignIn(fakes)

    expect(hook.result.current.available).toEqual(['google'])
  })

  it('exchanges the provider token and its raw nonce for a session', async () => {
    mockSignInWithIdToken.mockResolvedValue({ status: 'accepted' })
    const fakes = providers()
    const hook = await renderSocialSignIn(fakes)

    await act(async () => { await hook.result.current.submit('apple') })

    expect(mockSignInWithIdToken).toHaveBeenCalledWith('apple', 'apple-token', 'apple-nonce')
    expect(hook.result.current.failure).toBeNull()
    expect(hook.result.current.pending).toBeNull()
    expect(mockBlockAccess).not.toHaveBeenCalled()
  })

  it.each(['apple', 'google'] as const)('asks for the code when the %s account has two-factor on, and keeps the invite for after it', async (provider) => {
    mockSignInWithIdToken.mockResolvedValue({ status: 'mfa-pending' })
    const hook = await renderSocialSignIn(providers())
    setPendingInviteToken('invite-token')
    setPendingFromDemoSignup(true)

    await act(async () => { await hook.result.current.submit(provider) })

    expect(mockBlockAccess).toHaveBeenCalledTimes(1)
    expect(mockBlockAccess).toHaveBeenCalledWith('mfa-required')
    expect(mockRememberSignedIn).toHaveBeenCalledTimes(1)
    expect(hook.result.current.failure).toBeNull()
    expect(hook.result.current.pending).toBeNull()
    expect(takePendingInviteToken()).toBe('invite-token')
    expect(takePendingFromDemoSignup()).toBe(true)
  })

  it('stays silent when the user backs out of the native sheet', async () => {
    const fakes = providers()
    fakes.google.requestIdentity.mockResolvedValue({ status: 'cancelled' })
    const hook = await renderSocialSignIn(fakes)

    await act(async () => { await hook.result.current.submit('google') })

    expect(mockSignInWithIdToken).not.toHaveBeenCalled()
    expect(hook.result.current.failure).toBeNull()
  })

  it.each<[string, (fakes: ReturnType<typeof providers>) => void]>([
    ['the person backs out', (fakes) => { fakes.google.requestIdentity.mockResolvedValue({ status: 'cancelled' }) }],
    ['the provider gives nothing', (fakes) => { fakes.google.requestIdentity.mockResolvedValue({ status: 'unavailable' }) }],
    ['the provider fails', (fakes) => { fakes.google.requestIdentity.mockRejectedValue(new Error('no')) }],
    ['the server refuses the token', () => { mockSignInWithIdToken.mockResolvedValue({ status: 'unavailable' }) }],
  ])('keeps no invite for a later sign-in when %s', async (_case, refuse) => {
    const fakes = providers()
    refuse(fakes)
    const hook = await renderSocialSignIn(fakes)
    // What the sign-up route does right before (app/sign-up.tsx).
    setPendingInviteToken('invite-token')
    setPendingFromDemoSignup(true)
    await act(async () => { await hook.result.current.submit('google') })
    expect(takePendingInviteToken()).toBeNull()
    expect(takePendingFromDemoSignup()).toBe(false)
  })

  it('gives up on a late account check before the provider asks who is signing in', async () => {
    mockDropOverdueCheck.mockClear()
    const fakes = providers()
    fakes.google.requestIdentity.mockImplementation(async () => {
      expect(mockDropOverdueCheck).toHaveBeenCalledTimes(1)
      return { status: 'cancelled' }
    })
    const hook = await renderSocialSignIn(fakes)
    await act(async () => { await hook.result.current.submit('google') })
    expect(fakes.google.requestIdentity).toHaveBeenCalled()
    expect(mockDropOverdueCheck).toHaveBeenCalledTimes(1)
  })

  it('leaves the invite of an accepted sign-up to the activation that follows', async () => {
    mockSignInWithIdToken.mockResolvedValue({ status: 'accepted' })
    const hook = await renderSocialSignIn(providers())
    setPendingInviteToken('invite-token')
    setPendingFromDemoSignup(true)
    await act(async () => { await hook.result.current.submit('google') })
    expect(takePendingInviteToken()).toBe('invite-token')
    expect(takePendingFromDemoSignup()).toBe(true)
  })

  it('surfaces a safe failure when the provider or the exchange fails', async () => {
    const fakes = providers()
    fakes.google.requestIdentity.mockResolvedValue({ status: 'unavailable' })
    const hook = await renderSocialSignIn(fakes)

    await act(async () => { await hook.result.current.submit('google') })
    expect(hook.result.current.failure).toBe('unavailable')
    expect(mockSignInWithIdToken).not.toHaveBeenCalled()

    fakes.google.requestIdentity.mockResolvedValue({ status: 'obtained', idToken: 'google-token', nonce: 'google-nonce' })
    mockSignInWithIdToken.mockResolvedValue({ status: 'unavailable' })
    await act(async () => { await hook.result.current.submit('google') })
    expect(hook.result.current.failure).toBe('unavailable')

    fakes.google.requestIdentity.mockRejectedValue(new Error('native crash for google-token'))
    await act(async () => { await hook.result.current.submit('google') })
    expect(hook.result.current.failure).toBe('unavailable')
  })

  it.each(['apple', 'google'] as const)('sends no analytics for an accepted %s exchange: the server records the sign-in', async (provider) => {
    mockSignInWithIdToken.mockResolvedValue({ status: 'accepted' })
    const hook = await renderSocialSignIn(providers())

    await act(async () => { await hook.result.current.submit(provider) })

    expect(mockSignInWithIdToken).toHaveBeenCalledTimes(1)
    expect(captured).not.toHaveBeenCalled()
  })

  it('captures nothing when the sheet is cancelled or the exchange is refused', async () => {
    const fakes = providers()
    fakes.google.requestIdentity.mockResolvedValue({ status: 'cancelled' })
    const hook = await renderSocialSignIn(fakes)
    await act(async () => { await hook.result.current.submit('google') })
    expect(captured).not.toHaveBeenCalled()

    fakes.google.requestIdentity.mockResolvedValue({ status: 'obtained', idToken: 'google-token', nonce: 'google-nonce' })
    mockSignInWithIdToken.mockResolvedValue({ status: 'unavailable' })
    await act(async () => { await hook.result.current.submit('google') })
    expect(captured).not.toHaveBeenCalled()
  })

  it('ignores a second press while a sheet is already open', async () => {
    let resolveIdentity!: (value: { status: 'cancelled' }) => void
    const fakes = providers()
    fakes.apple.requestIdentity.mockReturnValue(new Promise((resolve) => { resolveIdentity = resolve }))
    const hook = await renderSocialSignIn(fakes)

    let first!: Promise<void>
    await act(() => { first = hook.result.current.submit('apple') })
    expect(hook.result.current.pending).toBe('apple')
    await act(() => { void hook.result.current.submit('google') })
    expect(fakes.google.requestIdentity).not.toHaveBeenCalled()

    await act(async () => {
      resolveIdentity({ status: 'cancelled' })
      await first
    })
    expect(hook.result.current.pending).toBeNull()
  })
})
