import { act, fireEvent, render } from '@testing-library/react-native'
import { I18nextProvider } from 'react-i18next'
import { Alert, type AlertButton, AppState, Platform } from 'react-native'

import { initMobileI18n } from '@/lib/i18n'

import { EnableBankingSetupScreen, type EnableBankingSetupScreenProps } from '../enable-banking-setup-screen'
import type { EnableBankingSetupFailure } from '../enable-banking-setup-view-model'

jest.mock('expo-router', () => ({
  useRouter: () => ({ back: jest.fn(), canGoBack: () => true, replace: jest.fn() }),
}))

const mockCapture = jest.fn()
jest.mock('@/lib/telemetry/analytics', () => ({ captureAnalyticsEvent: (...args: unknown[]) => mockCapture(...args) }))

const values = [
  { field: 'name' as const, value: 'WonderMoney' },
  { field: 'redirectUrl' as const, value: 'https://api.example.test/v1/banking/enable-banking/callback' },
  { field: 'description' as const, value: 'Personal use: reads my own bank accounts into WonderMoney.' },
  { field: 'gdprEmail' as const, value: 'person@example.test' },
  { field: 'privacyUrl' as const, value: 'https://docs.example.test/privacy' },
  { field: 'termsUrl' as const, value: 'https://docs.example.test/terms' },
]

const CERTIFICATE = '-----BEGIN CERTIFICATE-----\nMIIBfixture\n-----END CERTIFICATE-----\n'

async function setup(overrides: Partial<EnableBankingSetupScreenProps> = {}) {
  const i18n = await initMobileI18n('en')
  const props: EnableBankingSetupScreenProps = {
    gate: 'steps',
    initialStep: 'sign_in',
    sharedUnavailable: false,
    values,
    valuesStatus: 'ready',
    onRetryValues: jest.fn(),
    certificatePem: null,
    pendingExpiresAt: null,
    creatingCertificate: false,
    activating: false,
    failure: null,
    askForCode: false,
    onBack: jest.fn(),
    onOpenUrl: jest.fn().mockResolvedValue(true),
    onCreateCertificate: jest.fn(),
    onActivate: jest.fn(),
    onCopy: jest.fn().mockResolvedValue(true),
    onShareCertificate: jest.fn().mockResolvedValue(true),
    ownKey: { saving: false, failure: null, onPickFile: jest.fn().mockResolvedValue({ status: 'canceled' }), onClose: jest.fn(), onSave: jest.fn() },
    onReadClipboard: jest.fn().mockResolvedValue(null),
    onSignInAgain: jest.fn(),
    ...overrides,
  }
  const view = await render(<I18nextProvider i18n={i18n}><EnableBankingSetupScreen {...props} /></I18nextProvider>)
  /** The screen with new props, as the route re-renders it (a failure arriving, say). */
  const update = async (next: Partial<EnableBankingSetupScreenProps>) => {
    await view.rerender(<I18nextProvider i18n={i18n}><EnableBankingSetupScreen {...props} {...next} /></I18nextProvider>)
  }
  return { view, props, update }
}

/** The confirmation `Alert.alert` showed: its title, message and buttons. */
function spyOnAlerts() {
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined)
  const last = () => {
    const call = alert.mock.calls.at(-1)
    return { title: call?.[0], message: call?.[1], buttons: (call?.[2] ?? []) as AlertButton[] }
  }
  return { alert, last }
}

const press = async (view: Awaited<ReturnType<typeof setup>>['view'], name: string | RegExp) => {
  await act(async () => { await fireEvent.press(view.getByRole('button', { name })) })
}

describe('EnableBankingSetupScreen', () => {
  const originalOS = Platform.OS
  afterEach(() => { Object.defineProperty(Platform, 'OS', { value: originalOS }) })

  it('waits for focused, visible help and separates a manual retry from the next explanation', async () => {
    const initial = AppState.currentState
    try {
      AppState.currentState = 'active'
      const { view, update } = await setup({ initialStep: 'application_id', onChooseImport: jest.fn(), measureHelp: true })
      await fireEvent.changeText(view.getByLabelText('Application ID'), '6b1b3c2a-4e9d-4f2a-9c1b-1234567890ab')
      const first = { manualFailures: 1, failure: { reason: 'application-not-found', revisit: null } } as const
      await update({ ...first, measureHelp: false })
      const card = view.getByTestId('bank-setup-help')
      let scroll = card.parent
      while (scroll && !scroll.props.onScroll) scroll = scroll.parent
      if (!scroll) throw new Error('Missing setup scroll view')
      await fireEvent(scroll, 'layout', { nativeEvent: { layout: { height: 500 } } })
      await fireEvent(card, 'layout', { nativeEvent: { layout: { y: 620, height: 200 } } })
      await update(first)
      expect(mockCapture).not.toHaveBeenCalled()
      await fireEvent(scroll, 'scroll', { nativeEvent: { contentOffset: { y: 300 } } })
      await update(first)
      await press(view, 'Try again')
      await update({ manualFailures: 1, retrying: true })
      await update({ failure: { reason: 'refused', revisit: null }, manualFailures: 2 })
      await fireEvent(view.getByTestId('bank-setup-help'), 'layout', { nativeEvent: { layout: { y: 350, height: 120 } } })
      await press(view, /Import a bank statement instead/)
      const shown = { nudge: 'bank_setup_help', action: 'shown' }
      expect(mockCapture.mock.calls).toEqual([
        ['in_app_nudge_interacted', shown],
        ['in_app_nudge_interacted', { ...shown, action: 'clicked', choice: 'retry' }],
        ['in_app_nudge_interacted', shown],
        ['in_app_nudge_interacted', { ...shown, action: 'clicked', choice: 'import' }],
      ])
    } finally {
      AppState.currentState = initial
    }
  })

  it('shows a household viewer the read-only notice instead of the steps', async () => {
    const { view } = await setup({ gate: 'read-only' })
    expect(view.getByText(/You have view-only access to this household, so you can't add a bank key/)).toBeOnTheScreen()
    expect(view.queryByText('Step 1 of 5')).not.toBeOnTheScreen()
    expect(view.queryByRole('button', { name: 'Open Enable Banking' })).not.toBeOnTheScreen()
  })

  it('reports each step it shows, null behind the sign-in notice, and nothing for a viewer', async () => {
    const onStepShown = jest.fn()
    const { view } = await setup({ onStepShown })
    await press(view, 'Continue')
    expect(onStepShown.mock.calls).toEqual([['sign_in'], ['create_application']])

    const behindSignIn = jest.fn()
    await setup({ gate: 'sign-in-again', onStepShown: behindSignIn })
    expect(behindSignIn.mock.calls).toEqual([[null]])

    const viewer = jest.fn()
    await setup({ gate: 'read-only', onStepShown: viewer })
    expect(viewer).not.toHaveBeenCalled()
  })

  it('offers to sign in again before step 1 when the session is too old to finish', async () => {
    const { view, props } = await setup({ gate: 'sign-in-again', onChooseManual: jest.fn(), onChooseImport: jest.fn() })
    expect(view.getByText('Connect to Enable Banking')).toBeOnTheScreen()
    expect(view.queryByText(/A saved certificate stays available/)).not.toBeOnTheScreen()
    expect(view.queryByRole('button', { name: 'Add an account manually instead' })).not.toBeOnTheScreen()
    expect(view.queryByRole('button', { name: 'Import a statement instead' })).not.toBeOnTheScreen()
    expect(view.queryByText('Step 1 of 5')).not.toBeOnTheScreen()
    await press(view, 'Sign in again')
    expect(props.onSignInAgain).toHaveBeenCalledTimes(1)
  })

  it('says so when the browser does not open', async () => {
    const { view } = await setup({ onOpenUrl: jest.fn().mockResolvedValue(false) })
    await press(view, 'Open Enable Banking')
    expect(view.getByText("Couldn't open the browser. Go to enablebanking.com in your browser instead.")).toBeOnTheScreen()
  })

  it.each([
    ['ios', 'Switch between Safari and WonderMoney to copy each value'],
    ['android', 'return to that tab from your recent apps'],
  ])('on %s, says how to go back and forth with the Control Panel', async (os, hint) => {
    Object.defineProperty(Platform, 'OS', { value: os })
    const { view } = await setup({ initialStep: 'create_application' })
    expect(view.getByText(new RegExp(hint))).toBeOnTheScreen()
  })

  it.each([
    ['failed', "Couldn't load the values to enter in Enable Banking. Check your connection and try again.", true],
    ['missing', "This server didn't send the values to enter in Enable Banking. Try again, or ask the person who runs it.", true],
    ['loading', 'Loading the values to enter in Enable Banking…', false],
  ] as const)('says when the Control Panel values are %s', async (valuesStatus, message, retry) => {
    const { view, props } = await setup({ initialStep: 'create_application', values: [], valuesStatus })
    expect(view.getByText(message)).toBeOnTheScreen()
    if (retry) {
      await press(view, 'Retry')
      expect(props.onRetryValues).toHaveBeenCalledTimes(1)
    } else {
      expect(view.queryByRole('button', { name: 'Retry' })).not.toBeOnTheScreen()
    }
  })

  it('opens on signing in, and opens Enable Banking\'s sign-in page in the browser sheet', async () => {
    const { view, props } = await setup()
    expect(view.getByText('Step 1 of 5')).toBeOnTheScreen()
    // One line of why the person signs up with a third party at all.
    expect(view.getByText(/Banks only share data with registered apps/)).toBeOnTheScreen()
    expect(view.getByText('Sign in to Enable Banking')).toBeOnTheScreen()
    await press(view, 'Open Enable Banking')
    expect(props.onOpenUrl).toHaveBeenCalledWith('https://enablebanking.com/sign-in/')
  })

  it('walks forwards and back through the steps', async () => {
    const { view } = await setup({ certificatePem: CERTIFICATE })
    await press(view, 'Continue')
    expect(view.getByText('Step 2 of 5')).toBeOnTheScreen()
    await press(view, 'Continue')
    expect(view.getByText('Activate by linking accounts')).toBeOnTheScreen()
    await press(view, 'Back')
    expect(view.getByText('Create the application')).toBeOnTheScreen()
  })

  it('says why when the server\'s shared credential serves another household', async () => {
    const { view } = await setup({ sharedUnavailable: true })
    expect(view.getByText(/covers one household only/)).toBeOnTheScreen()
  })

  describe('create the application', () => {
    it('creates the certificate, without a code until the server asks for one', async () => {
      const { view, props } = await setup({ initialStep: 'create_application' })
      expect(view.queryByLabelText('Authenticator code')).not.toBeOnTheScreen()
      // Nothing to register yet, so nothing to continue to.
      expect(view.queryByRole('button', { name: 'Continue' })).not.toBeOnTheScreen()
      await press(view, 'Create certificate')
      expect(props.onCreateCertificate).toHaveBeenCalledWith(undefined)
    })

    it('sends the authenticator code once two-factor asked for it, and clears the field', async () => {
      const { view, props } = await setup({ initialStep: 'create_application', askForCode: true, failure: { reason: 'totp-required', revisit: null } })
      expect(view.getByText('Enter your authenticator code to continue.')).toBeOnTheScreen()
      await fireEvent.changeText(view.getByLabelText('Authenticator code'), '123 456')
      await press(view, 'Create certificate')
      expect(props.onCreateCertificate).toHaveBeenCalledWith('123456')
      expect(view.getByLabelText('Authenticator code').props.value).toBe('')
    })

    it('offers both copying and sharing the certificate, and says which works best on a phone', async () => {
      const { view, props } = await setup({ initialStep: 'create_application', certificatePem: CERTIFICATE })
      await press(view, 'Copy certificate')
      expect(props.onCopy).toHaveBeenCalledWith(CERTIFICATE)
      expect(view.getByText('Copied.')).toBeOnTheScreen()
      await press(view, 'Share certificate')
      expect(props.onShareCertificate).toHaveBeenCalledTimes(1)
      expect(view.getByText(/On a phone, copying works best/)).toBeOnTheScreen()
    })

    it('says so when the share sheet does not open', async () => {
      const { view } = await setup({ initialStep: 'create_application', certificatePem: CERTIFICATE, onShareCertificate: jest.fn().mockResolvedValue(false) })
      await press(view, 'Share certificate')
      expect(view.getByText("Couldn't open the share sheet. Copy the certificate instead.")).toBeOnTheScreen()
    })

    it('puts Production in a warning and gives every Control Panel value a copy button, named as the form names it', async () => {
      const { view, props } = await setup({ initialStep: 'create_application' })
      expect(view.getByText('Choose Production')).toBeOnTheScreen()
      expect(view.getByText(/open “API applications” and scroll to “Add a new application”/)).toBeOnTheScreen()
      expect(view.getByText(/paste the certificate into “Public certificate in PEM format”, then select “Register”/)).toBeOnTheScreen()
      for (const [label, value] of [
        ['Application name', 'WonderMoney'],
        ['Allowed redirect URLs', 'https://api.example.test/v1/banking/enable-banking/callback'],
        ['Application description', 'Personal use: reads my own bank accounts into WonderMoney.'],
        ['Email for data protection matters', 'person@example.test'],
        ['Privacy URL of the application', 'https://docs.example.test/privacy'],
        ['Terms URL of the application', 'https://docs.example.test/terms'],
      ]) {
        await press(view, `Copy ${label}`)
        expect(props.onCopy).toHaveBeenLastCalledWith(value)
      }
      expect(props.onCopy).toHaveBeenCalledTimes(6)
      expect(view.getByText('Your own email: the application is yours.')).toBeOnTheScreen()
      await press(view, 'Open Control Panel')
      expect(props.onOpenUrl).toHaveBeenCalledWith('https://enablebanking.com/cp/applications')
    })

    it('keeps a tick on every value copied on the step, so what is left shows, until the person leaves it', async () => {
      const { view } = await setup({ initialStep: 'create_application', certificatePem: CERTIFICATE })
      expect(view.queryByText('Copied.')).not.toBeOnTheScreen()
      await press(view, 'Copy Application name')
      await press(view, 'Copy Allowed redirect URLs')
      await press(view, 'Copy certificate')
      expect(view.getAllByText('Copied.')).toHaveLength(3)
      await press(view, 'Continue')
      await press(view, 'Back')
      expect(view.queryByText('Copied.')).not.toBeOnTheScreen()
    })

    it('says when a value could not be copied, on its row, and keeps the values already copied', async () => {
      const onCopy = jest.fn().mockResolvedValueOnce(true).mockResolvedValueOnce(false)
      const { view } = await setup({ initialStep: 'create_application', onCopy })
      await press(view, 'Copy Application name')
      await press(view, 'Copy Allowed redirect URLs')
      expect(view.getByText("Couldn't copy. Press and hold the value to copy it instead.")).toBeOnTheScreen()
      expect(view.getAllByText('Copied.')).toHaveLength(1)
    })

    it('with a certificate waiting that the server cannot show again, lets the person continue or replace it, once confirmed', async () => {
      const { alert, last } = spyOnAlerts()
      const { view, props } = await setup({ initialStep: 'create_application', pendingExpiresAt: '2026-12-03T10:00:00.000Z' })
      expect(view.getByText(/A certificate is waiting until/)).toBeOnTheScreen()
      expect(view.getByRole('button', { name: 'Continue' })).toBeOnTheScreen()
      await press(view, 'Create a new certificate')
      expect(alert).toHaveBeenCalledTimes(1)
      expect(props.onCreateCertificate).not.toHaveBeenCalled()
      await act(async () => { last().buttons.find((button) => button.style === 'destructive')?.onPress?.() })
      expect(props.onCreateCertificate).toHaveBeenCalledWith(undefined)
      alert.mockRestore()
    })

    it('coming back with a certificate waiting, offers the same one to copy or share again, not a new one', async () => {
      const { view, props } = await setup({ initialStep: 'create_application', certificatePem: CERTIFICATE, pendingExpiresAt: '2026-12-03T10:00:00.000Z' })
      await press(view, 'Copy certificate')
      expect(props.onCopy).toHaveBeenCalledWith(CERTIFICATE)
      await press(view, 'Share certificate')
      expect(props.onShareCertificate).toHaveBeenCalledTimes(1)
      expect(view.getByText(/This certificate waits for its application ID until/)).toBeOnTheScreen()
      expect(view.queryByRole('button', { name: 'Create certificate' })).not.toBeOnTheScreen()
      expect(view.getByRole('button', { name: 'Continue' })).toBeOnTheScreen()
    })

    it('replaces a waiting certificate only after a confirmation that says the uploaded one stops working', async () => {
      const { alert, last } = spyOnAlerts()
      const { view, props } = await setup({ initialStep: 'create_application', certificatePem: CERTIFICATE, pendingExpiresAt: '2026-12-03T10:00:00.000Z', askForCode: true })

      await press(view, 'Create a new certificate')
      expect(last().message).toMatch(/already uploaded to Enable Banking will stop working/)
      await act(async () => { last().buttons.find((button) => button.style === 'cancel')?.onPress?.() })
      expect(props.onCreateCertificate).not.toHaveBeenCalled()

      await fireEvent.changeText(view.getByLabelText('Authenticator code'), '654321')
      await press(view, 'Create a new certificate')
      await act(async () => { last().buttons.find((button) => button.style === 'destructive')?.onPress?.() })
      expect(props.onCreateCertificate).toHaveBeenCalledWith('654321')
      expect(alert).toHaveBeenCalledTimes(2)
      alert.mockRestore()
    })
  })

  it('tells the person to activate by linking accounts, not to request activation', async () => {
    const { view, props } = await setup({ initialStep: 'activate' })
    expect(view.getByText(/choose “Activate by linking accounts”/)).toBeOnTheScreen()
    expect(view.getByText(/Not “Request activation”/)).toBeOnTheScreen()
    await press(view, 'Open Control Panel')
    expect(props.onOpenUrl).toHaveBeenCalledWith('https://enablebanking.com/cp/applications')
  })

  describe('paste the application ID', () => {
    it('takes the ID out of the text a paste brings along', async () => {
      const { view, props } = await setup({ initialStep: 'application_id', onReadClipboard: jest.fn().mockResolvedValue('Application ID\n6b1b3c2a-4e9d-4f2a-9c1b-1234567890ab  Copy') })
      await press(view, 'Paste')
      expect(view.getByLabelText('Application ID').props.value).toBe('6b1b3c2a-4e9d-4f2a-9c1b-1234567890ab')
      await press(view, 'Activate')
      expect(props.onActivate).toHaveBeenCalledWith('6b1b3c2a-4e9d-4f2a-9c1b-1234567890ab', undefined)
    })

    it('identifies a certificate in place of the ID without filling or submitting it', async () => {
      const { view, props } = await setup({ initialStep: 'application_id', onReadClipboard: jest.fn().mockResolvedValue(CERTIFICATE) })
      await press(view, 'Paste')
      expect(view.getByText(/key or certificate/)).toBeOnTheScreen()
      expect(view.getByLabelText('Application ID').props.value).toBe('')
      expect(props.onActivate).not.toHaveBeenCalled()
    })

    it('says plainly when there is no application ID, and sends nothing', async () => {
      const { view, props } = await setup({ initialStep: 'application_id', onReadClipboard: jest.fn().mockResolvedValue('My WonderMoney app') })
      await press(view, 'Paste')
      expect(view.getByText(/doesn't look like an application ID/)).toBeOnTheScreen()

      await fireEvent.changeText(view.getByLabelText('Application ID'), '6b1b3c2a-4e9d')
      await press(view, 'Activate')
      expect(view.getByText(/doesn't look like an application ID/)).toBeOnTheScreen()
      expect(props.onActivate).not.toHaveBeenCalled()
    })

    it('pastes from the clipboard and activates with the trimmed ID', async () => {
      const { view, props } = await setup({ initialStep: 'application_id', onReadClipboard: jest.fn().mockResolvedValue(' 6b1b3c2a-4e9d-4f2a-9c1b-1234567890ab\n') })
      expect(view.getByRole('button', { name: 'Activate' })).toBeDisabled()
      await press(view, 'Paste')
      expect(view.getByLabelText('Application ID').props.value).toBe('6b1b3c2a-4e9d-4f2a-9c1b-1234567890ab')
      await press(view, 'Activate')
      expect(props.onActivate).toHaveBeenCalledWith('6b1b3c2a-4e9d-4f2a-9c1b-1234567890ab', undefined)
    })

    it('says so when the clipboard has nothing to paste', async () => {
      const { view } = await setup({ initialStep: 'application_id' })
      await press(view, 'Paste')
      expect(view.getByText('The clipboard has no text to paste.')).toBeOnTheScreen()
    })

    it('shows until when the certificate waits', async () => {
      const { view } = await setup({ initialStep: 'application_id', pendingExpiresAt: '2026-12-03T10:00:00.000Z' })
      expect(view.getByText(/The certificate waits for its application ID until/)).toBeOnTheScreen()
    })
  })

  describe('errors', () => {
    it.each([
      ['sandbox', "This is a Sandbox application, which can't reach a real bank. Register a new application with Environment set to Production.", 'Go to step 2: Create the application'],
      ['not-activated', "This application isn't activated yet. Choose “Activate by linking accounts” and link one of your own bank accounts, then try again.", 'Go to step 3: Activate by linking accounts'],
      ['pending-missing', 'This certificate expired or was replaced. Create a new certificate and register it again.', 'Go to step 2: Create the application'],
    ] as const)('%s has its own message and leads back to the step to redo', async (reason, message, revisitLabel) => {
      const revisit = reason === 'not-activated' ? 'activate' : 'create_application'
      const { view } = await setup({ initialStep: 'application_id', failure: { reason, revisit } })
      expect(view.getByText(message)).toBeOnTheScreen()
      await press(view, revisitLabel)
      expect(view.getByTestId(`enable-banking-setup-${revisit}`)).toBeOnTheScreen()
    })

    it.each([
      ['totp-required', 'Enter your authenticator code to continue.'],
      ['invalid-totp', "That authenticator code isn't valid. Enter the current one."],
      ['rate-limited', 'Too many attempts. Wait a few minutes and try again.'],
      ['demo', 'This action is unavailable in demo mode.'],
      ['network', 'Check your connection and try again.'],
      ['unavailable', "Enable Banking or this server couldn't be reached. Try again in a moment."],
      ['general', 'Something went wrong. Please try again.'],
    ] as const)('%s is fixed on this step, with its own message', async (reason, message) => {
      const { view } = await setup({ initialStep: 'application_id', failure: { reason, revisit: null } })
      expect(view.getByText(message)).toBeOnTheScreen()
      expect(view.queryByRole('button', { name: /^Go to step/ })).not.toBeOnTheScreen()
    })

    it('offers to sign in again when the session is too old for this', async () => {
      const failure: EnableBankingSetupFailure = { reason: 'session-not-fresh', revisit: null }
      const { view, props } = await setup({ initialStep: 'create_application', failure })
      expect(view.getByText('For your security, sign in again before setting up your key.')).toBeOnTheScreen()
      await press(view, 'Sign in again')
      expect(props.onSignInAgain).toHaveBeenCalledTimes(1)
    })

    it('keeps an unknown application on the application-ID step, with the ID, what to check and the same certificate', async () => {
      const { view, props, update } = await setup({ initialStep: 'application_id', certificatePem: CERTIFICATE })
      await fireEvent.changeText(view.getByLabelText('Application ID'), '6b1b3c2a-4e9d-4f2a-9c1b-1234567890ab')
      await update({ failure: { reason: 'application-not-found', revisit: null } })

      expect(view.getByTestId('enable-banking-setup-application_id')).toBeOnTheScreen()
      expect(view.getByLabelText('Application ID').props.value).toBe('6b1b3c2a-4e9d-4f2a-9c1b-1234567890ab')
      expect(view.getByText(/doesn't recognise this application ID with this certificate/)).toBeOnTheScreen()
      expect(view.getByText(/copied from the right application/)).toBeOnTheScreen()
      expect(view.getByText(/Copy or share it again below/)).toBeOnTheScreen()
      expect(view.getByText(/downloaded a \.pem file/)).toBeOnTheScreen()
      await press(view, 'Copy certificate')
      expect(props.onCopy).toHaveBeenCalledWith(CERTIFICATE)
      expect(view.queryByRole('button', { name: /^Go to step/ })).not.toBeOnTheScreen()
      expect(view.queryByRole('button', { name: /new certificate/ })).not.toBeOnTheScreen()
    })

    it('offers no certificate to copy again for an unknown application when the server keeps none', async () => {
      const { view, update } = await setup({ initialStep: 'application_id' })
      await update({ failure: { reason: 'application-not-found', revisit: null } })
      expect(view.getByText(/the one from this setup/)).toBeOnTheScreen()
      expect(view.queryByText(/again below/)).not.toBeOnTheScreen()
      expect(view.queryByRole('button', { name: 'Copy certificate' })).not.toBeOnTheScreen()
      expect(view.getByText(/downloaded a \.pem file/)).toBeOnTheScreen()
    })

    it('moves a refusal to the activate step with its usual causes, and keeps the ID for the retry', async () => {
      const { view, update } = await setup({ initialStep: 'application_id', certificatePem: CERTIFICATE })
      await fireEvent.changeText(view.getByLabelText('Application ID'), '6b1b3c2a-4e9d-4f2a-9c1b-1234567890ab')
      await update({ failure: { reason: 'refused', revisit: null } })

      expect(view.getByTestId('enable-banking-setup-activate')).toBeOnTheScreen()
      expect(view.getByText(/refused this application/)).toBeOnTheScreen()
      expect(view.getByText(/isn't finished yet/)).toBeOnTheScreen()
      expect(view.getByText(/“Request activation” was chosen/)).toBeOnTheScreen()
      expect(view.getByText(/still in progress at the bank/)).toBeOnTheScreen()
      expect(view.queryByRole('button', { name: /^Go to step/ })).not.toBeOnTheScreen()

      await press(view, 'Review ID')
      expect(view.getByLabelText('Application ID').props.value).toBe('6b1b3c2a-4e9d-4f2a-9c1b-1234567890ab')
    })

    it('does not offer to go to the step the person is already on', async () => {
      const { view } = await setup({ initialStep: 'create_application', failure: { reason: 'sandbox', revisit: 'create_application' } })
      expect(view.queryByRole('button', { name: /^Go to step/ })).not.toBeOnTheScreen()
    })
  })
})

describe('manual setup escape', () => {
  it.each(['sign_in', 'create_application', 'activate', 'application_id'] as const)(
    'is reachable from %s without changing the credential',
    async (initialStep) => {
      const onChooseManual = jest.fn()
      const { view, props } = await setup({ initialStep, onChooseManual, certificatePem: CERTIFICATE, pendingExpiresAt: '2026-12-03T10:00:00.000Z' })
      expect(view.getByText(/A saved certificate stays available until its expiry/)).toBeOnTheScreen()
      await press(view, 'Add an account manually instead')
      expect(onChooseManual).toHaveBeenCalledTimes(1)
      expect(props.onCreateCertificate).not.toHaveBeenCalled()
      expect(props.onActivate).not.toHaveBeenCalled()
    },
  )

  it('is hidden for a household viewer', async () => {
    const viewer = await setup({ gate: 'read-only', onChooseManual: jest.fn() })
    expect(viewer.view.queryByRole('button', { name: 'Add an account manually instead' })).not.toBeOnTheScreen()
  })

  it('offers a statement import only when the server takes files, and never to a viewer', async () => {
    const onChooseImport = jest.fn()
    const { view } = await setup({ initialStep: 'create_application', onChooseManual: jest.fn(), onChooseImport })
    await press(view, 'Import a statement instead')
    expect(onChooseImport).toHaveBeenCalledTimes(1)
    await view.unmount()
    const noFiles = await setup({ onChooseManual: jest.fn() })
    expect(noFiles.view.queryByRole('button', { name: 'Import a statement instead' })).not.toBeOnTheScreen()
    await noFiles.view.unmount()
    const viewer = await setup({ gate: 'read-only', onChooseManual: jest.fn(), onChooseImport })
    expect(viewer.view.queryByRole('button', { name: 'Import a statement instead' })).not.toBeOnTheScreen()
  })

  it('waits for a credential mutation before allowing navigation away', async () => {
    const { view } = await setup({ activating: true, onChooseManual: jest.fn() })
    expect(view.getByRole('button', { name: 'Add an account manually instead' })).toBeDisabled()
  })
})

const EVERY_STEP = ['sign_in', 'create_application', 'activate', 'application_id'] as const
const EMAIL_ACTION = 'Email me a link to finish on a computer'
const SHARE_ACTION = 'Finish on a computer'

describe('Email me a link', () => {
  const emailTo = (onEmail: jest.Mock, onShare = jest.fn().mockResolvedValue(true)) => ({ onEmail, onShare })
  const sent = () => jest.fn().mockResolvedValue({ status: 'sent', emailAddress: 'person@example.test' })

  it.each([
    ['sign_in', 'Continue'], ['create_application', 'Create certificate'], ['activate', 'Continue'], ['application_id', 'Activate'],
  ] as const)("is offered on the %s step beside its own action, which stays", async (step, own) => {
    const { view } = await setup({ initialStep: step, handoff: emailTo(sent()) })
    expect(view.getByRole('button', { name: EMAIL_ACTION })).toBeOnTheScreen()
    expect(view.getByRole('button', { name: own })).toBeOnTheScreen()
    expect(view.getByText("Only if you'd like to: every step works on this phone.")).toBeOnTheScreen()
    expect(view.queryByRole('button', { name: SHARE_ACTION })).not.toBeOnTheScreen()
  })

  it.each(EVERY_STEP)('sends one email for the %s step on one tap, and names the address it went to', async (step) => {
    const onEmail = sent()
    const { view } = await setup({ initialStep: step, handoff: emailTo(onEmail) })
    await press(view, EMAIL_ACTION)
    expect(onEmail).toHaveBeenCalledTimes(1)
    expect(onEmail).toHaveBeenCalledWith(step)
    expect(view.getByText(/^Sent to person@example\.test\./)).toBeOnTheScreen()
    expect(view.getByTestId(`enable-banking-setup-${step}`)).toBeOnTheScreen()
  })

  it('sends one email for a double tap', async () => {
    let finish: (value: unknown) => void = () => undefined
    const onEmail = jest.fn(() => new Promise((resolve) => { finish = resolve }))
    const { view } = await setup({ handoff: emailTo(onEmail) })
    const button = view.getByRole('button', { name: EMAIL_ACTION })
    await act(async () => {
      await fireEvent.press(button)
      await fireEvent.press(button)
    })
    expect(onEmail).toHaveBeenCalledTimes(1)
    expect(view.getByRole('button', { name: EMAIL_ACTION })).toBeDisabled()
    await act(async () => { finish({ status: 'sent', emailAddress: 'person@example.test' }) })
    expect(view.getByRole('button', { name: EMAIL_ACTION })).toBeEnabled()
  })

  it.each([
    ['failed', "Couldn't send the email. Try again, share the link instead, or carry on here."],
    ['rate-limited', "You've asked for this email several times. Try again later, share the link instead, or carry on here."],
  ] as const)('says so when the send is %s, and never that it was sent', async (status, message) => {
    const { view } = await setup({ handoff: emailTo(jest.fn().mockResolvedValue({ status })) })
    await press(view, EMAIL_ACTION)
    expect(view.getByRole('alert')).toHaveTextContent(message)
    expect(view.queryByText(/^Sent to/)).not.toBeOnTheScreen()
  })

  it.each(['failed', 'rate-limited'] as const)('offers the share sheet too when the send is %s, and keeps what was said', async (status) => {
    const onShare = jest.fn().mockResolvedValue(true)
    const { view } = await setup({ initialStep: 'activate', handoff: emailTo(jest.fn().mockResolvedValue({ status }), onShare) })
    expect(view.queryByRole('button', { name: 'Share the link instead' })).not.toBeOnTheScreen()
    await press(view, EMAIL_ACTION)
    await press(view, 'Share the link instead')
    expect(onShare).toHaveBeenCalledWith('activate')
    expect(view.getByRole('alert')).toBeOnTheScreen()
    expect(view.getByRole('button', { name: EMAIL_ACTION })).toBeEnabled()
  })

  it('says so when neither the email nor the share sheet worked, with both still there, and drops the share once an email goes', async () => {
    const onEmail = jest.fn().mockResolvedValueOnce({ status: 'failed' }).mockResolvedValueOnce({ status: 'sent', emailAddress: 'person@example.test' })
    const { view } = await setup({ handoff: emailTo(onEmail, jest.fn().mockResolvedValue(false)) })
    await press(view, EMAIL_ACTION)
    await press(view, 'Share the link instead')
    expect(view.getByRole('alert')).toHaveTextContent(/Couldn't open the share sheet/)
    expect(view.getByRole('button', { name: 'Share the link instead' })).toBeOnTheScreen()
    await press(view, EMAIL_ACTION)
    expect(view.getByText(/^Sent to/)).toBeOnTheScreen()
    expect(view.queryByRole('button', { name: 'Share the link instead' })).not.toBeOnTheScreen()
  })

  it('keeps the application ID and the code typed on the step, whether or not the email went', async () => {
    const onEmail = jest.fn().mockResolvedValueOnce({ status: 'failed' }).mockResolvedValueOnce({ status: 'sent', emailAddress: 'person@example.test' })
    const { view, props } = await setup({ initialStep: 'application_id', certificatePem: CERTIFICATE, askForCode: true, handoff: emailTo(onEmail) })
    const id = '6b1b3c2a-4e9d-4f2a-9c1b-1234567890ab'
    await act(async () => {
      await fireEvent.changeText(view.getByTestId('enable-banking-application-id'), id)
      await fireEvent.changeText(view.getByLabelText('Authenticator code'), '123456')
    })
    await press(view, EMAIL_ACTION)
    await press(view, EMAIL_ACTION)

    expect(view.getByTestId('enable-banking-setup-application_id')).toBeOnTheScreen()
    expect(view.getByTestId('enable-banking-application-id').props.value).toBe(id)
    await press(view, 'Activate')
    expect(props.onActivate).toHaveBeenCalledWith(id, '123456')
  })

  it('leaves the confirmation on the step it was asked on', async () => {
    const { view } = await setup({ handoff: emailTo(sent()) })
    await press(view, EMAIL_ACTION)
    await press(view, 'Continue')
    expect(view.getByTestId('enable-banking-setup-create_application')).toBeOnTheScreen()
    expect(view.queryByText(/^Sent to/)).not.toBeOnTheScreen()
  })

  it.each(['read-only', 'sign-in-again'] as const)('is not offered behind the %s notice', async (gate) => {
    const { view } = await setup({ gate, handoff: emailTo(sent()) })
    expect(view.queryByRole('button', { name: EMAIL_ACTION })).not.toBeOnTheScreen()
  })
})

describe('Finish on a computer', () => {
  it.each(EVERY_STEP)('sends the link to the %s step to the share sheet', async (step) => {
    const onShare = jest.fn().mockResolvedValue(true)
    const { view } = await setup({ initialStep: step, certificatePem: CERTIFICATE, handoff: { onShare } })
    await press(view, SHARE_ACTION)
    expect(onShare).toHaveBeenCalledWith(step)
    expect(view.queryByRole('alert')).not.toBeOnTheScreen()
    expect(view.queryByRole('button', { name: EMAIL_ACTION })).not.toBeOnTheScreen()
  })

  it.each(EVERY_STEP)('is not offered on the %s step when the server does not report its web address, nor the email', async (initialStep) => {
    const { view } = await setup({ initialStep, handoff: null })
    expect(view.queryByRole('button', { name: SHARE_ACTION })).not.toBeOnTheScreen()
    expect(view.queryByRole('button', { name: EMAIL_ACTION })).not.toBeOnTheScreen()
  })

  it('says so on the step when the share sheet does not open', async () => {
    const { view } = await setup({ initialStep: 'activate', handoff: { onShare: jest.fn().mockResolvedValue(false) } })
    await press(view, SHARE_ACTION)
    expect(view.getByRole('alert')).toHaveTextContent(/Couldn't open the share sheet\. You can carry on here/)
  })
})

describe('a key Enable Banking made', () => {
  const ID = '6b1b3c2a-4e9d-4f2a-9c1b-1234567890ab'
  const OTHER_ID = '7c2c4d3b-5fae-4a3b-8d2c-234567890abc'
  // Built here so that no private key block stands in the source.
  const KEY = ['-----BEGIN', 'PRIVATE KEY-----\nfixture\n-----END', 'PRIVATE KEY-----'].join(' ')
  const ownKey = (overrides: Partial<EnableBankingSetupScreenProps['ownKey']> = {}) => ({
    saving: false,
    failure: null,
    onPickFile: jest.fn().mockResolvedValue({ status: 'picked', name: `${ID}.pem`, text: `${KEY}\n` }),
    onClose: jest.fn(),
    onSave: jest.fn(),
    ...overrides,
  })

  it('fills in the key and the application ID from the chosen file, and saves both', async () => {
    const own = ownKey()
    const { view } = await setup({ initialStep: 'create_application', ownKey: own })
    await press(view, 'I already have a key')
    expect(view.getByTestId('enable-banking-setup-own_key')).toBeOnTheScreen()
    expect(view.getByRole('button', { name: 'Test & Save' })).toBeDisabled()

    await press(view, 'Choose the .pem file')
    expect(view.getByLabelText('Application ID').props.value).toBe(ID)
    await press(view, 'Test & Save')
    expect(own.onSave).toHaveBeenCalledWith(ID, KEY, undefined)
  })

  it('opens from the unknown-application explanation with the ID already entered, and takes a pasted key', async () => {
    const own = ownKey()
    const { view, update } = await setup({ initialStep: 'application_id', certificatePem: CERTIFICATE, ownKey: own })
    await fireEvent.changeText(view.getByLabelText('Application ID'), ID)
    await update({ failure: { reason: 'application-not-found', revisit: null }, ownKey: own })
    await press(view, 'I already have a key')

    expect(view.getByLabelText('Application ID').props.value).toBe(ID)
    await fireEvent.changeText(view.getByLabelText('Private key'), KEY)
    await press(view, 'Test & Save')
    expect(own.onSave).toHaveBeenCalledWith(ID, KEY, undefined)
  })

  it('keeps an incomplete pasted key local, then accepts the complete PKCS#1 file', async () => {
    const own = ownKey()
    const { view } = await setup({ initialStep: 'create_application', ownKey: own })
    await press(view, 'I already have a key')
    await fireEvent.changeText(view.getByLabelText('Application ID'), ID)
    const rsa = KEY.replaceAll('PRIVATE KEY', 'RSA PRIVATE KEY')
    await fireEvent.changeText(view.getByLabelText('Private key'), rsa.split('-----END')[0])
    await press(view, 'Test & Save')
    expect(view.getByText(/BEGIN and END/)).toBeOnTheScreen()
    expect(own.onSave).not.toHaveBeenCalled()
    await fireEvent.changeText(view.getByLabelText('Private key'), rsa)
    await press(view, 'Test & Save')
    expect(own.onSave).toHaveBeenCalledWith(ID, rsa, undefined)
  })

  it('keeps the application ID when the file is not named after one', async () => {
    const own = ownKey({ onPickFile: jest.fn().mockResolvedValue({ status: 'picked', name: 'key.pem', text: KEY }) })
    const { view } = await setup({ initialStep: 'create_application', ownKey: own })
    await press(view, 'I already have a key')
    await fireEvent.changeText(view.getByLabelText('Application ID'), OTHER_ID)
    await press(view, 'Choose the .pem file')
    expect(view.getByLabelText('Application ID').props.value).toBe(OTHER_ID)
  })

  it.each([
    ['a certificate', { status: 'picked', name: `${ID}.pem`, text: CERTIFICATE }, /doesn't look like a private key/],
    ['a file it cannot read', { status: 'failed' }, /Couldn't read that file/],
  ])('says so for %s, and fills in nothing', async (_case, picked, message) => {
    const own = ownKey({ onPickFile: jest.fn().mockResolvedValue(picked) })
    const { view } = await setup({ initialStep: 'create_application', ownKey: own })
    await press(view, 'I already have a key')
    await press(view, 'Choose the .pem file')
    expect(view.getByText(message)).toBeOnTheScreen()
    expect(view.getByLabelText('Private key').props.value).toBe('')
    expect(view.getByLabelText('Application ID').props.value).toBe('')
  })

  it('explains a refusal in the form, keeps what was entered, and sends the authenticator code once', async () => {
    const own = ownKey()
    const { view, update } = await setup({ initialStep: 'create_application', ownKey: own })
    await press(view, 'I already have a key')
    await press(view, 'Choose the .pem file')
    await press(view, 'Test & Save')

    await update({ ownKey: { ...own, failure: { reason: 'application-not-found', revisit: null } } })
    expect(view.getByTestId('enable-banking-setup-own_key')).toBeOnTheScreen()
    expect(view.getByText(/doesn't recognise this application ID with this key/)).toBeOnTheScreen()

    await update({ askForCode: true, ownKey: { ...own, failure: { reason: 'totp-required', revisit: null } } })
    expect(view.getByText('Enter your authenticator code to continue.')).toBeOnTheScreen()
    await fireEvent.changeText(view.getByLabelText('Authenticator code'), '123456')
    await press(view, 'Test & Save')
    expect(own.onSave).toHaveBeenLastCalledWith(ID, KEY, '123456')
    expect(view.getByLabelText('Authenticator code').props.value).toBe('')
  })

  it('goes back to the step it was opened from, and forgets the key', async () => {
    const own = ownKey()
    const { view } = await setup({ initialStep: 'create_application', ownKey: own })
    await press(view, 'I already have a key')
    await press(view, 'Choose the .pem file')
    await press(view, 'Back')
    expect(own.onClose).toHaveBeenCalledTimes(1)
    expect(view.getByTestId('enable-banking-setup-create_application')).toBeOnTheScreen()
    await press(view, 'I already have a key')
    expect(view.getByLabelText('Private key').props.value).toBe('')
  })
})
