import { act, fireEvent, render } from '@testing-library/react-native'

import { ApiError } from '@/lib/api/errors'
import { captureAnalyticsEvent } from '@/lib/telemetry/analytics'

import { ConnectBankRoute } from '../connect-bank-route'

jest.mock('@/lib/telemetry/analytics', () => ({ captureAnalyticsEvent: jest.fn() }))
const captured = jest.mocked(captureAnalyticsEvent)

const mockReplace = jest.fn()
const mockBack = jest.fn()
const mockCanGoBack = jest.fn().mockReturnValue(true)
const mockRefetch = jest.fn()
const mockMutate = jest.fn()
const mockOpenAuthSessionAsync = jest.fn().mockResolvedValue({ type: 'dismiss' })
let mockInstitutionsState: {
  data?: unknown
  isAccessTransition: boolean
  isInitialFailure: boolean
  error: unknown
} = { data: [{ id: '1', name: 'Revolut', logo: 'https://logo' }], isAccessTransition: false, isInitialFailure: false, error: null }
let mockCredential: { status: string; sharedUnavailable?: boolean; source?: string; banksLinked?: number } = { status: 'ready' }
const mockOpenControlPanel = jest.fn().mockResolvedValue(true)
const mockInstitutionsOptions: unknown[] = []
let mockStartPending = false
let mockStartVariables: { bankId: string; reconnectConnectionId: null | number } | undefined
let mockSearchParams: { onboarding?: string; entry?: string } = {}
const mockCompleteOnboarding = jest.fn()
let mockFileStorage = true
let mockProfile = { demo: false, reviewScope: 'first' }
let mockProvider = true
let mockFocused = true
let mockHasWritableAccount = false

jest.mock('expo-router', () => ({
  useIsFocused: () => mockFocused,
  usePreventRemove: () => jest.fn(),
  useLocalSearchParams: () => mockSearchParams,
  useRouter: () => ({ replace: mockReplace, back: mockBack, canGoBack: mockCanGoBack }),
}))
jest.mock('expo-web-browser', () => ({
  openAuthSessionAsync: (...args: unknown[]) => mockOpenAuthSessionAsync(...args),
}))
jest.mock('../use-bank-institutions', () => ({
  useBankInstitutions: (options: unknown) => {
    mockInstitutionsOptions.push(options)
    return { ...mockInstitutionsState, refetch: mockRefetch }
  },
}))
jest.mock('../enable-banking-setup-device', () => ({ openControlPanel: (url: string) => mockOpenControlPanel(url) }))
jest.mock('../use-bank-link-credential', () => ({ useBankLinkCredential: () => mockCredential }))
jest.mock('../use-start-bank-connection', () => ({
  useStartBankConnection: () => ({ isPending: mockStartPending, variables: mockStartVariables, mutate: mockMutate }),
  classifyStartBankConnectionFailure: (error: unknown) => (error as { code?: string } | null)?.code ?? 'general',
}))
jest.mock('@/features/self/use-self-resource', () => ({ useProfile: () => ({ isSuccess: true, data: { profile: mockProfile } }) }))
jest.mock('@/lib/server/use-instance', () => ({
  useConfirmedFeature: (select: (features: object) => boolean) => select({
    fileStorage: mockFileStorage, bankSyncProviders: mockProvider ? ['enable_banking'] : ['simplefin'],
  }),
}))
jest.mock('@/features/onboarding/use-has-writable-account', () => ({ useHasWritableAccount: () => mockHasWritableAccount }))
jest.mock('@/features/onboarding/use-complete-onboarding', () => ({
  useCompleteOnboarding: () => ({ mutateAsync: mockCompleteOnboarding }),
}))
jest.mock('../enable-banking-setup-route', () => ({
  EnableBankingSetupRoute: (props: { sharedUnavailable: boolean; returnHref: string; onChooseManual: () => void; onChooseImport?: () => void; onStepShown: (step: string | null) => void; onActivated: () => void }) => {
    const Native = jest.requireActual<typeof import('react-native')>('react-native')
    return (
      <>
        <Native.Text testID="setup">setup</Native.Text>
        <Native.Text testID="sharedUnavailable">{String(props.sharedUnavailable)}</Native.Text>
        <Native.Text testID="returnHref">{props.returnHref}</Native.Text>
        <Native.Pressable accessibilityRole="button" accessibilityLabel="Sign in again shown" onPress={() => props.onStepShown(null)}><Native.Text>-</Native.Text></Native.Pressable>
        <Native.Pressable accessibilityRole="button" accessibilityLabel="Step sign_in shown" onPress={() => props.onStepShown('sign_in')}><Native.Text>-</Native.Text></Native.Pressable>
        <Native.Pressable accessibilityRole="button" accessibilityLabel="Step activate shown" onPress={() => props.onStepShown('activate')}><Native.Text>-</Native.Text></Native.Pressable>
        <Native.Pressable accessibilityRole="button" accessibilityLabel="Activated" onPress={props.onActivated}><Native.Text>Activated</Native.Text></Native.Pressable>
        <Native.Pressable accessibilityRole="button" accessibilityLabel="Add manually" onPress={props.onChooseManual}><Native.Text>Add manually</Native.Text></Native.Pressable>
        {props.onChooseImport ? <Native.Pressable accessibilityRole="button" accessibilityLabel="Import instead" onPress={props.onChooseImport}><Native.Text>Import instead</Native.Text></Native.Pressable> : null}
      </>
    )
  },
}))
jest.mock('../connect-bank-screen', () => ({
  ConnectBankScreen: (props: {
    state: { status: string; rows?: { id: string; name: string }[]; sharedUnavailable?: boolean }
    pendingBankId?: string | null
    measureInactive: boolean
    startFailure: string | null
    keyActivated?: boolean
    guidance?: string | null
    openFailed?: boolean
    onOpenEnableBanking?: () => void
    onBack: () => void
    onRetry: () => void
    onSelectBank: (row: { id: string; name: string; logo: string }) => void
  }) => {
    const Native = jest.requireActual<typeof import('react-native')>('react-native')
    return (
      <>
        <Native.Text testID="measure">{String(props.measureInactive)}</Native.Text>
        <Native.Text testID="state">{props.state.status}</Native.Text>
        <Native.Text testID="sharedUnavailable">{String(props.state.sharedUnavailable ?? '')}</Native.Text>
        <Native.Text testID="pendingBankId">{props.pendingBankId ?? 'none'}</Native.Text>
        <Native.Text testID="startFailure">{props.startFailure ?? ''}</Native.Text>
        <Native.Text testID="keyActivated">{String(props.keyActivated ?? false)}</Native.Text>
        <Native.Text testID="guidance">{props.guidance ?? 'none'}</Native.Text>
        <Native.Text testID="openFailed">{String(props.openFailed ?? false)}</Native.Text>
        <Native.Pressable accessibilityRole="button" accessibilityLabel="Open Enable Banking" onPress={props.onOpenEnableBanking}><Native.Text>Open</Native.Text></Native.Pressable>
        <Native.Pressable accessibilityRole="button" accessibilityLabel="Back" onPress={props.onBack}><Native.Text>Back</Native.Text></Native.Pressable>
        <Native.Pressable accessibilityRole="button" accessibilityLabel="Retry" onPress={props.onRetry}><Native.Text>Retry</Native.Text></Native.Pressable>
        <Native.Pressable accessibilityRole="button" accessibilityLabel="Select" onPress={() => props.onSelectBank({ id: '1', name: 'Revolut', logo: 'https://logo' })}><Native.Text>Select</Native.Text></Native.Pressable>
      </>
    )
  },
}))

describe('ConnectBankRoute', () => {
  beforeEach(() => {
    mockReplace.mockClear(); mockBack.mockClear(); mockCanGoBack.mockReset().mockReturnValue(true)
    mockRefetch.mockClear(); mockMutate.mockReset(); mockOpenAuthSessionAsync.mockReset().mockResolvedValue({ type: 'dismiss' })
    mockInstitutionsState = { data: [{ id: '1', name: 'Revolut', logo: 'https://logo' }], isAccessTransition: false, isInitialFailure: false, error: null }
    mockStartPending = false; mockStartVariables = undefined
    mockCredential = { status: 'ready' }; mockInstitutionsOptions.length = 0
    mockSearchParams = {}; mockCompleteOnboarding.mockReset()
    mockProfile = { demo: false, reviewScope: 'first' }
    mockProvider = mockFocused = true
    mockFileStorage = true; mockHasWritableAccount = false; mockReplace.mockClear()
    captured.mockClear()
  })

  it('cannot measure an earlier start refusal under a different membership', async () => {
    mockMutate.mockImplementation((_input, { onError }) => onError({ code: 'application-inactive' }))
    const view = await render(<ConnectBankRoute />)
    await fireEvent.press(view.getByRole('button', { name: 'Select' }))
    expect(view.getByTestId('startFailure')).toHaveTextContent('application-inactive')
    expect(view.getByTestId('measure')).toHaveTextContent('true')
    mockProfile = { demo: false, reviewScope: 'second' }
    await view.rerender(<ConnectBankRoute />)
    expect(view.getByTestId('measure')).toHaveTextContent('false')
  })

  it('requires focus, a non-demo writer and confirmed Enable Banking to measure inactive notices', async () => {
    const view = await render(<ConnectBankRoute />)
    expect(view.getByTestId('measure')).toHaveTextContent('true')
    for (const reason of ['provider', 'demo', 'membership', 'focus']) {
      mockProfile = { demo: reason === 'demo', reviewScope: reason === 'membership' ? '' : 'first' }
      mockProvider = reason !== 'provider'
      mockFocused = reason !== 'focus'
      await view.rerender(<ConnectBankRoute />)
      expect(view.getByTestId('measure')).toHaveTextContent('false')
    }
  })

  it.each([
    [{ status: 'ready', source: 'own', banksLinked: 0 }, 'first-bank'],
    [{ status: 'ready', source: 'own', banksLinked: 2 }, 'more-banks'],
    [{ status: 'ready', source: 'own' }, 'none'],
    [{ status: 'ready', source: 'instance' }, 'none'],
  ])('tells the screen what to say before the list for %j', async (credential, guidance) => {
    mockCredential = credential
    const view = await render(<ConnectBankRoute />)
    expect(view.getByTestId('guidance')).toHaveTextContent(guidance)
  })

  it('opens Enable Banking\'s applications page, and says so when no browser takes it', async () => {
    mockCredential = { status: 'ready', source: 'own', banksLinked: 1 }
    mockOpenControlPanel.mockResolvedValueOnce(false)
    const view = await render(<ConnectBankRoute />)
    await act(async () => { await fireEvent.press(view.getByRole('button', { name: 'Open Enable Banking' })) })
    expect(mockOpenControlPanel).toHaveBeenCalledWith('https://enablebanking.com/cp/applications')
    expect(view.getByTestId('openFailed')).toHaveTextContent('true')
  })

  it('lists banks straight away when the person can link, with their own key or the server\'s shared one', async () => {
    const view = await render(<ConnectBankRoute />)

    expect(view.getByTestId('state').props.children).toBe('loaded')
    expect(mockInstitutionsOptions.at(-1)).toEqual({ enabled: true })
  })

  it('sets up a key in the app, without asking for the bank list, when the person has none to use', async () => {
    mockCredential = { sharedUnavailable: false, status: 'credential-required' }
    const view = await render(<ConnectBankRoute />)

    expect(view.getByTestId('setup')).toBeOnTheScreen()
    expect(view.queryByTestId('state')).not.toBeOnTheScreen()
    expect(view.getByTestId('sharedUnavailable').props.children).toBe('false')
    expect(mockInstitutionsOptions.at(-1)).toEqual({ enabled: false })
  })

  it('moves on to the bank list, saying the key is active, once the setup activates it', async () => {
    mockCredential = { sharedUnavailable: false, status: 'credential-required' }
    const view = await render(<ConnectBankRoute />)
    await fireEvent.press(view.getByRole('button', { name: 'Activated' }))

    mockCredential = { status: 'ready' }
    await view.rerender(<ConnectBankRoute />)

    expect(view.getByTestId('state').props.children).toBe('loaded')
    expect(view.getByTestId('keyActivated').props.children).toBe('true')
  })

  it.each([
    [{}, '/accounts/create'],
    [{ onboarding: '3' }, '/onboarding/create-account?version=3&from=account'],
  ])('opens the existing manual flow from setup with entry %j, without completing onboarding', async (params, destination) => {
    mockCredential = { sharedUnavailable: false, status: 'credential-required' }
    mockSearchParams = params
    const view = await render(<ConnectBankRoute />)
    await fireEvent.press(view.getByRole('button', { name: 'Add manually' }))
    expect(mockReplace).toHaveBeenCalledWith(destination)
    expect(mockCompleteOnboarding).not.toHaveBeenCalled()
    expect(mockMutate).not.toHaveBeenCalled()
    expect(mockOpenAuthSessionAsync).not.toHaveBeenCalled()
  })

  it.each([
    [{}, false, '/accounts/create?then=import', false],
    [{}, true, '/accounts/transactions/import', false],
    [{ onboarding: '3' }, false, '/onboarding/create-account?version=3&then=import&from=account', false],
    [{ onboarding: '3' }, true, '/accounts/transactions/import', true],
  ])('opens a statement import from setup with entry %j and a writable account: %s', async (params, hasAccount, destination, completes) => {
    mockCredential = { sharedUnavailable: false, status: 'credential-required' }
    mockSearchParams = params
    mockHasWritableAccount = hasAccount
    const view = await render(<ConnectBankRoute />)
    await act(async () => { await fireEvent.press(view.getByRole('button', { name: 'Import instead' })) })
    expect(mockReplace).toHaveBeenCalledWith(destination)
    expect(mockCompleteOnboarding).toHaveBeenCalledTimes(completes ? 1 : 0)
  })

  it('offers no import when the server takes no files', async () => {
    mockCredential = { sharedUnavailable: false, status: 'credential-required' }
    mockFileStorage = false
    const view = await render(<ConnectBankRoute />)
    expect(view.queryByRole('button', { name: 'Import instead' })).not.toBeOnTheScreen()
  })

  it('hands the setup the picker as it was opened, to come back to after signing in again', async () => {
    mockCredential = { sharedUnavailable: false, status: 'credential-required' }
    mockSearchParams = { entry: 'home_card' }
    const view = await render(<ConnectBankRoute />)
    expect(view.getByTestId('returnHref').props.children).toBe('/more/banking/connect?entry=home_card')

    mockSearchParams = { onboarding: '3' }
    await view.rerender(<ConnectBankRoute />)
    expect(view.getByTestId('returnHref').props.children).toBe('/more/banking/connect?onboarding=3')
  })

  describe('measuring the key setup', () => {
    const setupEvents = () => captured.mock.calls.filter(([event]) => event.startsWith('bank_key_setup_'))
    const show = async (view: Awaited<ReturnType<typeof render>>, label: string) => {
      await fireEvent.press(view.getByRole('button', { name: label }))
    }

    it('sends the opening with where it came from, then each step once, however often it shows', async () => {
      mockCredential = { sharedUnavailable: false, status: 'credential-required' }
      mockSearchParams = { entry: 'add_account' }
      const view = await render(<ConnectBankRoute />)
      await show(view, 'Step sign_in shown')
      await show(view, 'Step activate shown')
      await show(view, 'Step sign_in shown')

      expect(setupEvents()).toEqual([
        ['bank_key_setup_started', { entry: 'add_account' }],
        ['bank_key_setup_step_viewed', { step: 'sign_in' }],
        ['bank_key_setup_step_viewed', { step: 'activate' }],
      ])
    })

    it('counts first run as the entry when onboarding opened the picker, and a missing entry as settings', async () => {
      mockCredential = { sharedUnavailable: false, status: 'credential-required' }
      mockSearchParams = { onboarding: '2', entry: 'home_card' }
      const firstRun = await render(<ConnectBankRoute />)
      await show(firstRun, 'Step sign_in shown')
      await firstRun.unmount()
      mockSearchParams = {}
      const settings = await render(<ConnectBankRoute />)
      await show(settings, 'Step sign_in shown')

      expect(setupEvents().filter(([event]) => event === 'bank_key_setup_started')).toEqual([
        ['bank_key_setup_started', { entry: 'first_run' }],
        ['bank_key_setup_started', { entry: 'settings' }],
      ])
    })

    it('counts the opening behind the sign-in notice, but no step until one shows', async () => {
      mockCredential = { sharedUnavailable: false, status: 'credential-required' }
      const view = await render(<ConnectBankRoute />)
      await show(view, 'Sign in again shown')

      expect(setupEvents()).toEqual([['bank_key_setup_started', { entry: 'settings' }]])
    })

    it('sends the last step, done, when the bank list takes over after activating the key', async () => {
      mockCredential = { sharedUnavailable: false, status: 'credential-required' }
      const view = await render(<ConnectBankRoute />)
      await show(view, 'Step sign_in shown')
      await fireEvent.press(view.getByRole('button', { name: 'Activated' }))
      mockCredential = { status: 'ready' }
      await view.rerender(<ConnectBankRoute />)

      expect(setupEvents().at(-1)).toEqual(['bank_key_setup_step_viewed', { step: 'done' }])
    })

    it('sends nothing when the person can already link banks', async () => {
      await render(<ConnectBankRoute />)
      expect(setupEvents()).toEqual([])
    })
  })

  it('passes on why the server\'s shared credential does not cover this household', async () => {
    mockCredential = { sharedUnavailable: true, status: 'credential-required' }
    const view = await render(<ConnectBankRoute />)

    expect(view.getByTestId('sharedUnavailable').props.children).toBe('true')
  })

  it('shows loading while it is still finding out', async () => {
    mockCredential = { status: 'loading' }
    const view = await render(<ConnectBankRoute />)

    // Neither the bank list nor the setup, since it may turn out to be either.
    expect(view.getByTestId('bank-setup-loading')).toBeOnTheScreen()
    expect(view.queryByTestId('state')).not.toBeOnTheScreen()
  })

  it('captures bank_connection_started with the provider, no institution and no consent redirect URL', async () => {
    mockOpenAuthSessionAsync.mockResolvedValue({ type: 'success', url: 'wondermoney://more/banking?enableBankingConnection=success' })
    mockMutate.mockImplementation((_bankId, { onSuccess }: { onSuccess: (value: { redirectUrl: string }) => void }) => {
      onSuccess({ redirectUrl: 'https://ob.enablebanking.com/session/abc' })
    })
    const view = await render(<ConnectBankRoute />)
    expect(captured).not.toHaveBeenCalled()

    await fireEvent.press(view.getByRole('button', { name: 'Select' }))

    expect(captured.mock.calls).toEqual([['bank_connection_started', { provider: 'enable_banking' }]])
    const serialized = JSON.stringify(captured.mock.calls)
    expect(serialized).not.toContain('Revolut')
    expect(serialized).not.toContain('enablebanking')
  })

  it('sends no analytics when the requisition never starts', async () => {
    mockMutate.mockImplementation((_bankId, { onError }: { onError: (error: unknown) => void }) => {
      onError(new ApiError('mfa-required', 401))
    })
    const view = await render(<ConnectBankRoute />)

    await fireEvent.press(view.getByRole('button', { name: 'Select' }))

    expect(captured).not.toHaveBeenCalled()
  })

  it('opens the consent URL in an auth session that closes on the app return link', async () => {
    mockMutate.mockImplementation((input, { onSuccess }: { onSuccess: (value: { redirectUrl: string }) => void }) => {
      // A new connection, not a Reconnect: the API takes no existing account by its name.
      expect(input).toEqual({ bankId: '1', reconnectConnectionId: null })
      onSuccess({ redirectUrl: 'https://ob.enablebanking.com/session/abc' })
    })
    const view = await render(<ConnectBankRoute />)
    await fireEvent.press(view.getByRole('button', { name: 'Select' }))
    expect(mockOpenAuthSessionAsync).toHaveBeenCalledWith('https://ob.enablebanking.com/session/abc', 'wondermoney://more/banking')
  })

  it('keeps the bank busy and refuses a second start while the consent session is open', async () => {
    let finish!: (value: { type: 'cancel' }) => void
    mockOpenAuthSessionAsync.mockImplementation(() => new Promise((resolve) => { finish = resolve }))
    mockMutate.mockImplementation((_input, { onSuccess }: { onSuccess: (value: { redirectUrl: string }) => void }) => {
      onSuccess({ redirectUrl: 'https://ob.enablebanking.com/session/abc' })
    })
    const view = await render(<ConnectBankRoute />)
    const selection = view.getByRole('button', { name: 'Select' })
    await fireEvent.press(selection)
    expect(view.getByTestId('pendingBankId')).toHaveTextContent('1')
    await fireEvent.press(selection)
    expect(mockMutate).toHaveBeenCalledTimes(1)
    expect(mockOpenAuthSessionAsync).toHaveBeenCalledTimes(1)

    await act(async () => { finish({ type: 'cancel' }) })
    expect(view.getByTestId('pendingBankId')).toHaveTextContent('none')
  })

  it.each(['dismiss', 'cancel'])('hands off to the polling connections list when the session ends with %s', async (type) => {
    mockOpenAuthSessionAsync.mockResolvedValue({ type })
    mockMutate.mockImplementation((_bankId, { onSuccess }: { onSuccess: (value: { redirectUrl: string }) => void }) => {
      onSuccess({ redirectUrl: 'https://ob.enablebanking.com/session/abc' })
    })
    const view = await render(<ConnectBankRoute />)
    await act(async () => { await fireEvent.press(view.getByRole('button', { name: 'Select' })) })
    expect(mockReplace).toHaveBeenCalledWith({ pathname: '/more/banking', params: { justStarted: '1' } })
    // Closed before the bank sent the person back: the one step only the app can see.
    expect(captured.mock.calls).toEqual([
      ['bank_connection_started', { provider: 'enable_banking' }],
      ['bank_connection_abandoned', { provider: 'enable_banking' }],
    ])
  })

  it('carries the outcome when the session saw the return link', async () => {
    mockOpenAuthSessionAsync.mockResolvedValue({
      type: 'success',
      url: 'wondermoney://more/banking?enableBankingConnection=error',
    })
    mockMutate.mockImplementation((_bankId, { onSuccess }: { onSuccess: (value: { redirectUrl: string }) => void }) => {
      onSuccess({ redirectUrl: 'https://ob.enablebanking.com/session/abc' })
    })
    const view = await render(<ConnectBankRoute />)
    await act(async () => { await fireEvent.press(view.getByRole('button', { name: 'Select' })) })
    expect(mockReplace).toHaveBeenCalledWith({ pathname: '/more/banking', params: { justStarted: '1', connection: 'error' } })
    // The server records the outcome; returning is not abandoning.
    expect(captured.mock.calls).toEqual([['bank_connection_started', { provider: 'enable_banking' }]])
  })

  it('falls back to the connections list when the session cannot open', async () => {
    mockOpenAuthSessionAsync.mockRejectedValue(new Error('no browser'))
    mockMutate.mockImplementation((_bankId, { onSuccess }: { onSuccess: (value: { redirectUrl: string }) => void }) => {
      onSuccess({ redirectUrl: 'https://ob.enablebanking.com/session/abc' })
    })
    const view = await render(<ConnectBankRoute />)
    await act(async () => { await fireEvent.press(view.getByRole('button', { name: 'Select' })) })
    expect(mockReplace).toHaveBeenCalledWith('/more/banking')
  })

  it('surfaces a classified error and opens no session when starting fails', async () => {
    mockMutate.mockImplementation((_bankId, { onError }: { onError: (error: unknown) => void }) => {
      onError(new ApiError('mfa-required', 401))
    })
    const view = await render(<ConnectBankRoute />)
    await fireEvent.press(view.getByRole('button', { name: 'Select' }))
    expect(view.getByTestId('startFailure')).toHaveTextContent('mfa-required')
    expect(mockOpenAuthSessionAsync).not.toHaveBeenCalled()
  })

  it('says the Enable Banking application is not active when the bank list is refused for it', async () => {
    mockInstitutionsState = { data: undefined, isAccessTransition: false, isInitialFailure: true, error: new ApiError('http', 400, { serverCode: 'enable_banking_application_not_activated' }) }
    const view = await render(<ConnectBankRoute />)
    expect(view.getByTestId('state')).toHaveTextContent('application-inactive')
  })

  it('says the key was refused when the bank list is refused for it', async () => {
    mockInstitutionsState = { data: undefined, isAccessTransition: false, isInitialFailure: true, error: new ApiError('http', 400, { serverCode: 'enable_banking_credential_refused' }) }
    const view = await render(<ConnectBankRoute />)
    expect(view.getByTestId('state')).toHaveTextContent('key-refused')
  })

  it('keeps any other failed bank list a plain error', async () => {
    mockInstitutionsState = { data: undefined, isAccessTransition: false, isInitialFailure: true, error: new ApiError('http', 400) }
    const view = await render(<ConnectBankRoute />)
    expect(view.getByTestId('state')).toHaveTextContent('error')
  })

  it('retries the institutions query', async () => {
    const view = await render(<ConnectBankRoute />)
    await fireEvent.press(view.getByRole('button', { name: 'Retry' }))
    expect(mockRefetch).toHaveBeenCalledTimes(1)
  })

  it('goes back when possible, otherwise replaces with the connections list', async () => {
    const view = await render(<ConnectBankRoute />)
    await fireEvent.press(view.getByRole('button', { name: 'Back' }))
    expect(mockBack).toHaveBeenCalledTimes(1)

    mockCanGoBack.mockReturnValue(false)
    const other = await render(<ConnectBankRoute />)
    await fireEvent.press(other.getByRole('button', { name: 'Back' }))
    expect(mockReplace).toHaveBeenCalledWith('/more/banking')
  })
})

// Onboarding's "Connect a bank" opens this picker with the journey version, while the journey
// is still required and waits underneath.
describe('ConnectBankRoute — opened from onboarding', () => {
  const startConnection = () => {
    mockMutate.mockImplementation((_bankId, { onSuccess }: { onSuccess: (value: { redirectUrl: string }) => void }) => {
      onSuccess({ redirectUrl: 'https://ob.enablebanking.com/session/abc' })
    })
  }
  const returned = (outcome: 'success' | 'error' | 'no_accounts') => ({ type: 'success', url: `wondermoney://more/banking?enableBankingConnection=${outcome}` })

  beforeEach(() => {
    mockReplace.mockClear(); mockBack.mockClear(); mockCanGoBack.mockReset().mockReturnValue(true)
    mockMutate.mockReset(); mockOpenAuthSessionAsync.mockReset()
    mockInstitutionsState = { data: [{ id: '1', name: 'Revolut', logo: 'https://logo' }], isAccessTransition: false, isInitialFailure: false, error: null }
    mockCredential = { status: 'ready' }
    mockSearchParams = { onboarding: '3' }
    mockCompleteOnboarding.mockReset().mockResolvedValue(undefined)
    startConnection()
  })

  it('completes the journey before opening the connections list when the bank confirms', async () => {
    mockOpenAuthSessionAsync.mockResolvedValue(returned('success'))
    const view = await render(<ConnectBankRoute />)
    await act(async () => { await fireEvent.press(view.getByRole('button', { name: 'Select' })) })

    expect(mockCompleteOnboarding).toHaveBeenCalledWith({ version: 3 })
    expect(mockReplace).toHaveBeenCalledWith({ pathname: '/more/banking', params: { justStarted: '1', connection: 'success' } })
    expect(mockBack).not.toHaveBeenCalled()
  })

  it.each(['dismiss', 'cancel'])('completes the journey and lets the list poll when the session ends with %s', async (type) => {
    mockOpenAuthSessionAsync.mockResolvedValue({ type })
    const view = await render(<ConnectBankRoute />)
    await act(async () => { await fireEvent.press(view.getByRole('button', { name: 'Select' })) })

    // Consent may have been given before the page was closed: the list finds out.
    expect(mockCompleteOnboarding).toHaveBeenCalledWith({ version: 3 })
    expect(mockReplace).toHaveBeenCalledWith({ pathname: '/more/banking', params: { justStarted: '1' } })
    expect(mockBack).not.toHaveBeenCalled()
  })

  it('goes back to the journey, still required, when the bank reports an error', async () => {
    mockOpenAuthSessionAsync.mockResolvedValue(returned('error'))
    const view = await render(<ConnectBankRoute />)
    await act(async () => { await fireEvent.press(view.getByRole('button', { name: 'Select' })) })

    expect(mockCompleteOnboarding).not.toHaveBeenCalled()
    expect(mockBack).toHaveBeenCalledTimes(1)
    expect(mockReplace).not.toHaveBeenCalled()
  })

  it('goes back to the journey, still required, when the bank shared no account', async () => {
    mockOpenAuthSessionAsync.mockResolvedValue(returned('no_accounts'))
    const view = await render(<ConnectBankRoute />)
    await act(async () => { await fireEvent.press(view.getByRole('button', { name: 'Select' })) })

    expect(mockCompleteOnboarding).not.toHaveBeenCalled()
    expect(mockBack).toHaveBeenCalledTimes(1)
    expect(mockReplace).not.toHaveBeenCalled()
  })

  it('goes back to the journey when completing it fails', async () => {
    mockOpenAuthSessionAsync.mockResolvedValue(returned('success'))
    mockCompleteOnboarding.mockRejectedValue(new Error('offline'))
    const view = await render(<ConnectBankRoute />)
    await act(async () => { await fireEvent.press(view.getByRole('button', { name: 'Select' })) })

    expect(mockBack).toHaveBeenCalledTimes(1)
    expect(mockReplace).not.toHaveBeenCalled()
  })

  it('goes back to the journey when the session cannot open', async () => {
    mockOpenAuthSessionAsync.mockRejectedValue(new Error('no browser'))
    const view = await render(<ConnectBankRoute />)
    await act(async () => { await fireEvent.press(view.getByRole('button', { name: 'Select' })) })

    expect(mockBack).toHaveBeenCalledTimes(1)
    expect(mockReplace).not.toHaveBeenCalled()
  })

  it('opens the journey from Back when there is nothing to go back to', async () => {
    mockCanGoBack.mockReturnValue(false)
    const view = await render(<ConnectBankRoute />)
    await fireEvent.press(view.getByRole('button', { name: 'Back' }))
    expect(mockReplace).toHaveBeenCalledWith('/onboarding')
  })
})
