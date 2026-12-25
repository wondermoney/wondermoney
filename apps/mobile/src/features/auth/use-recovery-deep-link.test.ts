import { act, renderHook, waitFor } from '@testing-library/react-native'

import { takePendingRecoveryTokens } from './recovery-token-store'
import { useRecoveryDeepLink } from './use-recovery-deep-link'

const mockLinkingURL = jest.fn()
const mockReplace = jest.fn()

jest.mock('expo-linking', () => ({
  clearInitialURL: jest.fn(),
  addEventListener: () => ({ remove: () => undefined }),
  getLinkingURL: () => mockLinkingURL(),
}))
jest.mock('expo-router', () => ({
  useRouter: () => ({ replace: mockReplace }),
  useSegments: () => ['welcome'],
}))
jest.mock('@/components/providers/server-switch-provider', () => ({ useServerSwitch: () => ({ apiBaseUrl: 'https://api.example.test' }) }))
jest.mock('@/lib/auth/link-server', () => ({ ...jest.requireActual('@/lib/auth/link-server'), bindTokenToServer: jest.fn(async () => 'usable') }))
jest.mock('@/components/providers/product-runtime-provider', () => ({
  useProductRuntime: () => ({ routeState: { status: 'signed-out' } }),
}))

describe('useRecoveryDeepLink', () => {
  beforeEach(() => {
    mockLinkingURL.mockReset()
    mockReplace.mockClear()
    takePendingRecoveryTokens()
  })

  it('does nothing when there is no url', async () => {
    mockLinkingURL.mockReturnValue(null)
    await renderHook(() => useRecoveryDeepLink())
    await act(async () => {})
    expect(mockReplace).not.toHaveBeenCalled()
  })

  it('does nothing for an unrelated url', async () => {
    mockLinkingURL.mockReturnValue('wondermoney://sign-in')
    await renderHook(() => useRecoveryDeepLink())
    await act(async () => {})
    expect(mockReplace).not.toHaveBeenCalled()
  })

  it('stashes the token and navigates to reset-password on a recovery link', async () => {
    mockLinkingURL.mockReturnValue('wondermoney://reset-password?token=abc')
    await renderHook(() => useRecoveryDeepLink())
    await waitFor(() => expect(mockReplace).toHaveBeenCalledWith('/reset-password'))
    expect(takePendingRecoveryTokens()).toEqual({ token: 'abc' })
  })

  it('navigates to forgot-password with an expired notice on an expired link', async () => {
    mockLinkingURL.mockReturnValue('wondermoney://reset-password?error=INVALID_TOKEN')
    await renderHook(() => useRecoveryDeepLink())
    await waitFor(() => expect(mockReplace).toHaveBeenCalledWith({ pathname: '/forgot-password', params: { notice: 'expired' } }))
  })

  it('does not re-navigate on re-render with the same url', async () => {
    mockLinkingURL.mockReturnValue('wondermoney://reset-password?token=abc')
    const { rerender } = await renderHook(() => useRecoveryDeepLink())
    await waitFor(() => expect(mockReplace).toHaveBeenCalledTimes(1))
    await rerender(undefined)
    await act(async () => {})
    expect(mockReplace).toHaveBeenCalledTimes(1)
  })
})
