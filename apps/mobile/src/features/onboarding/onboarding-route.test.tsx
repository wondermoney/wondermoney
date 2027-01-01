import { act, render } from '@testing-library/react-native'

import { FirstScreenContext } from '@/features/root/first-screen'

import type { OnboardingScreenProps } from './onboarding-screen'
import type { OnboardingProgress } from './onboarding-progress'
import { OnboardingRoute } from './onboarding-route'

const mockPush = jest.fn()
const mockReplace = jest.fn()
const mockBack = jest.fn()
const mockCanGoBack = jest.fn(() => false)
const mockAddListener = jest.fn(() => jest.fn())

let mockSearchParams: { resume?: string } = {}
let mockFileStorage = true
let mockFocused = true
let mockPrincipalId = 'person'
let mockHasRuntime = true
let mockCredentialLoading = false
const mockReadCredential = jest.fn(() => ({ isLoading: mockCredentialLoading }))
jest.mock('expo-router', () => ({
  useIsFocused: () => mockFocused,
  useLocalSearchParams: () => mockSearchParams,
  useRouter: () => ({ push: mockPush, replace: mockReplace, back: mockBack, canGoBack: mockCanGoBack }),
  useNavigation: () => ({ addListener: mockAddListener }),
}))

jest.mock('@/components/providers/product-runtime-provider', () => ({
  useProductRuntime: () => ({
    runtime: mockHasRuntime ? { epochId: 5, principalId: mockPrincipalId } : null,
  }),
}))

const makeBootstrap = (onboarding: Record<string, unknown>) => ({
  data: {
    onboarding: {
      completed: false,
      completedVersion: null,
      required: true,
      skippable: true,
      steps: [],
      supportedActions: ['create_manual_account'],
      version: 7,
      ...onboarding,
    },
  },
  isAccessTransition: false,
  isInitialFailure: false,
  isNotFound: false,
  refetch: jest.fn(),
})

let mockLoadedBootstrap = makeBootstrap({})

jest.mock('@/lib/server/use-instance', () => ({
  useConfirmedFeature: (select: (features: { fileStorage: boolean }) => boolean) => select({ fileStorage: mockFileStorage }),
  useInstanceBankSyncCredentials: () => 'user',
}))

jest.mock('@/features/banking/use-enable-banking-setup', () => ({
  useEnableBankingCredential: () => mockReadCredential(),
}))
jest.mock('@/features/self/use-self-resource', () => ({ useProfile: () => ({ isLoading: false }) }))
jest.mock('./use-onboarding-bootstrap', () => ({
  useOnboardingBootstrap: () => mockLoadedBootstrap,
}))

const mockCompleteOnboarding = jest.fn()
jest.mock('./use-complete-onboarding', () => ({
  useCompleteOnboarding: () => ({ isPending: false, mutateAsync: mockCompleteOnboarding, reset: jest.fn() }),
  classifyCompleteOnboardingFailure: jest.fn(),
}))

let mockHasWritableAccount = false
let mockAccountGoals: readonly string[] | undefined
jest.mock('./use-onboarding-goals', () => ({ useSaveOnboardingGoals: () => () => undefined, useAccountOnboardingGoals: () => mockAccountGoals, useIntroOnboardingGoals: () => [] }))
jest.mock('./use-has-writable-account', () => ({
  useHasWritableAccount: () => mockHasWritableAccount,
}))

let capturedOnCreateAccount: OnboardingScreenProps['onCreateAccount'] | undefined
let capturedActivation: Pick<OnboardingScreenProps, 'onCreate' | 'onSkip' | 'afterIntro'>
let capturedOnImportStatement: ((from?: 'account' | 'no-bank') => void | Promise<void>) | undefined
let capturedOnConnectBank: (() => void | Promise<void>) | undefined
let capturedProgress: { progress?: OnboardingProgress; onProgress?: (progress: OnboardingProgress) => void } = {}
let capturedScreen: { resumeAt?: string; importAvailable?: boolean; accountGoals?: readonly string[] } = {}
jest.mock('./onboarding-screen', () => ({
  OnboardingScreen: (props: OnboardingScreenProps) => {
    capturedActivation = props
    capturedProgress = { progress: props.progress, onProgress: props.onProgress }
    capturedOnCreateAccount = props.onCreateAccount
    capturedOnImportStatement = props.onImportStatement
    capturedOnConnectBank = props.onConnectBank
    capturedScreen = { resumeAt: props.resumeAt, importAvailable: props.importAvailable, accountGoals: props.accountGoals }
    return null
  },
}))

describe('OnboardingRoute session transitions', () => {
  afterEach(() => {
    mockHasRuntime = true
    mockCredentialLoading = false
  })

  it('clears onboarding when the runtime goes away and waits for credentials on return', async () => {
    mockLoadedBootstrap = makeBootstrap({})
    const reportReady = jest.fn()
    const route = () => (
      <FirstScreenContext.Provider value={reportReady}>
        <OnboardingRoute />
      </FirstScreenContext.Provider>
    )
    const view = await render(route())
    expect(reportReady).toHaveBeenCalledTimes(1)
    reportReady.mockClear()
    mockReadCredential.mockClear()
    capturedOnCreateAccount = undefined

    mockHasRuntime = false
    await view.rerender(route())
    expect(capturedOnCreateAccount).toBeUndefined()
    expect(mockReadCredential).not.toHaveBeenCalled()
    expect(reportReady).not.toHaveBeenCalled()

    mockHasRuntime = true
    mockCredentialLoading = true
    await view.rerender(route())
    expect(reportReady).not.toHaveBeenCalled()

    mockCredentialLoading = false
    await view.rerender(route())
    expect(reportReady).toHaveBeenCalledTimes(1)
  })
})

describe('OnboardingRoute — leaving a journey the user no longer needs', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    mockLoadedBootstrap = makeBootstrap({})
    capturedOnCreateAccount = undefined
    mockFocused = true
  })

  // A second journey under the one on screen (the gate used to stack one over the bank picker)
  // sees the same completion. When both went back at once the stack was left on this route's
  // empty render: "Skip setup" ended on a blank screen.
  it('does not navigate from a journey that is not on screen', async () => {
    mockLoadedBootstrap = makeBootstrap({ completed: true, required: false })
    mockCanGoBack.mockReturnValue(true)
    mockFocused = false

    await render(<OnboardingRoute />)

    expect(mockBack).not.toHaveBeenCalled()
    expect(mockReplace).not.toHaveBeenCalled()
  })

  it('replaces with the app root when there is nothing to go back to', async () => {
    mockLoadedBootstrap = makeBootstrap({ completed: true, required: false })
    mockCanGoBack.mockReturnValue(false)

    await render(<OnboardingRoute />)

    expect(mockReplace).toHaveBeenCalledWith('/')
    expect(mockBack).not.toHaveBeenCalled()
  })

  it('goes back when there is history, and navigates only once', async () => {
    mockLoadedBootstrap = makeBootstrap({ completed: true, required: false })
    mockCanGoBack.mockReturnValue(true)

    await render(<OnboardingRoute />)

    // The old code navigated from the render body, so a component that
    // re-rendered while still resolving to "leave" fired again each time. The
    // `hasLeft` ref is what prevents that; asserting the repeat case directly
    // needs `rerender()`, which on a component that returns null leaves RNTL's
    // shared root in a state where later `render()` calls silently no-op and
    // every subsequent test in the file fails.
    expect(mockBack).toHaveBeenCalledTimes(1)
    expect(mockReplace).not.toHaveBeenCalled()
  })

  // If the redirect ran in the render body and fell through to render the
  // journey, a user who did not need onboarding would get a frame of it while
  // navigating away. This assertion catches that.
  //
  // The error React logs for that ("cannot update a component while
  // rendering a different component") cannot be reproduced here: the router is
  // mocked with plain jest.fn()s, so calling `replace` updates no real state
  // and React has nothing to complain about. That half only shows against the
  // real expo-router store, on device.
  it('renders nothing while leaving, rather than flashing the journey', async () => {
    mockLoadedBootstrap = makeBootstrap({ completed: true, required: false })

    await render(<OnboardingRoute />)

    expect(capturedOnCreateAccount).toBeUndefined()
  })

  it('stays put and renders the journey for a user who still needs it', async () => {
    mockCanGoBack.mockReturnValue(true)

    await render(<OnboardingRoute />)

    expect(mockBack).not.toHaveBeenCalled()
    expect(mockReplace).not.toHaveBeenCalled()
    expect(capturedOnCreateAccount).toBeDefined()
  })
})

describe('OnboardingRoute — covered by the app lock and shown again', () => {
  it('goes on where the same person was, and starts afresh for anyone else', async () => {
    mockLoadedBootstrap = makeBootstrap({})
    const view = await render(<OnboardingRoute />)
    expect(capturedProgress.progress).toBeUndefined()
    const reached = { step: 'privacy', noBank: false, goals: ['budget'] } as const
    capturedProgress.onProgress?.(reached)
    await view.unmount()

    const again = await render(<OnboardingRoute />)
    expect(capturedProgress.progress).toEqual(reached)
    await again.unmount()

    mockPrincipalId = 'someone-else'
    await render(<OnboardingRoute />)
    expect(capturedProgress.progress).toBeUndefined()
    mockPrincipalId = 'person'
  })
})

describe('OnboardingRoute — create-account navigation', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    mockLoadedBootstrap = makeBootstrap({})
    capturedOnCreateAccount = undefined
  })

  // router.push({ pathname, params }) (the object form) fails to deliver
  // `version` to the create-account screen in production builds —
  // useLocalSearchParams sees an empty {} there, landing on the
  // invalid-version fallback on every sign-in. This asserts the query-string
  // form used instead.
  it('pushes create-account as an explicit query string carrying the loaded version', async () => {
    await render(<OnboardingRoute />)
    expect(capturedOnCreateAccount).toBeDefined()

    capturedOnCreateAccount?.('account')

    expect(mockPush).toHaveBeenCalledWith('/onboarding/create-account?version=7&from=account')
    expect(mockPush).not.toHaveBeenCalledWith(expect.objectContaining({ params: expect.anything() }))
  })

  it('uses the account editor to finish adding a card after a manual account', async () => {
    await render(<OnboardingRoute />)
    capturedOnCreateAccount?.('account', 'card')
    expect(mockPush).toHaveBeenCalledWith('/onboarding/create-account?version=7&from=account&then=card')
    expect(mockCompleteOnboarding).not.toHaveBeenCalled()
  })

  it('opens the bank picker with the journey version, without completing onboarding', async () => {
    await render(<OnboardingRoute />)
    await capturedOnConnectBank?.()
    expect(mockPush).toHaveBeenCalledWith('/more/banking/connect?onboarding=7')
    expect(mockCompleteOnboarding).not.toHaveBeenCalled()
  })

  it('importing a statement takes the same screen first, then on to the import', async () => {
    await render(<OnboardingRoute />)

    await capturedOnImportStatement?.()

    expect(mockPush).toHaveBeenCalledWith('/onboarding/create-account?version=7&then=import&from=no-bank')
    expect(mockCompleteOnboarding).not.toHaveBeenCalled()
  })

  it('returns an initial statement import to the account choice if account creation is cancelled', async () => {
    await render(<OnboardingRoute />)
    await capturedOnImportStatement?.('account')
    expect(mockPush).toHaveBeenCalledWith('/onboarding/create-account?version=7&then=import&from=account')
    expect(mockCompleteOnboarding).not.toHaveBeenCalled()
  })

  it('imports into an account the person can already write to, completing onboarding, instead of creating one', async () => {
    mockHasWritableAccount = true
    mockCompleteOnboarding.mockResolvedValueOnce({})
    await render(<OnboardingRoute />)

    await capturedOnImportStatement?.()

    expect(mockCompleteOnboarding).toHaveBeenCalledWith({ version: 7 })
    expect(mockReplace).toHaveBeenCalledTimes(1)
    expect(mockReplace).toHaveBeenCalledWith('/accounts/transactions/import')
    expect(mockPush).not.toHaveBeenCalled()
    mockHasWritableAccount = false
  })

  it('still opens the import on an existing account when completing onboarding fails', async () => {
    mockHasWritableAccount = true
    mockCompleteOnboarding.mockRejectedValueOnce(new Error('network'))
    await render(<OnboardingRoute />)

    await capturedOnImportStatement?.()

    expect(mockReplace).toHaveBeenCalledWith('/accounts/transactions/import')
    expect(mockPush).not.toHaveBeenCalled()
    mockHasWritableAccount = false
  })

  it('reopens the journey where the manual-account screen was opened from', async () => {
    mockSearchParams = { resume: 'no-bank' }
    await render(<OnboardingRoute />)
    expect(capturedScreen.resumeAt).toBe('no-bank')
    mockSearchParams = {}
  })

  it('offers the import only where the server stores files', async () => {
    mockFileStorage = false
    await render(<OnboardingRoute />)
    expect(capturedScreen.importAvailable).toBe(false)
    mockFileStorage = true
  })

  it('hands the goals step the goals the account already holds', async () => {
    mockAccountGoals = ['budget', 'spending']
    await render(<OnboardingRoute />)
    expect(capturedScreen.accountGoals).toEqual(['budget', 'spending'])
    mockAccountGoals = undefined
  })
})

describe('leaving the first action', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    mockCanGoBack.mockReturnValue(true)
    mockLoadedBootstrap = makeBootstrap({ supportedActions: ['skip'] })
    mockPrincipalId = 'new-user'
    mockAccountGoals = ['budget']
  })

  afterEach(() => {
    mockPrincipalId = 'person'
    mockAccountGoals = undefined
  })

  it.each([
    ['budget', '/budgets/create'],
    ['portfolio', '/portfolio/create'],
    ['goal', '/goals/create'],
    ['skip', '/'],
  ] as const)('opens %s after the server records completion, even with sign-up history', async (action, href) => {
    const route = await render(<OnboardingRoute />)
    expect(capturedActivation.afterIntro).toBe(true)
    await act(async () => {
      if (action === 'skip') await capturedActivation.onSkip()
      else await capturedActivation.onCreate?.(action)
    })
    expect(mockCompleteOnboarding).toHaveBeenCalledWith({ version: 7 })
    expect(mockReplace).not.toHaveBeenCalled()
    mockLoadedBootstrap = makeBootstrap({ completed: true })
    await route.rerender(<OnboardingRoute />)
    expect(mockReplace).toHaveBeenCalledWith(href)
    expect(mockBack).not.toHaveBeenCalled()
  })

  it('does not open a creation flow on failure or carry that destination into a retry', async () => {
    const route = await render(<OnboardingRoute />)
    mockCompleteOnboarding.mockRejectedValueOnce(new Error('offline'))
    await act(async () => { await capturedActivation.onCreate?.('budget') })
    expect(mockReplace).not.toHaveBeenCalled()
    await act(async () => { await capturedActivation.onSkip() })
    mockLoadedBootstrap = makeBootstrap({ completed: true })
    await route.rerender(<OnboardingRoute />)
    expect(mockReplace).toHaveBeenCalledWith('/')
  })
})
