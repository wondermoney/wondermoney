import { fireEvent, render, waitFor } from '@testing-library/react-native'
import { I18nextProvider } from 'react-i18next'

import { ApiError } from '@/lib/api/errors'
import { clearReturnAfterSignIn, takeReturnAfterSignIn } from '@/lib/auth/return-after-sign-in'
import { initMobileI18n } from '@/lib/i18n'

import { PrivacyRoute } from './privacy-route'

const mockReplace = jest.fn()
const mockBack = jest.fn()
const mockCanGoBack = jest.fn()
const mockUsePreventRemove = jest.fn()
const mockSignOut = jest.fn()
const mockSessionStartedAt = jest.fn<Promise<string | null>, []>()
const mockMutateAsync = jest.fn()
let mockPending = false
let mockRole = 'owner'
const SERVER = 'https://api.example.test'

jest.mock('expo-router', () => ({
  useRouter: () => ({ replace: mockReplace, back: mockBack, canGoBack: mockCanGoBack }),
  usePreventRemove: (preventRemove: boolean) => mockUsePreventRemove(preventRemove),
}))
jest.mock('@/components/providers/product-runtime-provider', () => ({
  useProductRuntime: () => ({
    runtime: { epochId: 1, principalId: 'user-1' },
    signOut: mockSignOut,
    sessionStartedAt: mockSessionStartedAt,
  }),
}))
jest.mock('@/components/providers/server-switch-provider', () => ({
  useServerSwitch: () => ({ apiBaseUrl: SERVER }),
}))
jest.mock('@/features/household/use-household', () => ({
  useHousehold: () => ({ data: { viewerAppuserKey: 1, members: [{ appuserKey: 1, role: mockRole }, { appuserKey: 2, role: 'owner' }] } }),
}))
jest.mock('./use-service-analytics', () => ({
  useServiceAnalytics: () => ({ available: true, loaded: true, analyticsEnabled: true, crashReportsEnabled: true }),
}))
jest.mock('./use-ai-hidden', () => ({ useAiHidden: () => ({ hidden: false, setHidden: jest.fn() }) }))
jest.mock('@/features/assistant/use-assistant-consent', () => ({
  useAssistantAvailable: () => false,
  useAssistantConsent: () => ({ enabled: false }),
}))
jest.mock('@/features/security/use-delete-account', () => {
  const actual = jest.requireActual('@/features/security/use-delete-account')
  return {
    ...actual,
    useDeleteAccount: () => ({ mutateAsync: mockMutateAsync, isPending: mockPending }),
  }
})
let mockFactorStatus: {
  isLoading: boolean
  isError: boolean
  data?: { hasVerifiedFactor: boolean; verifiedFactorId: string | null }
} = { isLoading: false, isError: false, data: { hasVerifiedFactor: false, verifiedFactorId: null } }
jest.mock('@/features/security/use-mfa-factor-status', () => ({ useMfaFactorStatus: () => mockFactorStatus }))

let mockFileStorage = true
let mockLatestExport: null | { id: string; status: string; delivery: string; downloadUrl: string | null; expiresAt: string | null; fileName: string } = null
const mockStartExport = jest.fn()
const mockRefetchExport = jest.fn()
const mockOpenURL = jest.fn()
const mockOpenBrowserAsync = jest.fn()
// A ready export's link as the API's S3 client signs it, on the storage's public host.
const EXPORT_LINK = 'https://files.example.test/export.zip?X-Amz-Algorithm=AWS4-HMAC-SHA256&X-Amz-Credential=KEY%2F20261108%2Fauto%2Fs3%2Faws4_request&X-Amz-Date=20261108T100000Z&X-Amz-Expires=900&X-Amz-SignedHeaders=host&X-Amz-Signature=abc123'
jest.mock('@/lib/server/use-instance', () => ({
  useConfirmedFeature: (select: (features: { fileStorage: boolean }) => boolean | undefined) => select({ fileStorage: mockFileStorage }) === true,
}))
jest.mock('@/features/security/use-data-export', () => {
  const actual = jest.requireActual('@/features/security/use-data-export')
  return {
    ...actual,
    useLatestDataExport: () => ({ data: mockLatestExport, refetch: mockRefetchExport }),
    useStartDataExport: () => ({ mutateAsync: mockStartExport, isPending: false }),
  }
})
jest.mock('expo-linking', () => ({
  openURL: (url: string) => mockOpenURL(url),
}))
jest.mock('expo-web-browser', () => ({
  openBrowserAsync: (url: string) => mockOpenBrowserAsync(url),
}))

async function renderRoute() {
  const i18n = await initMobileI18n('en')
  return render(<I18nextProvider i18n={i18n}><PrivacyRoute /></I18nextProvider>)
}

const acknowledgeAndDelete = async (view: Awaited<ReturnType<typeof renderRoute>>) => {
  await fireEvent.press(view.getByRole('checkbox'))
  await fireEvent.press(view.getByRole('button', { name: 'Delete account permanently' }))
}

describe('PrivacyRoute', () => {
  beforeEach(() => {
    mockReplace.mockReset(); mockBack.mockReset(); mockCanGoBack.mockReset(); mockUsePreventRemove.mockReset()
    mockSignOut.mockReset(); mockSessionStartedAt.mockReset(); mockSessionStartedAt.mockResolvedValue(new Date().toISOString())
    clearReturnAfterSignIn()
    mockMutateAsync.mockReset(); mockPending = false; mockRole = 'owner'
    mockFactorStatus = { isLoading: false, isError: false, data: { hasVerifiedFactor: false, verifiedFactorId: null } }
    mockFileStorage = true
    mockLatestExport = null
    mockStartExport.mockReset()
    mockRefetchExport.mockReset().mockImplementation(async () => ({ data: mockLatestExport }))
    mockOpenURL.mockReset()
    mockOpenBrowserAsync.mockReset()
  })

  it("holds analytics, AI features, the export and account deletion, in web's order", async () => {
    const view = await renderRoute()
    expect(view.getByRole('button', { name: 'Settings, Privacy' })).toBeOnTheScreen()
    expect(view.getAllByRole('header').map((header) => header.props.children)).toEqual([
      'Settings', 'Analytics and crash reports', 'AI features', 'Export your data', 'Delete account',
    ])
  })

  describe('data export', () => {
    it('starts an export and explains the daily limit when the server refuses it', async () => {
      mockStartExport.mockRejectedValue(new ApiError('http', 429))
      const view = await renderRoute()
      await fireEvent.press(view.getByRole('button', { name: 'Export all data' }))
      await waitFor(() => expect(view.getByText(/up to 3 times a day/i)).toBeOnTheScreen())
      expect(mockStartExport).toHaveBeenCalledTimes(1)
    })

    it('sends the chosen password with the export request', async () => {
      mockStartExport.mockResolvedValue({ id: 'e1' })
      const view = await renderRoute()
      await fireEvent.press(view.getByRole('switch', { name: 'Protect the file with a password' }))
      await fireEvent.changeText(view.getByLabelText('Password'), 'correct horse battery staple')
      await fireEvent.changeText(view.getByLabelText('Repeat password'), 'correct horse battery staple')
      await fireEvent.press(view.getByRole('button', { name: 'Export all data' }))
      await waitFor(() => expect(mockStartExport).toHaveBeenCalledWith({ password: 'correct horse battery staple' }))
    })

    it.each([
      [409, /another export is still in progress/i],
      [400, /did not accept this password/i],
    ])('explains a %i from the server', async (status, message) => {
      mockStartExport.mockRejectedValue(new ApiError('http', status))
      const view = await renderRoute()
      await fireEvent.press(view.getByRole('switch', { name: 'Protect the file with a password' }))
      await fireEvent.changeText(view.getByLabelText('Password'), 'correct horse battery staple')
      await fireEvent.changeText(view.getByLabelText('Repeat password'), 'correct horse battery staple')
      await fireEvent.press(view.getByRole('button', { name: 'Export all data' }))
      await waitFor(() => expect(view.getByText(message)).toBeOnTheScreen())
    })

    it('opens the short-lived link of a ready export', async () => {
      mockOpenURL.mockResolvedValue(true)
      mockLatestExport = { id: 'e1', status: 'ready', delivery: 'storage', downloadUrl: EXPORT_LINK, expiresAt: '2026-11-09T10:00:00.000Z', fileName: 'wondermoney-export-2026-11-08.zip' }
      const view = await renderRoute()
      await fireEvent.press(view.getByRole('button', { name: 'Download export' }))
      expect(mockOpenURL).toHaveBeenCalledWith(EXPORT_LINK)
    })

    it('renews the download link when the ready export has been sitting on screen', async () => {
      const newLink = EXPORT_LINK.replace('Signature=abc123', 'Signature=def456')
      mockLatestExport = { id: 'e1', status: 'ready', delivery: 'storage', downloadUrl: EXPORT_LINK, expiresAt: '2026-11-09T10:00:00.000Z', fileName: 'wondermoney-export.zip' }
      mockRefetchExport.mockResolvedValue({ data: { ...mockLatestExport, downloadUrl: newLink } })
      mockOpenURL.mockResolvedValue(true)
      const view = await renderRoute()
      await fireEvent.press(view.getByRole('button', { name: 'Download export' }))
      await waitFor(() => expect(mockOpenURL).toHaveBeenCalledWith(newLink))
      expect(mockOpenURL).toHaveBeenCalledTimes(1)
    })

    it('explains why a download cannot open when its export is gone from the refreshed list', async () => {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const { Alert } = require('react-native') as typeof import('react-native')
      const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined)
      mockLatestExport = { id: 'e1', status: 'ready', delivery: 'storage', downloadUrl: EXPORT_LINK, expiresAt: '2026-11-09T10:00:00.000Z', fileName: 'wondermoney-export.zip' }
      mockRefetchExport.mockResolvedValue({ data: null })
      const view = await renderRoute()
      await fireEvent.press(view.getByRole('button', { name: 'Download export' }))
      expect(alert).toHaveBeenCalledWith('Could not open the download')
      expect(mockOpenURL).not.toHaveBeenCalled()
      alert.mockRestore()
    })

    it('opens a refused export link in the in-app browser, and shows its address when that fails too', async () => {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const { Alert } = require('react-native') as typeof import('react-native')
      const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined)
      mockOpenURL.mockRejectedValue(new Error(`Unable to open URL: ${EXPORT_LINK}`))
      mockOpenBrowserAsync.mockRejectedValue(new Error('No browser'))
      mockLatestExport = { id: 'e1', status: 'ready', delivery: 'storage', downloadUrl: EXPORT_LINK, expiresAt: '2026-11-09T10:00:00.000Z', fileName: 'wondermoney-export-2026-11-08.zip' }
      const view = await renderRoute()
      await fireEvent.press(view.getByRole('button', { name: 'Download export' }))
      await waitFor(() => expect(alert).toHaveBeenCalledWith('Could not open the download', expect.stringContaining(EXPORT_LINK)))
      expect(mockOpenBrowserAsync).toHaveBeenCalledWith(EXPORT_LINK)
      alert.mockRestore()
    })

    it('shows a stored export being prepared', async () => {
      mockLatestExport = { id: 'e1', status: 'running', delivery: 'storage', downloadUrl: null, expiresAt: null, fileName: 'wondermoney-export-2026-11-08.zip' }
      const view = await renderRoute()
      expect(view.getByText(/email you when it is ready/i)).toBeOnTheScreen()
    })

    it('does not offer exports on a server without file storage', async () => {
      mockFileStorage = false
      const view = await renderRoute()
      expect(view.queryByRole('button', { name: 'Export all data' })).not.toBeOnTheScreen()
      expect(view.getByText(/from the web app/i)).toBeOnTheScreen()
      expect(view.queryByText(/restoring from an export/i)).not.toBeOnTheScreen()
    })

    it('says where an export is restored to the owner, the only one who can', async () => {
      const view = await renderRoute()
      expect(view.getByText(/restoring from an export is done in the web app/i)).toBeOnTheScreen()
    })

    it.each(['admin', 'member', 'viewer'])('says nothing about restoring to a household %s, who can still export', async (role) => {
      mockRole = role
      const view = await renderRoute()
      expect(view.getByRole('button', { name: 'Export all data' })).toBeOnTheScreen()
      expect(view.queryByText(/restoring from an export/i)).not.toBeOnTheScreen()
    })
  })

  it('retires the local session by signing out only after a confirmed deletion', async () => {
    mockMutateAsync.mockResolvedValue(undefined)
    const view = await renderRoute()
    await acknowledgeAndDelete(view)
    await waitFor(() => expect(mockMutateAsync).toHaveBeenCalledTimes(1))
    expect(mockSignOut).toHaveBeenCalledTimes(1)
    expect(view.queryByRole('alert')).not.toBeOnTheScreen()
  })

  it('keeps the user signed in and shows a specific failure when deletion is not confirmed', async () => {
    mockMutateAsync.mockRejectedValue(new ApiError('network'))
    const view = await renderRoute()
    await acknowledgeAndDelete(view)
    await waitFor(() => expect(view.getByRole('alert')).toBeOnTheScreen())
    expect(mockSignOut).not.toHaveBeenCalled()
    expect(view.getByText(/couldn't confirm whether your account was deleted/i)).toBeOnTheScreen()
  })

  it('sends the authenticator code when two-factor is enabled and reveals the field on totp_required', async () => {
    mockMutateAsync
      .mockRejectedValueOnce(new ApiError('http', 403, { serverCode: 'totp_required' }))
      .mockResolvedValueOnce(undefined)
    const view = await renderRoute()

    await acknowledgeAndDelete(view)
    await waitFor(() => expect(view.getByText(/enter your authenticator code/i)).toBeOnTheScreen())
    expect(mockSignOut).not.toHaveBeenCalled()

    await fireEvent.changeText(view.getByLabelText('Authenticator code'), '654321')
    await fireEvent.press(view.getByRole('button', { name: 'Delete account permanently' }))

    await waitFor(() => expect(mockMutateAsync).toHaveBeenNthCalledWith(2, { totpCode: '654321' }))
    expect(mockSignOut).toHaveBeenCalledTimes(1)
  })

  it('offers to sign in again and return to Privacy when session_not_fresh is returned', async () => {
    mockMutateAsync.mockRejectedValueOnce(new ApiError('http', 403, { serverCode: 'session_not_fresh' }))
    const view = await renderRoute()

    await acknowledgeAndDelete(view)
    const signInAgain = await view.findByRole('button', { name: 'Sign in again' })
    expect(mockSignOut).not.toHaveBeenCalled()

    await fireEvent.press(signInAgain)
    expect(mockSignOut).toHaveBeenCalledTimes(1)
    expect(takeReturnAfterSignIn('user-1', SERVER)).toBe('/settings/privacy')
  })

  it('offers to sign in again up front when the session is older than 23 hours', async () => {
    mockSessionStartedAt.mockResolvedValue(new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString())
    const view = await renderRoute()

    const signInAgain = await view.findByRole('button', { name: 'Sign in again' })
    expect(view.queryByRole('button', { name: 'Delete account permanently' })).not.toBeOnTheScreen()

    await fireEvent.press(signInAgain)
    expect(mockSignOut).toHaveBeenCalledTimes(1)
    expect(takeReturnAfterSignIn('user-1', SERVER)).toBe('/settings/privacy')
  })

  it('uses native back when history exists and falls back to More otherwise', async () => {
    mockCanGoBack.mockReturnValue(true)
    const view = await renderRoute()
    await fireEvent.press(view.getByRole('button', { name: 'Back to More' }))
    expect(mockBack).toHaveBeenCalledTimes(1)
    expect(mockReplace).not.toHaveBeenCalled()

    mockCanGoBack.mockReturnValue(false)
    const view2 = await renderRoute()
    await fireEvent.press(view2.getByRole('button', { name: 'Back to More' }))
    expect(mockReplace).toHaveBeenCalledWith('/more')
  })

  it('prevents leaving only while a deletion is in flight', async () => {
    await renderRoute()
    expect(mockUsePreventRemove).toHaveBeenLastCalledWith(false)
    mockPending = true
    const view = await renderRoute()
    expect(mockUsePreventRemove).toHaveBeenLastCalledWith(true)
    expect(view.getByRole('button', { name: 'Back to More' }).props.accessibilityState.disabled).toBe(true)
  })
})
