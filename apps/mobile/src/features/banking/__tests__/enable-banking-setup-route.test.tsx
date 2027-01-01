import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render } from '@testing-library/react-native'
import { I18nextProvider } from 'react-i18next'
import { AccessibilityInfo } from 'react-native'

import { ApiError } from '@/lib/api/errors'
import { clearReturnAfterSignIn, type ReturnAfterSignInHref, takeReturnAfterSignIn } from '@/lib/auth/return-after-sign-in'
import { initMobileI18n } from '@/lib/i18n'
import { expectAskedBeforeClosing } from '@/test/discard-question'

import { EnableBankingSetupRoute } from '../enable-banking-setup-route'

const SERVER = 'https://api.example.test'
const CERTIFICATE = '-----BEGIN CERTIFICATE-----\nMIIBfixture\n-----END CERTIFICATE-----\n'
const mockSignOut = jest.fn().mockResolvedValue(undefined)
const mockSessionStartedAt = jest.fn()
const mockCreate = jest.fn()
const mockCreateReset = jest.fn()
const mockActivate = jest.fn()
const mockSaveOwnKey = jest.fn()
const mockResetOwnKey = jest.fn()
const mockPickKeyFile = jest.fn()
const mockInvalidate = jest.fn().mockResolvedValue(undefined)
const mockOpenControlPanel = jest.fn().mockResolvedValue(true)
const mockRetryValues = jest.fn()
let mockCredential: { data: unknown; isLoading: boolean } = { data: null, isLoading: false }
let mockCertificate: { certificatePem: string; expiresAt: string } | undefined
let mockViewerRole: string | null = 'owner'
let mockHousehold: { isLoading: boolean; isError: boolean } = { isLoading: false, isError: false }
let mockWebAppUrl: string | null = null
const mockShareLink = jest.fn().mockResolvedValue(true)
let mockFeatures: { bankKeySetupEmail?: boolean } = {}
const mockEmailLink = jest.fn()
const EMAIL_ACTION = 'Email me a link to finish on a computer'

const mockScrollTo = jest.fn()

jest.mock('@/components/ui/form-scroll-view', () => {
  const { useImperativeHandle } = jest.requireActual<typeof import('react')>('react')
  const { View } = jest.requireActual<typeof import('react-native')>('react-native')
  return {
    FormScrollView: ({ ref, children }: { ref?: import('react').Ref<unknown>; children?: import('react').ReactNode }) => {
      useImperativeHandle(ref, () => ({ scrollTo: mockScrollTo }))
      return <View>{children}</View>
    },
  }
})
jest.mock('expo-router', () => ({
  useIsFocused: () => true,
  usePreventRemove: () => jest.fn(),
  useRouter: () => ({ back: jest.fn(), canGoBack: () => true, replace: jest.fn() }),
}))
jest.mock('@/components/providers/product-runtime-provider', () => ({
  useProductRuntime: () => ({ runtime: { epochId: 3, principalId: 'user-1' }, signOut: mockSignOut, sessionStartedAt: mockSessionStartedAt }),
}))
jest.mock('@/components/providers/server-switch-provider', () => ({
  useServerSwitch: () => ({ apiBaseUrl: SERVER }),
}))
jest.mock('@/features/household/use-household', () => ({
  useHousehold: () => mockHousehold,
}))
jest.mock('@/features/household/use-household-members', () => ({
  useHouseholdMembers: () => ({ viewerRole: mockViewerRole }),
}))
jest.mock('@/lib/server/use-instance', () => ({
  useWebAppUrl: () => mockWebAppUrl,
  useConfirmedFeature: (select: (features: { bankKeySetupEmail?: boolean }) => boolean | undefined) => select(mockFeatures) === true,
  useEnableBankingSetup: () => ({
    retry: mockRetryValues,
    status: 'ready',
    values: {
      applicationDescription: 'Personal use: reads my own bank accounts into WonderMoney.',
      applicationName: 'WonderMoney',
      privacyUrl: 'https://docs.example.test/privacy',
      redirectUrl: 'https://api.example.test/v1/banking/enable-banking/callback',
      termsUrl: 'https://docs.example.test/terms',
    },
  }),
}))
jest.mock('../use-enable-banking-setup', () => ({
  useEnableBankingCredential: () => mockCredential,
  useSaveEnableBankingCredential: () => ({ isPending: false, mutate: mockSaveOwnKey, reset: mockResetOwnKey }),
  useEmailBankKeySetupLink: () => ({ mutateAsync: mockEmailLink }),
  useInvalidateEnableBankingCredential: () => mockInvalidate,
  useCreateEnableBankingCertificate: () => ({ data: mockCertificate, isPending: false, mutate: mockCreate, reset: mockCreateReset }),
  useActivateEnableBankingCredential: () => ({
    isPending: false,
    mutate: mockActivate,
    mutateAsync: (input: unknown) => new Promise((resolve, reject) => { mockActivate(input, { onError: reject, onSuccess: resolve }) }),
  }),
}))
jest.mock('../enable-banking-setup-device', () => ({
  copyText: jest.fn().mockResolvedValue(true),
  openControlPanel: (url: string) => mockOpenControlPanel(url),
  pickKeyFile: () => mockPickKeyFile(),
  readClipboardText: jest.fn().mockResolvedValue('6b1b3c2a-4e9d-4f2a-9c1b-1234567890ab'),
  shareCertificate: jest.fn().mockResolvedValue(true),
  shareLink: (url: string, title: string) => mockShareLink(url, title),
}))

const PENDING = { applicationId: null, status: 'pending', pending: { expiresAt: '2026-12-03T10:00:00.000Z' } }

async function renderRoute(onActivated = jest.fn(), { waitForScreen = true, returnHref = '/more/banking/connect?entry=settings' as ReturnAfterSignInHref, onStepShown = jest.fn(), onChooseManual = jest.fn(), onChooseImport = undefined as (() => void) | undefined } = {}) {
  const i18n = await initMobileI18n('en')
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const view = await render(
    <QueryClientProvider client={client}>
      <I18nextProvider i18n={i18n}>
        <EnableBankingSetupRoute sharedUnavailable={false} returnHref={returnHref} onBack={jest.fn()} onChooseManual={onChooseManual} onChooseImport={onChooseImport} onStepShown={onStepShown} onActivated={onActivated} />
      </I18nextProvider>
    </QueryClientProvider>,
  )
  // The session's age arrives asynchronously; the screen shows once it has.
  if (waitForScreen) await view.findByTestId(/^enable-banking-setup-/)
  return { view, onActivated, onChooseManual }
}

const press = async (view: Awaited<ReturnType<typeof renderRoute>>['view'], name: string | RegExp) => {
  await act(async () => { await fireEvent.press(view.getByRole('button', { name })) })
}

describe('EnableBankingSetupRoute', () => {
  beforeEach(() => {
    mockSignOut.mockClear(); mockCreate.mockReset(); mockCreateReset.mockReset(); mockActivate.mockReset()
    mockInvalidate.mockClear(); mockOpenControlPanel.mockClear()
    mockSessionStartedAt.mockReset().mockResolvedValue(new Date().toISOString())
    mockCredential = { data: null, isLoading: false }
    mockCertificate = undefined
    mockViewerRole = 'owner'
    mockHousehold = { isLoading: false, isError: false }
    mockWebAppUrl = null
    mockFeatures = {}
    mockEmailLink.mockReset().mockResolvedValue({ emailAddress: 'person@example.test' })
    mockShareLink.mockClear()
    clearReturnAfterSignIn()
  })

  it('waits for the credential before choosing where to start', async () => {
    mockCredential = { data: undefined, isLoading: true }
    const { view } = await renderRoute(jest.fn(), { waitForScreen: false })
    expect(view.queryByTestId(/^enable-banking-setup-/)).not.toBeOnTheScreen()
  })

  it('starts at signing in without a key, and opens Enable Banking beside the app', async () => {
    const { view } = await renderRoute()
    expect(view.getByTestId('enable-banking-setup-sign_in')).toBeOnTheScreen()
    await press(view, 'Open Enable Banking')
    expect(mockOpenControlPanel).toHaveBeenCalledWith('https://enablebanking.com/sign-in/')
  })

  it('resumes from the server\'s pending certificate at pasting the application ID', async () => {
    mockCredential = { data: PENDING, isLoading: false }
    const { view } = await renderRoute()
    expect(view.getByTestId('enable-banking-setup-application_id')).toBeOnTheScreen()
  })

  it('opens every step at its top, with the screen reader on its title, going on and back', async () => {
    const focus = jest.spyOn(AccessibilityInfo, 'sendAccessibilityEvent').mockImplementation(() => undefined)
    mockScrollTo.mockClear()
    mockCredential = { data: PENDING, isLoading: false }
    const { view } = await renderRoute()
    // The first step shown is left as it opens.
    expect(mockScrollTo).not.toHaveBeenCalled()
    expect(focus).not.toHaveBeenCalled()

    for (const [index, [button, title]] of [
      ['Back', 'Activate by linking accounts'],
      ['Back', 'Create the application'],
      ["I've registered it", 'Activate by linking accounts'],
    ].entries()) {
      await press(view, button)
      expect(view.getByRole('header', { name: new RegExp(title) })).toBeOnTheScreen()
      expect(mockScrollTo).toHaveBeenCalledTimes(index + 1)
      expect(mockScrollTo).toHaveBeenLastCalledWith(expect.objectContaining({ y: 0 }))
      expect(focus).toHaveBeenCalledTimes(index + 1)
      expect(focus).toHaveBeenLastCalledWith(expect.anything(), 'focus')
    }
    focus.mockRestore()
  })

  it('saves a key Enable Banking made, asks for the code when the server does, and moves on once it is active', async () => {
    const id = '6b1b3c2a-4e9d-4f2a-9c1b-1234567890ab'
    const key = ['-----BEGIN', 'PRIVATE KEY-----\nfixture\n-----END', 'PRIVATE KEY-----'].join(' ')
    mockPickKeyFile.mockResolvedValue({ status: 'picked', name: `${id}.pem`, text: key })
    mockSaveOwnKey.mockReset().mockImplementationOnce((_input, { onError, onSettled }) => {
      onError(new ApiError('http', 403, { serverCode: 'totp_required' }))
      onSettled()
    })
    mockCredential = { data: PENDING, isLoading: false }
    const { view, onActivated } = await renderRoute()
    await press(view, 'Back')
    await press(view, 'Back')
    await press(view, 'Other options')
    await press(view, 'I already have a key')
    await press(view, 'Choose the .pem file')
    await press(view, 'Test & Save')
    expect(mockSaveOwnKey).toHaveBeenCalledWith({ applicationId: id, privateKeyPem: key, totpCode: undefined }, expect.anything())
    expect(onActivated).not.toHaveBeenCalled()
    expect(mockResetOwnKey).toHaveBeenCalledTimes(1)
    // Left and opened again, the form does not start with the last answer.
    expect(view.getByText('Enter your authenticator code to continue.')).toBeOnTheScreen()
    await expectAskedBeforeClosing(() => press(view, 'Back'), () => view.queryByLabelText('Private key') !== null)
    await press(view, 'Other options')
    await press(view, 'I already have a key')
    expect(view.queryByText('Enter your authenticator code to continue.')).not.toBeOnTheScreen()
    await press(view, 'Choose the .pem file')

    mockSaveOwnKey.mockImplementationOnce((_input, { onSuccess }) => onSuccess())
    await fireEvent.changeText(view.getByLabelText('Authenticator code'), '123456')
    await press(view, 'Test & Save')
    expect(mockSaveOwnKey).toHaveBeenLastCalledWith({ applicationId: id, privateKeyPem: key, totpCode: '123456' }, expect.anything())
    expect(onActivated).toHaveBeenCalledTimes(1)
  })

  it('lets the connect route open manual setup while retaining the pending certificate', async () => {
    const saved = { ...PENDING, pending: { ...PENDING.pending, certificatePem: CERTIFICATE } }
    mockCredential = { data: saved, isLoading: false }
    const { view, onChooseManual, onActivated } = await renderRoute()
    await press(view, 'Other options')
    await press(view, /^Add an account manually instead/)
    expect(onChooseManual).toHaveBeenCalledTimes(1)
    expect(mockCredential.data).toBe(saved)
    expect(mockCreate).not.toHaveBeenCalled()
    expect(mockActivate).not.toHaveBeenCalled()
    expect(mockCreateReset).not.toHaveBeenCalled()
    expect(onActivated).not.toHaveBeenCalled()
  })

  it("reopened with a key waiting, copies and shares the server's certificate again, without making a new one", async () => {
    const device = jest.requireMock<{ copyText: jest.Mock; shareCertificate: jest.Mock }>('../enable-banking-setup-device')
    device.copyText.mockClear(); device.shareCertificate.mockClear()
    mockCredential = { data: { ...PENDING, pending: { ...PENDING.pending, certificatePem: CERTIFICATE } }, isLoading: false }
    const { view } = await renderRoute()
    await press(view, 'Back')
    await press(view, 'Back')

    expect(view.getByTestId('enable-banking-setup-create_application')).toBeOnTheScreen()
    await press(view, 'Copy certificate')
    expect(device.copyText).toHaveBeenCalledWith(CERTIFICATE)
    await press(view, 'Other options')
    await press(view, 'Share certificate')
    expect(device.shareCertificate).toHaveBeenCalledWith(CERTIFICATE, 'Enable Banking certificate')
    expect(view.queryByRole('button', { name: 'Create certificate' })).not.toBeOnTheScreen()
    expect(mockCreate).not.toHaveBeenCalled()
  })

  it('shows a household viewer the read-only notice, not the steps', async () => {
    mockViewerRole = 'viewer'
    const { view } = await renderRoute()
    expect(view.getByTestId('enable-banking-setup-read-only')).toBeOnTheScreen()
  })

  it('waits for the household before showing any step', async () => {
    mockHousehold = { isLoading: true, isError: false }
    const { view } = await renderRoute(jest.fn(), { waitForScreen: false })
    expect(view.queryByTestId(/^enable-banking-setup-/)).not.toBeOnTheScreen()
  })

  it('shows the read-only notice when the household can\'t be read', async () => {
    mockHousehold = { isLoading: false, isError: true }
    const { view } = await renderRoute()
    expect(view.getByTestId('enable-banking-setup-read-only')).toBeOnTheScreen()
  })

  it('comes back to the picker as it was opened after signing in again, inside first run when that opened it', async () => {
    mockSessionStartedAt.mockResolvedValue(new Date(Date.now() - 23 * 60 * 60 * 1000).toISOString())
    const { view } = await renderRoute(jest.fn(), { returnHref: '/more/banking/connect?onboarding=2' })
    await press(view, 'Sign in again')
    expect(takeReturnAfterSignIn('user-1', SERVER)).toBe('/more/banking/connect?onboarding=2')
  })

  it('offers to sign in again before step 1 when the session is too old to finish, and comes back after', async () => {
    mockSessionStartedAt.mockResolvedValue(new Date(Date.now() - 23 * 60 * 60 * 1000).toISOString())
    const { view } = await renderRoute()
    expect(view.getByTestId('enable-banking-setup-sign-in-again')).toBeOnTheScreen()
    await press(view, 'Sign in again')
    expect(mockSignOut).toHaveBeenCalledTimes(1)
    expect(takeReturnAfterSignIn('user-1', SERVER)).toBe('/more/banking/connect?entry=settings')
  })

  it('goes on to the steps when the session\'s age is unknown', async () => {
    mockSessionStartedAt.mockResolvedValue(null)
    const { view } = await renderRoute()
    expect(view.getByTestId('enable-banking-setup-sign_in')).toBeOnTheScreen()
  })

  it('asks for the authenticator code when the server wants it, then sends it', async () => {
    mockCreate.mockImplementationOnce((_input, { onError }: { onError: (error: unknown) => void }) => {
      onError(new ApiError('http', 403, { serverCode: 'totp_required' }))
    })
    const { view } = await renderRoute()
    await press(view, "I'm signed in")
    await press(view, 'Create certificate')
    expect(mockCreate).toHaveBeenLastCalledWith({ totpCode: undefined }, expect.anything())
    expect(view.getByText('Enter your authenticator code to continue.')).toBeOnTheScreen()

    await fireEvent.changeText(view.getByLabelText('Authenticator code'), '654321')
    await press(view, 'Create certificate')
    expect(mockCreate).toHaveBeenLastCalledWith({ totpCode: '654321' }, expect.anything())
  })

  it('signs out to sign in again when the server says the session is stale, and comes back for this person on this server', async () => {
    mockCredential = { data: PENDING, isLoading: false }
    mockActivate.mockImplementationOnce((_input, { onError }: { onError: (error: unknown) => void }) => {
      onError(new ApiError('http', 403, { serverCode: 'session_not_fresh' }))
    })
    const { view } = await renderRoute()
    await press(view, 'Paste')
    await press(view, 'Activate')
    // Signing out loses the application ID that was pasted.
    await expectAskedBeforeClosing(() => press(view, 'Sign in again'), () => mockSignOut.mock.calls.length === 0)

    expect(mockSignOut).toHaveBeenCalledTimes(1)
    expect(takeReturnAfterSignIn('someone-else', SERVER)).toBeNull()
  })

  it('maps an activation error to its message and the step to redo', async () => {
    mockCredential = { data: PENDING, isLoading: false }
    mockActivate.mockImplementationOnce((_input, { onError }: { onError: (error: unknown) => void }) => {
      onError(new ApiError('http', 400, { serverCode: 'enable_banking_application_not_activated' }))
    })
    const { view } = await renderRoute()
    await press(view, 'Paste')
    await press(view, 'Activate')
    expect(view.getByText(/This application isn't activated yet/)).toBeOnTheScreen()
    await press(view, 'Go to step 3: Activate by linking accounts')
    expect(view.getByTestId('enable-banking-setup-activate')).toBeOnTheScreen()
    expect(mockCreateReset).not.toHaveBeenCalled()
  })

  it('keeps the ID through an outage, then clears the first mismatch on edit and activates the same pending key', async () => {
    mockCredential = { data: PENDING, isLoading: false }
    mockActivate
      .mockImplementationOnce((_input, { onError }) => onError(new ApiError('http', 503)))
      .mockImplementationOnce((_input, { onError }) => onError(new ApiError('http', 400, { serverCode: 'enable_banking_application_not_found' })))
      .mockImplementationOnce((_input, { onSuccess }) => onSuccess())
    const { view, onActivated } = await renderRoute(jest.fn(), { onChooseImport: jest.fn() })
    await press(view, 'Paste')
    await press(view, 'Activate')
    expect(view.getByText(/couldn't be reached/)).toBeOnTheScreen()
    expect(view.queryByText(/doesn't recognise/)).toBeNull()
    await press(view, 'Try again')
    expect(mockActivate.mock.calls[1][0]).toEqual(mockActivate.mock.calls[0][0])
    expect(view.getByText(/doesn't recognise/)).toBeOnTheScreen()
    expect(view.getByRole('button', { name: 'Import a bank statement instead' })).toBeEnabled()
    expect(view.queryByText('Paste an existing key')).toBeNull()
    const corrected = '7c2c4d3b-5fae-4a3b-8d2c-234567890abc'
    await fireEvent.changeText(view.getByLabelText('Application ID'), corrected)
    expect(view.queryByText(/doesn't recognise/)).toBeNull()
    await press(view, 'Try again')
    expect(mockActivate.mock.calls[2][0]).toEqual({ applicationId: corrected, totpCode: undefined })
    expect(onActivated).toHaveBeenCalledTimes(1)
    expect(mockCreate).not.toHaveBeenCalled()
  })

  it('offers the import flow after two manual key failures, ignoring other errors', async () => {
    mockCredential = { data: PENDING, isLoading: false }
    for (const serverCode of ['enable_banking_application_not_activated', 'enable_banking_application_not_found', 'enable_banking_credential_refused']) {
      mockActivate.mockImplementationOnce((_input, { onError }: { onError: (error: unknown) => void }) => {
        onError(new ApiError('http', 400, { serverCode }))
      })
    }
    const onChooseImport = jest.fn()
    const { view } = await renderRoute(jest.fn(), { onChooseImport })
    await press(view, 'Paste')
    await press(view, 'Activate')
    await press(view, 'Activate')
    expect(view.queryByText('Paste an existing key')).toBeNull()
    await press(view, 'Try again')
    expect(view.getByText(/Sandbox/)).toBeOnTheScreen()
    await expectAskedBeforeClosing(() => press(view, 'Import a bank statement instead'), () => onChooseImport.mock.calls.length === 0)
    expect(onChooseImport).toHaveBeenCalledTimes(1)
  })

  it('opens the existing key form after two unknown IDs without offering an unavailable import', async () => {
    mockCredential = { data: PENDING, isLoading: false }
    mockActivate.mockImplementation((_input, { onError }: { onError: (error: unknown) => void }) => {
      onError(new ApiError('http', 400, { serverCode: 'enable_banking_application_not_found' }))
    })
    const { view } = await renderRoute()
    await press(view, 'Paste')
    await press(view, 'Activate')
    await press(view, 'Try again')
    expect(view.queryByText('Import a bank statement instead')).toBeNull()
    await press(view, 'Paste an existing key')
    expect(view.getByRole('button', { name: 'Choose the .pem file' })).toBeOnTheScreen()
  })

  it('forgets a dead certificate, so step 2 offers to create one again', async () => {
    mockCredential = { data: PENDING, isLoading: false }
    mockCertificate = { certificatePem: CERTIFICATE, expiresAt: '2026-12-03T10:00:00.000Z' }
    mockActivate.mockImplementationOnce((_input, { onError }: { onError: (error: unknown) => void }) => {
      onError(new ApiError('http', 409, { serverCode: 'enable_banking_pending_credential_missing' }))
    })
    mockCreateReset.mockImplementation(() => { mockCertificate = undefined })
    mockInvalidate.mockImplementation(async () => { mockCredential = { data: null, isLoading: false } })
    const { view } = await renderRoute()
    await press(view, 'Paste')
    await press(view, 'Activate')

    expect(mockCreateReset).toHaveBeenCalledTimes(1)
    expect(mockInvalidate).toHaveBeenCalledTimes(1)
    await press(view, 'Go to step 2: Create the application')
    expect(view.getByRole('button', { name: 'Create certificate' })).toBeOnTheScreen()
    expect(view.queryByRole('button', { name: 'Copy certificate' })).not.toBeOnTheScreen()
  })

  it('hands over to the bank list once the key is active', async () => {
    mockCredential = { data: PENDING, isLoading: false }
    mockActivate.mockImplementationOnce((input, { onSuccess }: { onSuccess: () => void }) => {
      expect(input).toEqual({ applicationId: '6b1b3c2a-4e9d-4f2a-9c1b-1234567890ab', totpCode: undefined })
      onSuccess()
    })
    const { view, onActivated } = await renderRoute()
    await press(view, 'Paste')
    await press(view, 'Activate')
    expect(onActivated).toHaveBeenCalledTimes(1)
  })

  describe('a refusal of a key created minutes ago (#1591)', () => {
    const refuse = (_input: unknown, { onError }: { onError: (error: unknown) => void }) => {
      onError(new ApiError('http', 400, { serverCode: 'enable_banking_credential_refused' }))
    }
    const createdAgo = (ms: number) => ({ ...PENDING, pending: { ...PENDING.pending, createdAt: new Date(Date.now() - ms).toISOString() } })
    const wait = (ms: number) => act(async () => { await jest.advanceTimersByTimeAsync(ms) })

    afterEach(() => {
      jest.useRealTimers()
    })

    it('tries again on its own every 30 seconds, and hands over to the bank list once accepted', async () => {
      mockCredential = { data: createdAgo(2 * 60_000), isLoading: false }
      mockActivate.mockImplementationOnce(refuse).mockImplementationOnce(refuse)
        .mockImplementationOnce((_input, { onSuccess }: { onSuccess: () => void }) => { onSuccess() })
      const { view, onActivated } = await renderRoute()
      jest.useFakeTimers({ now: Date.now() })
      await press(view, 'Paste')
      await press(view, 'Activate')

      expect(view.getByText(/still setting up your application\. Trying again/)).toBeOnTheScreen()
      expect(view.getByTestId('enable-banking-setup-application_id')).toBeOnTheScreen()
      await wait(30_000)
      expect(mockActivate).toHaveBeenLastCalledWith({ applicationId: '6b1b3c2a-4e9d-4f2a-9c1b-1234567890ab', automatic: true }, expect.anything())
      expect(onActivated).not.toHaveBeenCalled()
      await wait(30_000)

      expect(mockActivate).toHaveBeenCalledTimes(3)
      expect(onActivated).toHaveBeenCalledTimes(1)
    })

    it('keeps the person on this step while it retries, where Cancel is', async () => {
      mockCredential = { data: createdAgo(60_000), isLoading: false }
      mockActivate.mockImplementation(refuse)
      const { view } = await renderRoute()
      jest.useFakeTimers({ now: Date.now() })
      await press(view, 'Paste')
      await press(view, 'Activate')

      expect(view.getByRole('button', { name: 'Back' })).toBeDisabled()
      expect(view.getByRole('button', { name: 'Paste' })).toBeDisabled()
      expect(view.queryByRole('button', { name: 'Review ID' })).toBeNull()
      await press(view, 'Back')
      expect(view.getByTestId('enable-banking-setup-application_id')).toBeOnTheScreen()
      await wait(60_000)
      await press(view, 'Cancel')
      expect(mockActivate.mock.calls.length).toBeGreaterThan(1)
      expect(view.queryByText('Paste an existing key')).toBeNull()
      expect(view.getByRole('button', { name: 'Back' })).toBeEnabled()
    })

    it('Cancel stops trying and explains the refusal on the activate step', async () => {
      mockCredential = { data: createdAgo(60_000), isLoading: false }
      mockActivate.mockImplementation(refuse)
      const { view } = await renderRoute()
      jest.useFakeTimers({ now: Date.now() })
      await press(view, 'Paste')
      await press(view, 'Activate')
      await press(view, 'Cancel')

      expect(view.getByTestId('enable-banking-setup-activate')).toBeOnTheScreen()
      expect(view.getByText(/Enable Banking refused this application/)).toBeOnTheScreen()
      await wait(5 * 60_000)
      expect(mockActivate).toHaveBeenCalledTimes(1)
    })

    it('explains the refusal at once for a key created more than 30 minutes ago', async () => {
      mockCredential = { data: createdAgo(31 * 60_000), isLoading: false }
      mockActivate.mockImplementation(refuse)
      const { view } = await renderRoute()
      jest.useFakeTimers({ now: Date.now() })
      await press(view, 'Paste')
      await press(view, 'Activate')

      expect(view.getByTestId('enable-banking-setup-activate')).toBeOnTheScreen()
      await wait(5 * 60_000)
      expect(mockActivate).toHaveBeenCalledTimes(1)
    })
  })

  it('shows the certificate it just made instead of the one waiting', async () => {
    mockCredential = { data: PENDING, isLoading: false }
    mockCertificate = { certificatePem: CERTIFICATE, expiresAt: '2026-12-03T10:00:00.000Z' }
    const { view } = await renderRoute()
    await press(view, 'Back')
    await press(view, 'Back')
    expect(view.getByRole('button', { name: 'Copy certificate' })).toBeOnTheScreen()
    expect(view.queryByText(/A certificate is already waiting/)).not.toBeOnTheScreen()
  })

  it("finishes on a computer through the share sheet, with the web app's link to the same step, when the server does not say it can send the email", async () => {
    mockCredential = { data: PENDING, isLoading: false }
    mockWebAppUrl = 'https://app.example.test'
    const { view } = await renderRoute()
    await press(view, 'Other options')
    await press(view, 'Finish on a computer')
    expect(mockShareLink).toHaveBeenCalledWith('https://app.example.test/en?bankKeyStep=application_id', 'Finish setting up your bank key')
    await press(view, 'Back')
    await press(view, 'Other options')
    await press(view, 'Finish on a computer')
    expect(mockShareLink).toHaveBeenLastCalledWith('https://app.example.test/en?bankKeyStep=activate', 'Finish setting up your bank key')
    expect(view.queryByRole('button', { name: EMAIL_ACTION })).not.toBeOnTheScreen()
    expect(mockEmailLink).not.toHaveBeenCalled()
  })

  it('emails the link instead where the server can send it, sending only the step', async () => {
    mockWebAppUrl = 'https://app.example.test'
    mockFeatures = { bankKeySetupEmail: true }
    const { view } = await renderRoute()
    await press(view, 'Other options')
    await press(view, EMAIL_ACTION)
    expect(mockEmailLink.mock.calls).toEqual([[{ step: 'sign_in' }]])
    expect(view.getByText(/^Sent to person@example\.test\./)).toBeOnTheScreen()
    expect(view.queryByRole('button', { name: 'Finish on a computer' })).not.toBeOnTheScreen()
    expect(mockShareLink).not.toHaveBeenCalled()
  })

  it.each([
    [new ApiError('http', 429), /several times/],
    [new ApiError('http', 502), /Couldn't send the email/],
    [new ApiError('network'), /Couldn't send the email/],
  ])('says why the email did not go: %s', async (error, message) => {
    mockWebAppUrl = 'https://app.example.test'
    mockFeatures = { bankKeySetupEmail: true }
    mockEmailLink.mockRejectedValue(error)
    const { view } = await renderRoute()
    await press(view, 'Other options')
    await press(view, EMAIL_ACTION)
    expect(view.getByText(message)).toBeOnTheScreen()
    await press(view, 'Share the link instead')
    expect(mockShareLink).toHaveBeenCalledWith('https://app.example.test/en?bankKeyStep=sign_in', 'Finish setting up your bank key')
    expect(view.getByTestId('enable-banking-setup-sign_in')).toBeOnTheScreen()
  })

  it.each([{}, { bankKeySetupEmail: true }])('offers neither when the server does not report its web app (%j)', async (features) => {
    mockCredential = { data: PENDING, isLoading: false }
    mockFeatures = features
    const { view } = await renderRoute()
    expect(view.queryByRole('button', { name: 'Finish on a computer' })).not.toBeOnTheScreen()
    expect(view.queryByRole('button', { name: EMAIL_ACTION })).not.toBeOnTheScreen()
  })
})
