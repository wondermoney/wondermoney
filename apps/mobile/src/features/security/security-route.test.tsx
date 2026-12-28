import { fireEvent, render, waitFor } from '@testing-library/react-native'
import { I18nextProvider } from 'react-i18next'

import { ApiError } from '@/lib/api/errors'
import { clearReturnAfterSignIn, takeReturnAfterSignIn } from '@/lib/auth/return-after-sign-in'
import { initMobileI18n } from '@/lib/i18n'

import { SecurityRoute } from './security-route'

const mockReplace = jest.fn()
const mockBack = jest.fn()
const mockCanGoBack = jest.fn()
const mockUsePreventRemove = jest.fn((_preventRemove: boolean, _onPrevented?: (options: { data: { action: object }; repeat: () => void }) => void) => jest.fn())
const mockSignOut = jest.fn()
const mockSessionStartedAt = jest.fn<Promise<string | null>, []>()
const mockMutateAsync = jest.fn()
let mockPending = false
const SERVER = 'https://api.example.test'

const mockFactorStatusRefetch = jest.fn()
let mockFactorStatus: {
  isLoading: boolean
  isError: boolean
  data?: { hasVerifiedFactor: boolean; verifiedFactorId: string | null }
} = { isLoading: false, isError: false, data: { hasVerifiedFactor: false, verifiedFactorId: null } }
const mockBegin = jest.fn()
const mockStartReset = jest.fn()
let mockStart: { isPending: boolean; data?: { status: string; factorId?: string; totp?: { secret: string; uri: string }; backupCodes?: string[] } } = { isPending: false }
const mockConfirmMutateAsync = jest.fn()
const mockConfirmReset = jest.fn()
let mockConfirm: { isPending: boolean; data?: { status: string } } = { isPending: false }
const mockTurnOff = jest.fn()
const mockUnenrollReset = jest.fn()
let mockHasPassword = true
let mockPasswordSignIn = true
let mockUnenroll: { isPending: boolean; data?: { status: string } } = { isPending: false }

const mockChangePasswordMutateAsync = jest.fn()
let mockChangePassword: { isPending: boolean; data?: { status: string } } = { isPending: false }
let mockProfile: { data?: { profile: { emailAddress: string; demo?: boolean } } } = { data: { profile: { emailAddress: 'person@example.com' } } }

const mockAppLockSetEnabled = jest.fn()
let mockAppLock: { isLoaded: boolean; enabled: boolean } = { isLoaded: true, enabled: false }

jest.mock('expo-router', () => ({
  useRouter: () => ({ replace: mockReplace, back: mockBack, canGoBack: mockCanGoBack }),
  usePreventRemove: (preventRemove: boolean, onPrevented?: (options: { data: { action: object }; repeat: () => void }) => void) => mockUsePreventRemove(preventRemove, onPrevented),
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
jest.mock('./use-delete-account', () => {
  const actual = jest.requireActual('./use-delete-account')
  return {
    ...actual,
    useDeleteAccount: () => ({ mutateAsync: mockMutateAsync, isPending: mockPending }),
  }
})
jest.mock('./use-mfa-factor-status', () => ({
  useMfaFactorStatus: () => ({ ...mockFactorStatus, refetch: mockFactorStatusRefetch }),
}))
jest.mock('./use-mfa-enrollment', () => ({
  useMfaEnrollment: () => ({
    start: { ...mockStart, reset: mockStartReset },
    begin: mockBegin,
    confirm: { ...mockConfirm, mutateAsync: mockConfirmMutateAsync, reset: mockConfirmReset },
  }),
}))
jest.mock('./use-mfa-unenroll', () => ({
  useMfaUnenroll: () => ({ turnOff: mockTurnOff, unenroll: { ...mockUnenroll, reset: mockUnenrollReset } }),
}))
jest.mock('./use-has-password', () => ({ useHasPassword: () => mockHasPassword }))
jest.mock('./use-change-password', () => ({
  useChangePassword: () => ({ ...mockChangePassword, mutateAsync: mockChangePasswordMutateAsync }),
}))
jest.mock('@/features/self/use-self-resource', () => ({
  useProfile: () => mockProfile,
}))
jest.mock('@/components/providers/app-lock-provider', () => ({
  useAppLock: () => ({ ...mockAppLock, setEnabled: mockAppLockSetEnabled }),
}))

let mockFileStorage = true
let mockLatestExport: null | { id: string; status: string; delivery: string; downloadUrl: string | null; expiresAt: string | null; fileName: string } = null
const mockStartExport = jest.fn()
const mockRefetchExport = jest.fn()
const mockOpenURL = jest.fn()
const mockOpenBrowserAsync = jest.fn()
// A ready export's link as the API's S3 client signs it, on the storage's public host.
const EXPORT_LINK = 'https://files.example.test/export.zip?X-Amz-Algorithm=AWS4-HMAC-SHA256&X-Amz-Credential=KEY%2F20261108%2Fauto%2Fs3%2Faws4_request&X-Amz-Date=20261108T100000Z&X-Amz-Expires=900&X-Amz-SignedHeaders=host&X-Amz-Signature=abc123'
let mockServerPasskeys = false
let mockCanAddPasskey = false
jest.mock('@/lib/server/use-instance', () => ({
  useConfirmedFeature: (select: (features: { fileStorage: boolean; passkey: boolean }) => boolean | undefined) =>
    select({ fileStorage: mockFileStorage, passkey: mockServerPasskeys }) === true,
  usePasskeyAvailable: () => mockCanAddPasskey,
  usePasswordSignIn: () => mockPasswordSignIn,
}))
let mockPasskeyList: { isLoading: boolean; isError: boolean; data?: { id: string; name: string | null; aaguid: string | null; createdAt: string | null; lastUsedAt: string | null }[] } = { isLoading: false, isError: false, data: [] }
const mockPasskeysEnabled = jest.fn()
const mockAddPasskey = jest.fn()
const mockDeletePasskey = jest.fn()
jest.mock('./use-passkeys', () => ({
  usePasskeys: ({ enabled }: { enabled: boolean }) => {
    mockPasskeysEnabled(enabled)
    return { ...mockPasskeyList, refetch: jest.fn() }
  },
  useAddPasskey: () => ({ isPending: false, mutateAsync: mockAddPasskey }),
  useDeletePasskey: () => ({ isPending: false, variables: undefined, mutateAsync: mockDeletePasskey }),
}))
jest.mock('./use-data-export', () => {
  const actual = jest.requireActual('./use-data-export')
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
  return render(<I18nextProvider i18n={i18n}><SecurityRoute /></I18nextProvider>)
}

const acknowledgeAndDelete = async (view: Awaited<ReturnType<typeof renderRoute>>) => {
  await fireEvent.press(view.getByRole('checkbox'))
  await fireEvent.press(view.getByRole('button', { name: 'Delete account permanently' }))
}

describe('SecurityRoute', () => {
  beforeEach(() => {
    mockReplace.mockReset(); mockBack.mockReset(); mockCanGoBack.mockReset()
    mockSignOut.mockReset(); mockSessionStartedAt.mockReset(); mockSessionStartedAt.mockResolvedValue(new Date().toISOString())
    clearReturnAfterSignIn()
    mockMutateAsync.mockReset(); mockPending = false
    mockFactorStatusRefetch.mockReset()
    mockFactorStatus = { isLoading: false, isError: false, data: { hasVerifiedFactor: false, verifiedFactorId: null } }
    mockBegin.mockReset(); mockStartReset.mockReset()
    mockStart = { isPending: false }
    mockConfirmMutateAsync.mockReset(); mockConfirmReset.mockReset()
    mockConfirm = { isPending: false }
    mockTurnOff.mockReset(); mockUnenrollReset.mockReset()
    mockHasPassword = true; mockPasswordSignIn = true
    mockUnenroll = { isPending: false }
    mockChangePasswordMutateAsync.mockReset()
    mockChangePassword = { isPending: false }
    mockProfile = { data: { profile: { emailAddress: 'person@example.com' } } }
    mockAppLockSetEnabled.mockReset()
    mockAppLock = { isLoaded: true, enabled: false }
    mockFileStorage = true
    mockServerPasskeys = false
    mockCanAddPasskey = false
    mockPasskeyList = { isLoading: false, isError: false, data: [] }
    mockPasskeysEnabled.mockReset(); mockAddPasskey.mockReset(); mockDeletePasskey.mockReset()
    mockLatestExport = null
    mockStartExport.mockReset()
    mockRefetchExport.mockReset().mockImplementation(async () => ({ data: mockLatestExport }))
    mockOpenURL.mockReset()
    mockOpenBrowserAsync.mockReset()
  })

  describe('passkeys', () => {
    it('leaves the section out, and asks for nothing, on a server without passkeys', async () => {
      const view = await renderRoute()
      expect(view.queryByText('Passkeys')).toBeNull()
      expect(mockPasskeysEnabled).toHaveBeenLastCalledWith(false)
    })

    it('adds a passkey where the phone can use the server\'s passkeys, and says so', async () => {
      mockServerPasskeys = true
      mockCanAddPasskey = true
      mockAddPasskey.mockResolvedValue({ status: 'added' })
      const view = await renderRoute()

      expect(mockPasskeysEnabled).toHaveBeenLastCalledWith(true)
      await fireEvent.press(view.getByRole('button', { name: 'Add a passkey' }))

      expect(await view.findByText('Passkey added.')).toBeOnTheScreen()
    })

    it('asks for a fresh sign-in when the server wants one, and says nothing after a closed prompt', async () => {
      mockServerPasskeys = true
      mockCanAddPasskey = true
      mockAddPasskey.mockResolvedValueOnce({ status: 'session-not-fresh' }).mockResolvedValueOnce({ status: 'cancelled' })
      const view = await renderRoute()

      await fireEvent.press(view.getByRole('button', { name: 'Add a passkey' }))
      expect(await view.findByText('Sign out and sign in again before adding a passkey.')).toBeOnTheScreen()

      await fireEvent.press(view.getByRole('button', { name: 'Add a passkey' }))
      await waitFor(() => expect(mockAddPasskey).toHaveBeenCalledTimes(2))
      expect(view.queryByText('Sign out and sign in again before adding a passkey.')).toBeNull()
      expect(view.queryByText('Passkey added.')).toBeNull()
    })

    it('adds a passkey to a two-factor account with its authenticator code', async () => {
      mockServerPasskeys = true
      mockCanAddPasskey = true
      mockFactorStatus = { isLoading: false, isError: false, data: { hasVerifiedFactor: true, verifiedFactorId: 'f1' } }
      mockAddPasskey.mockResolvedValue({ status: 'added' })
      const view = await renderRoute()

      // The first code field is the passkeys section's: it comes before the account deletion.
      await fireEvent.changeText(view.getAllByLabelText('Authenticator code')[0]!, '123456')
      await fireEvent.press(view.getByRole('button', { name: 'Add a passkey' }))

      expect(mockAddPasskey).toHaveBeenCalledWith({ totpCode: '123456' })
      expect(await view.findByText('Passkey added.')).toBeOnTheScreen()
    })

    it('asks for the code when the server wants one the screen did not expect', async () => {
      mockServerPasskeys = true
      mockCanAddPasskey = true
      mockAddPasskey.mockResolvedValue({ status: 'totp-required' })
      const view = await renderRoute()

      expect(view.queryByLabelText('Authenticator code')).toBeNull()
      await fireEvent.press(view.getByRole('button', { name: 'Add a passkey' }))

      expect(mockAddPasskey).toHaveBeenCalledWith(undefined)
      expect(await view.findByText('Enter your authenticator code to add a passkey.')).toBeOnTheScreen()
      expect(view.getByLabelText('Authenticator code')).toBeOnTheScreen()
    })

    it('lists passkeys on a server the app has no passkeys for, and deletes one after confirming', async () => {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const { Alert } = require('react-native') as typeof import('react-native')
      const alert = jest.spyOn(Alert, 'alert').mockImplementation((_title, _message, buttons) => {
        buttons?.find((button) => button.style === 'destructive')?.onPress?.()
      })
      mockServerPasskeys = true
      mockPasskeyList = { isLoading: false, isError: false, data: [{ id: 'pk-1', name: 'Laptop', aaguid: null, createdAt: '2026-11-01T10:00:00.000Z', lastUsedAt: null }] }
      mockDeletePasskey.mockResolvedValue({ status: 'deleted' })
      const view = await renderRoute()

      expect(view.queryByRole('button', { name: 'Add a passkey' })).toBeNull()
      await fireEvent.press(view.getByRole('button', { name: 'Delete Laptop' }))

      expect(mockDeletePasskey).toHaveBeenCalledWith('pk-1')
      expect(await view.findByText('Passkey deleted.')).toBeOnTheScreen()
      alert.mockRestore()
    })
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

  it('offers to sign in again and return to security when session_not_fresh is returned', async () => {
    mockMutateAsync.mockRejectedValueOnce(new ApiError('http', 403, { serverCode: 'session_not_fresh' }))
    const view = await renderRoute()

    await acknowledgeAndDelete(view)
    const signInAgain = await view.findByRole('button', { name: 'Sign in again' })
    expect(mockSignOut).not.toHaveBeenCalled()

    await fireEvent.press(signInAgain)
    expect(mockSignOut).toHaveBeenCalledTimes(1)
    expect(takeReturnAfterSignIn('user-1', SERVER)).toBe('/settings/security')
  })

  it('offers to sign in again up front when the session is older than 23 hours', async () => {
    mockSessionStartedAt.mockResolvedValue(new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString())
    const view = await renderRoute()

    const signInAgain = await view.findByRole('button', { name: 'Sign in again' })
    expect(view.queryByRole('button', { name: 'Delete account permanently' })).not.toBeOnTheScreen()

    await fireEvent.press(signInAgain)
    expect(mockSignOut).toHaveBeenCalledTimes(1)
    expect(takeReturnAfterSignIn('user-1', SERVER)).toBe('/settings/security')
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

  it('registers a guard that prevents leaving while a deletion is in flight', async () => {
    await renderRoute()
    expect(mockUsePreventRemove).toHaveBeenCalled()
  })

  describe('two-factor authentication wiring', () => {
    it('starts enrollment on request and shows the returned secret', async () => {
      const view = await renderRoute()
      await fireEvent.press(view.getByRole('button', { name: 'Turn on two-factor authentication' }))
      await fireEvent.changeText(view.getByLabelText('Password'), 'account-password')
      await fireEvent.press(view.getByRole('button', { name: 'Continue' }))
      expect(mockBegin).toHaveBeenCalledWith('account-password')

      mockStart = {
        isPending: false,
        data: {
          status: 'enrolled',
          factorId: 'factor-1',
          totp: { secret: 'JBSWY3DPEHPK3PXP', uri: 'otpauth://totp/x' },
          backupCodes: ['abcde-12345', 'fghij-67890'],
        },
      }
      const view2 = await renderRoute()
      expect(view2.getByText('JBSWY3DPEHPK3PXP')).toBeOnTheScreen()
      expect(view2.getByText('abcde-12345')).toBeOnTheScreen()
      expect(view2.getByText('fghij-67890')).toBeOnTheScreen()
    })

    it('confirms with the typed code and resets to the enabled state on success', async () => {
      mockStart = {
        isPending: false,
        data: { status: 'enrolled', factorId: 'factor-1', totp: { secret: 'secret', uri: 'uri' }, backupCodes: [] },
      }
      mockConfirmMutateAsync.mockResolvedValue({ status: 'verified' })
      const view = await renderRoute()
      await fireEvent.changeText(view.getByLabelText('6-digit code'), '123456')
      await fireEvent.press(view.getByRole('button', { name: 'Confirm code' }))
      await waitFor(() => expect(mockConfirmMutateAsync).toHaveBeenCalledWith('123456'))
      expect(mockStartReset).toHaveBeenCalledTimes(1)
    })

    it('keeps the pending factor and surfaces an invalid code without resetting', async () => {
      mockStart = {
        isPending: false,
        data: { status: 'enrolled', factorId: 'factor-1', totp: { secret: 'secret', uri: 'uri' }, backupCodes: [] },
      }
      mockConfirmMutateAsync.mockResolvedValue({ status: 'invalid-code' })
      const view = await renderRoute()
      await fireEvent.changeText(view.getByLabelText('6-digit code'), '000000')
      await fireEvent.press(view.getByRole('button', { name: 'Confirm code' }))
      await waitFor(() => expect(mockConfirmMutateAsync).toHaveBeenCalledWith('000000'))
      expect(mockStartReset).not.toHaveBeenCalled()
    })

    it('resets both enrollment mutations on cancel', async () => {
      mockStart = {
        isPending: false,
        data: { status: 'enrolled', factorId: 'factor-1', totp: { secret: 'secret', uri: 'uri' }, backupCodes: [] },
      }
      const view = await renderRoute()
      await fireEvent.press(view.getByRole('button', { name: 'Cancel setup' }))
      expect(mockStartReset).toHaveBeenCalledTimes(1)
      expect(mockConfirmReset).toHaveBeenCalledTimes(1)
    })

    it('turns off using the verified factor id', async () => {
      mockFactorStatus = { isLoading: false, isError: false, data: { hasVerifiedFactor: true, verifiedFactorId: 'factor-9' } }
      const view = await renderRoute()
      await fireEvent.press(view.getByRole('button', { name: 'Turn off two-factor authentication' }))
      await fireEvent.changeText(view.getByLabelText('Password'), 'account-password')
      await fireEvent.press(view.getByRole('button', { name: 'Turn off two-factor authentication' }))
      expect(mockTurnOff).toHaveBeenCalledWith('factor-9', 'account-password')
    })

    it('says a wrong password was wrong, and two-factor stays as it was', async () => {
      mockStart = { isPending: false, data: { status: 'invalid-password' } }
      const view = await renderRoute()
      await fireEvent.press(view.getByRole('button', { name: 'Turn on two-factor authentication' }))
      expect(view.getByRole('alert')).toHaveTextContent('Invalid password')
      expect(view.getByText('Two-factor authentication is off')).toBeOnTheScreen()

      await fireEvent.press(view.getByRole('button', { name: 'Cancel' }))
      expect(mockStartReset).toHaveBeenCalledTimes(1)
    })

    it('says so when the server calls two-factor on and the status still says off', async () => {
      mockStart = { isPending: false, data: { status: 'already-on' } }
      const view = await renderRoute()
      await fireEvent.press(view.getByRole('button', { name: 'Turn on two-factor authentication' }))
      expect(view.getByRole('alert')).toBeOnTheScreen()
    })

    it('tells an account without a password how to set one, and offers no password to change', async () => {
      mockHasPassword = false
      const view = await renderRoute()
      expect(view.getByText(/this account doesn't have one yet/)).toBeOnTheScreen()
      expect(view.queryByRole('button', { name: 'Turn on two-factor authentication' })).toBeNull()
      expect(view.queryByLabelText('Current password')).toBeNull()
    })

    it('does not send anyone to set a password where the server takes none, or on the demo', async () => {
      mockHasPassword = false
      mockPasswordSignIn = false
      const sso = await renderRoute()
      expect(sso.getByText(/this server doesn't use passwords/)).toBeOnTheScreen()
      await sso.unmount()

      mockPasswordSignIn = true
      mockProfile = { data: { profile: { emailAddress: 'demo@example.com', demo: true } } }
      const demo = await renderRoute()
      expect(demo.getByText(/Demo profiles are read-only/)).toBeOnTheScreen()
      expect(demo.queryByText(/this account doesn't have one yet/)).toBeNull()
    })

    it('retries the factor status check on request', async () => {
      mockFactorStatus = { isLoading: false, isError: true }
      const view = await renderRoute()
      await fireEvent.press(view.getByRole('button', { name: 'Retry' }))
      expect(mockFactorStatusRefetch).toHaveBeenCalledTimes(1)
    })
  })

  describe('password change wiring', () => {
    const fillAndSubmit = async (view: Awaited<ReturnType<typeof renderRoute>>) => {
      await fireEvent.changeText(view.getByLabelText('Current password'), 'oldpassword')
      await fireEvent.changeText(view.getByLabelText('New password'), 'newpassword123')
      await fireEvent.changeText(view.getByLabelText('Repeat new password'), 'newpassword123')
      await fireEvent.press(view.getByRole('button', { name: 'Save new password' }))
    }

    it('submits with the profile email and shows a success message once updated', async () => {
      mockChangePasswordMutateAsync.mockResolvedValue({ status: 'updated' })
      const view = await renderRoute()
      await fillAndSubmit(view)
      await waitFor(() => expect(mockChangePasswordMutateAsync).toHaveBeenCalledWith({
        email: 'person@example.com',
        currentPassword: 'oldpassword',
        newPassword: 'newpassword123',
      }))
      expect(view.getByText('Your password has been updated.')).toBeOnTheScreen()
    })

    it('surfaces an invalid-current-password failure without a success message', async () => {
      mockChangePasswordMutateAsync.mockResolvedValue({ status: 'invalid-current-password' })
      mockChangePassword = { isPending: false, data: { status: 'invalid-current-password' } }
      const view = await renderRoute()
      await fillAndSubmit(view)
      await waitFor(() => expect(mockChangePasswordMutateAsync).toHaveBeenCalledTimes(1))
      expect(view.getByRole('alert')).toHaveTextContent(/current password/i)
      expect(view.queryByText('Your password has been updated.')).not.toBeOnTheScreen()
    })

    it('does not submit when the profile email has not loaded yet', async () => {
      mockProfile = { data: undefined }
      const view = await renderRoute()
      await fillAndSubmit(view)
      expect(mockChangePasswordMutateAsync).not.toHaveBeenCalled()
    })
  })

  describe('app lock wiring', () => {
    it('confirms with a device prompt before turning on', async () => {
      mockAppLockSetEnabled.mockResolvedValue({ status: 'enabled' })
      const view = await renderRoute()
      await fireEvent.press(view.getByRole('button', { name: 'Turn on app lock' }))
      expect(mockAppLockSetEnabled).toHaveBeenCalledWith(true, 'Confirm to turn on app lock')
    })

    it('surfaces an unavailable failure using the reported capability', async () => {
      mockAppLockSetEnabled.mockResolvedValue({ status: 'unavailable', capability: 'not-enrolled' })
      const view = await renderRoute()
      await fireEvent.press(view.getByRole('button', { name: 'Turn on app lock' }))
      const i18n = await initMobileI18n('en')
      await waitFor(() => expect(view.getByRole('alert')).toHaveTextContent(i18n.t('security.appLock.errors.not-enrolled')))
    })

    it('turns off without requiring a device prompt confirmation from the caller', async () => {
      mockAppLock = { isLoaded: true, enabled: true }
      mockAppLockSetEnabled.mockResolvedValue({ status: 'disabled' })
      const view = await renderRoute()
      await fireEvent.press(view.getByRole('button', { name: 'Turn off app lock' }))
      expect(mockAppLockSetEnabled).toHaveBeenCalledWith(false, 'Confirm to turn on app lock')
    })
  })
})
