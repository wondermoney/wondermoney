import { fireEvent, render, waitFor } from '@testing-library/react-native'
import { I18nextProvider } from 'react-i18next'

import { initMobileI18n } from '@/lib/i18n'

import { OnboardingScreen } from '../onboarding-screen'
import type { OnboardingJourneyView } from '../onboarding-view-model'

// The option has its own test (`example-data-option.test.tsx`); here only where it stands, and what for.
jest.mock('@/features/example-data/example-data-option', () => {
  const { createElement } = jest.requireActual<typeof import('react')>('react')
  const { Text } = jest.requireActual<typeof import('react-native')>('react-native')
  return { ExampleDataOption: ({ source }: { source: string }) => createElement(Text, null, `example option: ${source}`) }
})

let mockReadOnly = false
let mockCredential = 'credential-required'
jest.mock('@/features/household/use-write-access', () => ({ useHouseholdWriteAccess: () => ({ access: mockReadOnly ? 'refused' : 'allowed', demo: false, refetch: jest.fn() }) }))
jest.mock('@/features/banking/use-bank-link-credential', () => ({ useBankLinkCredential: () => ({ status: mockCredential }) }))

const newUserView: OnboardingJourneyView = {
  cards: [
    { done: false, key: 'net_worth_value' },
    { done: false, key: 'read_only_bank_access' },
    { done: false, key: 'privacy' },
  ],
  completed: false,
  completedVersion: null,
  createAccountActionAvailable: true,
  primaryActionAvailable: true,
  required: true,
  skippable: true,
  skipActionAvailable: true,
  supportedActions: ['connect_bank', 'skip'],
  version: 1,
}

const completedView: OnboardingJourneyView = {
  ...newUserView,
  completed: true,
  completedVersion: 1,
  createAccountActionAvailable: false,
  primaryActionAvailable: false,
  required: false,
  skipActionAvailable: false,
}

async function renderScreen(props: React.ComponentProps<typeof OnboardingScreen>) {
  const i18n = await initMobileI18n('en')
  return render(
    <I18nextProvider i18n={i18n}>
      <OnboardingScreen {...props} />
    </I18nextProvider>,
  )
}

describe('OnboardingScreen', () => {
  it('opens again on the step, with the ticks, it was on when the app lock covered it', async () => {
    const props = {
      state: { status: 'loaded', view: newUserView }, pending: false, outcome: 'idle',
      onSkip: jest.fn(), onConnectBank: jest.fn(), onCreateAccount: jest.fn(), onImportStatement: jest.fn(), onRetry: jest.fn(),
    } as const
    const onProgress = jest.fn()
    const view = await renderScreen({ ...props, onProgress })
    await fireEvent.press(view.getByLabelText('Start setup'))
    await fireEvent.press(view.getAllByRole('checkbox')[0]!)
    const progress = onProgress.mock.lastCall![0]
    await view.unmount()

    const again = await renderScreen({ ...props, progress })

    expect(again.getByText('Step 2 of 4')).toBeOnTheScreen()
    expect(again.getAllByRole('checkbox')[0]).toBeChecked()
  })

  it('renders the first step of the six-step journey', async () => {
    const view = await renderScreen({
      state: { status: 'loaded', view: newUserView },
      pending: false,
      outcome: 'idle',
      onSkip: jest.fn(),
      onConnectBank: jest.fn(),
      onCreateAccount: jest.fn(),
      onImportStatement: jest.fn(),
      onRetry: jest.fn(),
    })

    expect(view.getByText('Bring your financial plan together here.')).toBeTruthy()
    expect(view.getByText('Step 1 of 4')).toBeTruthy()
    expect(view.getByLabelText('Start setup')).toBeTruthy()
    expect(view.getByLabelText('Skip setup')).toBeTruthy()
  })

  it('progresses through all six steps and can go back', async () => {
    const view = await renderScreen({
      state: { status: 'loaded', view: newUserView },
      pending: false,
      outcome: 'idle',
      onSkip: jest.fn(),
      onConnectBank: jest.fn(),
      onCreateAccount: jest.fn(),
      onImportStatement: jest.fn(),
      onRetry: jest.fn(),
    })

    fireEvent.press(view.getByLabelText('Start setup'))
    await waitFor(() => expect(view.getByText('Step 2 of 4')).toBeTruthy())
    expect(view.getByText('What do you want to improve first?')).toBeTruthy()
    expect(view.getByLabelText('Continue').props.accessibilityState?.disabled).toBe(true)

    fireEvent.press(view.getByText('See everything in one place'))
    await waitFor(() => expect(view.getByLabelText('Continue').props.accessibilityState?.disabled).toBe(false))
    fireEvent.press(view.getByLabelText('Continue'))
    await waitFor(() => expect(view.getByText('Step 3 of 4')).toBeTruthy())
    expect(view.getByText('Read-only means read-only.')).toBeTruthy()

    fireEvent.press(view.getByLabelText('Back'))
    await waitFor(() => expect(view.getByText('Step 2 of 4')).toBeTruthy())
    expect(view.getByText('See everything in one place')).toBeTruthy()

    fireEvent.press(view.getByLabelText('Continue'))
    await waitFor(() => expect(view.getByText('Step 3 of 4')).toBeTruthy())
    fireEvent.press(view.getByLabelText('Continue'))
    await waitFor(() => expect(view.getByText('Step 4 of 4')).toBeTruthy())
    expect(view.getAllByLabelText('Connect bank account').length).toBe(1)
    expect(view.getByLabelText('Add account manually')).toBeTruthy()
  })

  it('offers the credit card goal and hands the chosen goals over when the goals step is left with Continue', async () => {
    const onGoalsChosen = jest.fn()
    const view = await renderScreen({
      state: { status: 'loaded', view: newUserView },
      pending: false,
      outcome: 'idle',
      onSkip: jest.fn(),
      onConnectBank: jest.fn(),
      onCreateAccount: jest.fn(),
      onImportStatement: jest.fn(),
      onRetry: jest.fn(),
      onGoalsChosen,
    })

    fireEvent.press(view.getByLabelText('Start setup'))
    await waitFor(() => expect(view.getByText('Step 2 of 4')).toBeTruthy())
    expect(onGoalsChosen).not.toHaveBeenCalled()
    await fireEvent.press(view.getByLabelText('Keep my credit card under control'))
    await fireEvent.press(view.getByLabelText('Build a better budget'))
    await waitFor(() => expect(view.getByLabelText('Continue').props.accessibilityState?.disabled).toBe(false))
    await fireEvent.press(view.getByLabelText('Continue'))
    await waitFor(() => expect(view.getByText('Step 3 of 4')).toBeTruthy())

    expect(onGoalsChosen.mock.calls).toEqual([[['credit_card', 'budget']]])
    await fireEvent.press(view.getByLabelText('Continue'))
    await waitFor(() => expect(view.getByText('Step 4 of 4')).toBeTruthy())
    expect(onGoalsChosen).toHaveBeenCalledTimes(1)
  })

  it('calls onSkip from the skip control and disables it while pending', async () => {
    const onSkip = jest.fn()
    const view = await renderScreen({
      state: { status: 'loaded', view: newUserView },
      pending: false,
      outcome: 'idle',
      onSkip,
      onConnectBank: jest.fn(),
      onCreateAccount: jest.fn(),
      onImportStatement: jest.fn(),
      onRetry: jest.fn(),
    })

    fireEvent.press(view.getByLabelText('Skip setup'))
    expect(onSkip).toHaveBeenCalledTimes(1)

    const pendingView = await renderScreen({
      state: { status: 'loaded', view: newUserView },
      pending: true,
      outcome: 'skip',
      onSkip,
      onConnectBank: jest.fn(),
      onCreateAccount: jest.fn(),
      onImportStatement: jest.fn(),
      onRetry: jest.fn(),
    })
    expect(pendingView.getByLabelText('Skip setup').props.accessibilityState?.disabled).toBe(true)
  })

  it('disables account actions while a write is in flight', async () => {
    const onCreateAccount = jest.fn()
    const view = await renderScreen({
      state: { status: 'loaded', view: newUserView },
      pending: true,
      outcome: 'idle',
      onSkip: jest.fn(),
      onConnectBank: jest.fn(),
      onCreateAccount,
      onImportStatement: jest.fn(),
      onRetry: jest.fn(),
    })

    fireEvent.press(view.getByLabelText('Start setup'))
    await waitFor(() => expect(view.getByText('Step 2 of 4')).toBeTruthy())
    fireEvent.press(view.getByText('See everything in one place'))
    await waitFor(() => expect(view.getByLabelText('Continue').props.accessibilityState?.disabled).toBe(false))
    fireEvent.press(view.getByLabelText('Continue'))
    await waitFor(() => expect(view.getByText('Step 3 of 4')).toBeTruthy())
    fireEvent.press(view.getByLabelText('Continue'))
    await waitFor(() => expect(view.getByText('Step 4 of 4')).toBeTruthy())
    expect(view.getAllByLabelText('Connect bank account')[0].props.accessibilityState?.disabled).toBe(true)
    expect(view.getByLabelText('Add account manually').props.accessibilityState?.disabled).toBe(true)
    expect(onCreateAccount).not.toHaveBeenCalled()
  })

  it('renders the localized error and a retry action when the bootstrap fails to load', async () => {
    const onRetry = jest.fn()
    const view = await renderScreen({
      state: { status: 'error' },
      pending: false,
      outcome: 'idle',
      onSkip: jest.fn(),
      onConnectBank: jest.fn(),
      onCreateAccount: jest.fn(),
      onImportStatement: jest.fn(),
      onRetry,
    })
    expect(view.getByText('Could not load the first-run journey')).toBeTruthy()
    const retry = view.getByLabelText('Retry')
    fireEvent.press(retry)
    expect(onRetry).toHaveBeenCalledTimes(1)
  })

  it('renders the localized invalid-response copy when the server returns an unverifiable payload', async () => {
    const view = await renderScreen({
      state: { status: 'invalid-response' },
      pending: false,
      outcome: 'idle',
      onSkip: jest.fn(),
      onConnectBank: jest.fn(),
      onCreateAccount: jest.fn(),
      onImportStatement: jest.fn(),
      onRetry: jest.fn(),
    })
    expect(view.getByText('Could not verify the first-run journey')).toBeTruthy()
  })

  it('hides the screen body during an access transition so the runtime can render the access destination', async () => {
    const view = await renderScreen({
      state: { status: 'access-transition' },
      pending: false,
      outcome: 'idle',
      onSkip: jest.fn(),
      onConnectBank: jest.fn(),
      onCreateAccount: jest.fn(),
      onImportStatement: jest.fn(),
      onRetry: jest.fn(),
    })
    expect(view.toJSON()).toBeNull()
  })
})

describe('OnboardingScreen for a user who is no longer required', () => {
  it('reaches the account step, which is where the journey ends', async () => {
    const onSkip = jest.fn()
    const view = await renderScreen({
      state: { status: 'loaded', view: completedView },
      pending: false,
      outcome: 'idle',
      onSkip,
      onConnectBank: jest.fn(),
      onCreateAccount: jest.fn(),
      onImportStatement: jest.fn(),
      onRetry: jest.fn(),
    })
    expect(view.getByText('Bring your financial plan together here.')).toBeTruthy()
    expect(view.queryByLabelText('Skip setup')).toBeNull()

    fireEvent.press(view.getByLabelText('Start setup'))
    await waitFor(() => expect(view.getByText('Step 2 of 4')).toBeTruthy())
    fireEvent.press(view.getByText('See everything in one place'))
    await waitFor(() => expect(view.getByLabelText('Continue').props.accessibilityState?.disabled).toBe(false))
    fireEvent.press(view.getByLabelText('Continue'))
    await waitFor(() => expect(view.getByText('Step 3 of 4')).toBeTruthy())
    fireEvent.press(view.getByLabelText('Continue'))
    await waitFor(() => expect(view.getByText('Step 4 of 4')).toBeTruthy())
    expect(view.getAllByLabelText('Connect bank account').length).toBe(1)
    fireEvent.press(view.getByLabelText('Connect bank account'))
    expect(view.getByLabelText('Connect bank account')).toBeTruthy()
  })

  it('says why setup could not be finished instead of failing silently', async () => {
    const view = await renderScreen({
      state: { status: 'loaded', view: newUserView },
      pending: false,
      completionFailure: 'demo',
      outcome: 'idle',
      onSkip: jest.fn(),
      onConnectBank: jest.fn(),
      onCreateAccount: jest.fn(),
      onImportStatement: jest.fn(),
      onRetry: jest.fn(),
    })

    expect(view.getByRole('alert', { name: /Demo profiles are read-only/ })).toBeTruthy()
  })
})

describe('OnboardingScreen after skipping the bank', () => {
  async function reachAccountStep(overrides: Partial<React.ComponentProps<typeof OnboardingScreen>> = {}) {
    const props = {
      state: { status: 'loaded' as const, view: newUserView },
      pending: false,
      outcome: 'idle' as const,
      onSkip: jest.fn(),
      onConnectBank: jest.fn(),
      onCreateAccount: jest.fn(),
      onImportStatement: jest.fn(),
      onRetry: jest.fn(),
      importAvailable: true,
      ...overrides,
    }
    const view = await renderScreen(props)
    await fireEvent.press(view.getByLabelText('Start setup'))
    await waitFor(() => expect(view.getByText('Step 2 of 4')).toBeTruthy())
    await fireEvent.press(view.getByText('See everything in one place'))
    await waitFor(() => expect(view.getByLabelText('Continue').props.accessibilityState?.disabled).toBe(false))
    await fireEvent.press(view.getByLabelText('Continue'))
    await waitFor(() => expect(view.getByText('Step 3 of 4')).toBeTruthy())
    await fireEvent.press(view.getByLabelText('Continue'))
    await waitFor(() => expect(view.getByText('Step 4 of 4')).toBeTruthy())
    return { view, props }
  }

  it('offers the example data on the account step, below the real ways in, and on no step before it', async () => {
    const early = await renderScreen({
      state: { status: 'loaded', view: newUserView }, pending: false, outcome: 'idle',
      onSkip: jest.fn(), onConnectBank: jest.fn(), onCreateAccount: jest.fn(), onImportStatement: jest.fn(), onRetry: jest.fn(),
    })
    expect(early.queryByText('example option: first_run')).toBeNull()
    await early.unmount()

    const { view, props } = await reachAccountStep()
    const isLast = () => {
      const drawn = JSON.stringify(view.toJSON())
      expect(drawn.indexOf('example option: first_run')).toBeGreaterThan(drawn.lastIndexOf('no-account-option-'))
      expect(drawn.match(/example option/g)).toHaveLength(1)
    }
    isLast()
    await fireEvent.press(view.getByLabelText('Skip setup'))
    await waitFor(() => expect(view.getByTestId('onboarding-no-bank')).toBeTruthy())
    isLast()
    // It is no way of finishing the setup.
    expect(props.onSkip).not.toHaveBeenCalled()
  })

  it('skipping on the account step offers the import and manual choices instead of finishing', async () => {
    const { view, props } = await reachAccountStep()

    await fireEvent.press(view.getByLabelText('Skip setup'))

    await waitFor(() => expect(view.getByText('Start without a bank')).toBeTruthy())
    expect(view.getByLabelText('Import a statement, A file exported from your bank')).toBeTruthy()
    expect(view.getByLabelText('Add an account by hand, A name and an optional balance')).toBeTruthy()
    expect(view.queryByLabelText('Skip setup')).toBeNull()
    expect(props.onSkip).not.toHaveBeenCalled()
  })

  it('each choice leads into its flow, and going on finishes setup', async () => {
    const { view, props } = await reachAccountStep()
    await fireEvent.press(view.getByLabelText('Skip setup'))
    await waitFor(() => expect(view.getByTestId('onboarding-no-bank')).toBeTruthy())

    await fireEvent.press(view.getByTestId('no-account-option-import'))
    expect(props.onImportStatement).toHaveBeenCalledTimes(1)
    await fireEvent.press(view.getByTestId('no-account-option-manual'))
    // Its Back comes back to this choice, not to the bank step.
    expect(props.onCreateAccount).toHaveBeenCalledWith('no-bank')

    await fireEvent.press(view.getByLabelText('Skip for now'))
    expect(props.onSkip).toHaveBeenCalledTimes(1)
  })

  it('Back returns from the choice to the bank step', async () => {
    const { view } = await reachAccountStep()
    await fireEvent.press(view.getByLabelText('Skip setup'))
    await waitFor(() => expect(view.getByTestId('onboarding-no-bank')).toBeTruthy())

    await fireEvent.press(view.getByLabelText('Back'))

    await waitFor(() => expect(view.getByLabelText('Add account manually')).toBeTruthy())
    expect(view.queryByTestId('onboarding-no-bank')).toBeNull()
    expect(view.getByText('Step 4 of 4')).toBeTruthy()
  })

  it('skipping on an earlier step still finishes setup straight away', async () => {
    const onSkip = jest.fn()
    const view = await renderScreen({
      state: { status: 'loaded', view: newUserView },
      pending: false,
      outcome: 'idle',
      onSkip,
      onConnectBank: jest.fn(),
      onCreateAccount: jest.fn(),
      onImportStatement: jest.fn(),
      onRetry: jest.fn(),
    })

    await fireEvent.press(view.getByLabelText('Skip setup'))

    expect(onSkip).toHaveBeenCalledTimes(1)
    expect(view.queryByTestId('onboarding-no-bank')).toBeNull()
  })

  it('a server that takes no statement files offers only the manual account', async () => {
    const { view } = await reachAccountStep({ importAvailable: false })
    await fireEvent.press(view.getByLabelText('Skip setup'))
    await waitFor(() => expect(view.getByTestId('onboarding-no-bank')).toBeTruthy())

    expect(view.queryByTestId('no-account-option-import')).toBeNull()
    expect(view.getByTestId('no-account-option-manual')).toBeTruthy()
  })

  it('the account step\'s own manual button says it came from the account step', async () => {
    const { view, props } = await reachAccountStep()
    await fireEvent.press(view.getByLabelText('Add account manually'))
    expect(props.onCreateAccount).toHaveBeenCalledWith('account')
  })

  it('coming back from the manual-account screen reopens where it was opened from', async () => {
    const choice = await renderScreen({
      state: { status: 'loaded', view: newUserView },
      pending: false,
      outcome: 'idle',
      onSkip: jest.fn(),
      onConnectBank: jest.fn(),
      onCreateAccount: jest.fn(),
      onImportStatement: jest.fn(),
      onRetry: jest.fn(),
      importAvailable: true,
      resumeAt: 'no-bank',
    })
    expect(choice.getByText('Step 4 of 4')).toBeTruthy()
    expect(choice.getByTestId('onboarding-no-bank')).toBeTruthy()
    choice.unmount()

    const account = await renderScreen({
      state: { status: 'loaded', view: newUserView },
      pending: false,
      outcome: 'idle',
      onSkip: jest.fn(),
      onConnectBank: jest.fn(),
      onCreateAccount: jest.fn(),
      onImportStatement: jest.fn(),
      onRetry: jest.fn(),
      resumeAt: 'account',
    })
    expect(account.getByText('Step 4 of 4')).toBeTruthy()
    expect(account.getByLabelText('Add account manually')).toBeTruthy()
    expect(account.queryByTestId('onboarding-no-bank')).toBeNull()
  })

  it('offers statement import alongside manual add before skipping the bank', async () => {
    const { view, props } = await reachAccountStep({ importAvailable: true })
    await fireEvent.press(view.getByTestId('no-account-option-import'))
    expect(props.onImportStatement).toHaveBeenCalledWith('account')
    expect(props.onSkip).not.toHaveBeenCalled()
  })

  it('hides initial statement import when file storage is unavailable', async () => {
    const { view } = await reachAccountStep({ importAvailable: false })
    expect(view.queryByTestId('no-account-option-import')).toBeNull()
    expect(view.getByLabelText('Add account manually')).toBeTruthy()
  })

})

describe('the first action after registration', () => {
  async function activation(overrides: Partial<React.ComponentProps<typeof OnboardingScreen>> = {}) {
    const props = {
      state: { status: 'loaded', view: newUserView },
      pending: false,
      outcome: 'idle',
      onSkip: jest.fn(),
      onConnectBank: jest.fn(),
      onCreateAccount: jest.fn(),
      onCreate: jest.fn(),
      onImportStatement: jest.fn(),
      onGoalsChosen: jest.fn(),
      onRetry: jest.fn(),
      afterIntro: true,
      importAvailable: true,
      introGoals: ['all_in_one'],
      ...overrides,
    } as const
    return { view: await renderScreen(props), props }
  }

  it('continues directly to bank setup with safety details and a manual alternative', async () => {
    const { view, props } = await activation()
    expect(view.getByText('Step 4 of 4')).toBeOnTheScreen()
    expect(view.getByText('Connect your bank')).toBeOnTheScreen()
    await fireEvent.press(view.getByText('How we protect your data'))
    // Over the step, which stays as it was.
    expect(view.getByText(/Open Banking under PSD2/)).toBeOnTheScreen()
    expect(view.getByText('Finish later')).toBeOnTheScreen()
    await fireEvent.press(view.getByText('Got it'))
    expect(view.queryByText(/Open Banking under PSD2/)).toBeNull()
    await fireEvent.press(view.getByText('Set up Enable Banking'))
    expect(props.onConnectBank).toHaveBeenCalledTimes(1)
    await fireEvent.press(view.getByText('Add an account manually'))
    expect(props.onCreateAccount).toHaveBeenCalledWith('account')
    await fireEvent.press(view.getByLabelText('Finish later'))
    expect(props.onSkip).toHaveBeenCalledTimes(1)
  })

  it('omits key setup for households already covered by an active credential', async () => {
    mockCredential = 'ready'
    const { view, props } = await activation()
    mockCredential = 'credential-required'
    expect(view.queryByText('Set up Enable Banking once')).toBeNull()
    await fireEvent.press(view.getByText('Choose your bank'))
    expect(props.onConnectBank).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['budget', 'Create a budget', 'budget'],
    ['investments_net_worth', 'Create a portfolio', 'portfolio'],
    ['financial_freedom', 'Create a goal', 'goal'],
  ])('opens the real form for a saved %s goal', async (goal, label, action) => {
    const { view, props } = await activation({ accountGoals: [goal] })
    await fireEvent.press(view.getByLabelText(label))
    expect(props.onCreate).toHaveBeenCalledWith(action)
    expect(props.onConnectBank).not.toHaveBeenCalled()
  })

  it('edits the goal without repeating registration and starts the card editor from its account', async () => {
    const { view, props } = await activation()
    await fireEvent.press(view.getByLabelText('Back'))
    await fireEvent.press(view.getByText('Manage a credit card'))
    expect(props.onGoalsChosen).toHaveBeenCalledWith(['credit_card'])
    await fireEvent.press(view.getByText('Add a card account'))
    expect(props.onCreateAccount).toHaveBeenCalledWith('account', 'card')
  })

  it('starts with an account for spending unless the member has one', async () => {
    const { view, props } = await activation({ introGoals: ['spending'] })
    await fireEvent.press(view.getByText('Add an account to import into'))
    expect(props.onImportStatement).toHaveBeenCalledWith('account')
    await view.unmount()
    const member = await activation({ introGoals: ['spending'], hasWritableAccount: true })
    await fireEvent.press(member.view.getByLabelText('Import a statement'))
    expect(member.props.onImportStatement).toHaveBeenCalledWith('account')
  })

  it('offers only permitted starting points when a choice was deferred', async () => {
    const { view } = await activation({
      introGoals: [],
      importAvailable: false,
      state: { status: 'loaded', view: { ...newUserView, skipActionAvailable: false } },
    })
    expect(view.getByText('Choose a starting point')).toBeOnTheScreen()
    expect(view.getByText('Add an account manually')).toBeOnTheScreen()
    expect(view.queryByText('Import a statement')).toBeNull()
    expect(view.queryByText('Add a portfolio')).toBeNull()
    expect(view.queryByText('Finish later')).toBeNull()
  })

  it('routes a SimpleFIN-only household to its own provider and keeps manual entry', async () => {
    const onSimplefin = jest.fn()
    const { view } = await activation({ enableBanking: false, onSimplefin })
    expect(view.queryByText('Set up Enable Banking once')).toBeNull()
    await fireEvent.press(view.getByText('Connect with SimpleFIN'))
    expect(onSimplefin).toHaveBeenCalledTimes(1)
    expect(view.getByText('Add an account manually')).toBeOnTheScreen()
  })

  it('falls back to manual entry when the server has no bank provider', async () => {
    const { view, props } = await activation({ enableBanking: false })
    expect(view.queryByText('Connect your bank')).toBeNull()
    await fireEvent.press(view.getByText('Add an account'))
    expect(props.onCreateAccount).toHaveBeenCalledWith('account')
  })

  it('does not present write actions to viewers', async () => {
    mockReadOnly = true
    const { view } = await activation()
    mockReadOnly = false
    expect(view.queryByText('Connect your bank')).toBeNull()
    expect(view.getByText('Go to Home')).toBeOnTheScreen()
  })
})
