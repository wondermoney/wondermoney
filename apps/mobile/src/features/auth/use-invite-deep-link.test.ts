import { act, renderHook, waitFor } from '@testing-library/react-native'

import { takePendingInviteToken } from '@/lib/auth/invite-token-store'
import { takeJoinInviteToken } from '@/lib/auth/join-invite-token-store'

import { useInviteDeepLink } from './use-invite-deep-link'

const mockLinkingURL = jest.fn()
const mockReplace = jest.fn()
const mockRouteState = jest.fn()
const mockSegments = jest.fn()

jest.mock('expo-linking', () => ({
  clearInitialURL: jest.fn(),
  addEventListener: () => ({ remove: () => undefined }),
  getLinkingURL: () => mockLinkingURL(),
}))
jest.mock('expo-router', () => ({
  useSegments: () => mockSegments(),
  useRouter: () => ({ replace: mockReplace }),
}))
jest.mock('@/components/providers/server-switch-provider', () => ({ useServerSwitch: () => ({ apiBaseUrl: 'https://api.example.test' }) }))
jest.mock('@/lib/auth/link-server', () => ({ ...jest.requireActual('@/lib/auth/link-server'), bindTokenToServer: jest.fn(async () => 'usable') }))
jest.mock('@/components/providers/product-runtime-provider', () => ({
  useProductRuntime: () => ({ routeState: mockRouteState() }),
}))

describe('useInviteDeepLink', () => {
  beforeEach(() => {
    mockLinkingURL.mockReset()
    mockReplace.mockClear()
    mockSegments.mockReset().mockReturnValue(['welcome'])
    mockRouteState.mockReset().mockReturnValue({ status: 'signed-out' })
    takePendingInviteToken()
    takeJoinInviteToken()
  })

  it('does nothing when there is no url', async () => {
    mockLinkingURL.mockReturnValue(null)
    await renderHook(() => useInviteDeepLink())
    await act(async () => {})
    expect(mockReplace).not.toHaveBeenCalled()
  })

  it('does nothing for an unrelated url', async () => {
    mockLinkingURL.mockReturnValue('wondermoney://sign-in')
    await renderHook(() => useInviteDeepLink())
    await act(async () => {})
    expect(mockReplace).not.toHaveBeenCalled()
  })

  it('stashes the token and navigates to sign-up on a join link while signed out', async () => {
    mockLinkingURL.mockReturnValue('wondermoney://join?token=abc123')
    await renderHook(() => useInviteDeepLink())
    await waitFor(() => expect(mockReplace).toHaveBeenCalledWith('/sign-up'))
    expect(takePendingInviteToken()).toBe('abc123')
    expect(takeJoinInviteToken()).toBeNull()
  })

  it('opens the join confirmation, not sign-up, while signed in', async () => {
    mockRouteState.mockReturnValue({ status: 'authenticated' })
    mockSegments.mockReturnValue(['(app)', '(tabs)'])
    mockLinkingURL.mockReturnValue('wondermoney://join?token=abc123')
    await renderHook(() => useInviteDeepLink())
    await waitFor(() => expect(mockReplace).toHaveBeenCalledWith('/settings/household/join'))
    expect(mockReplace).not.toHaveBeenCalledWith('/sign-up')
    expect(takeJoinInviteToken()).toBe('abc123')
    // Never handed to provisioning, which would send it on the next sign-in.
    expect(takePendingInviteToken()).toBeNull()
  })

  it('waits while the session resolves, then routes by its outcome', async () => {
    mockRouteState.mockReturnValue({ status: 'activating' })
    mockLinkingURL.mockReturnValue('wondermoney://join?token=abc123')
    const { rerender } = await renderHook(() => useInviteDeepLink())
    await act(async () => {})
    expect(mockReplace).not.toHaveBeenCalled()
    mockRouteState.mockReturnValue({ status: 'authenticated' })
    mockSegments.mockReturnValue(['(app)', '(tabs)'])
    await rerender(undefined)
    await waitFor(() => expect(mockReplace).toHaveBeenCalledWith('/settings/household/join'))
  })

  it('does not re-navigate on re-render with the same url', async () => {
    mockLinkingURL.mockReturnValue('wondermoney://join?token=abc123')
    const { rerender } = await renderHook(() => useInviteDeepLink())
    await waitFor(() => expect(mockReplace).toHaveBeenCalledTimes(1))
    mockRouteState.mockReturnValue({ status: 'authenticated' })
    await rerender(undefined)
    await act(async () => {})
    expect(mockReplace).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['signed-out', ['(app)', '(tabs)'], ['welcome'], '/sign-up'],
    ['authenticated', ['sign-in'], ['(app)', '(tabs)'], '/settings/household/join'],
  ])('waits for the guards to leave a screen that is not for someone %s', async (status, before, after, href) => {
    mockRouteState.mockReturnValue({ status })
    mockSegments.mockReturnValue(before)
    mockLinkingURL.mockReturnValue('wondermoney://join?token=abc123')
    const { rerender } = await renderHook(() => useInviteDeepLink())
    await act(async () => {})
    expect(mockReplace).not.toHaveBeenCalled()
    mockSegments.mockReturnValue(after)
    await rerender(undefined)
    await waitFor(() => expect(mockReplace).toHaveBeenCalledWith(href))
  })
})
