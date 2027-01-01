import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, renderHook, waitFor } from '@testing-library/react-native'
import type { OnboardingGoal } from '@wondermoney/shared/onboarding-goals'
import type { ReactNode } from 'react'
import { I18nextProvider } from 'react-i18next'

import { userPreferencesQueryKey } from '@/features/preferences/use-user-preferences'
import { initMobileI18n } from '@/lib/i18n'

import { useGoalsDraft } from '../goal-options'
import { OnboardingScreen, type OnboardingScreenProps } from '../onboarding-screen'
import type { OnboardingJourneyView } from '../onboarding-view-model'
import {
  saveOnboardingGoals,
  useAccountOnboardingGoals,
  useIntroOnboardingGoals,
  useOnboardingGoalsUpload,
} from '../use-onboarding-goals'

/*
 * The goals step starts from the goals the account already holds (another device, an earlier pass
 * through onboarding), falling back to the intro's answer kept on the phone; showing them saves
 * nothing. The intro's answer is claimed by the first person signed in, so it reaches only their
 * account, and Skip leaves it to the upload, so a Skip pressed before the upload ran does not lose
 * it.
 */

const GOALS_KEY = 'wondermoney.onboarding.goals'
const ANALYTICS_PATH = '/v1/user/me/service-analytics'
const mockStore = new Map<string, string>()
jest.mock('expo-secure-store', () => ({
  getItemAsync: async (key: string) => mockStore.get(key) ?? null,
  setItemAsync: async (key: string, value: string) => {
    mockStore.set(key, value)
  },
  deleteItemAsync: async (key: string) => {
    mockStore.delete(key)
  },
}))

const mockCapture = jest.fn()
jest.mock('@/lib/telemetry/analytics', () => ({
  captureAnalyticsEvent: (...args: unknown[]) => mockCapture(...args),
}))

jest.mock('@/features/household/use-write-access', () => ({ useHouseholdWriteAccess: () => ({ access: 'allowed', demo: false, refetch: jest.fn() }) }))
jest.mock('@/features/example-data/example-data-option', () => ({ ExampleDataOption: () => null }))
jest.mock('@/features/navigation/demo-banner', () => ({ useProfileDemoFlag: () => false }))

type Preferences = { aiHidden: boolean; previewFeatures: boolean; dashboardLayout: []; onboardingGoals: string[] }
let server: Preferences
const mockRead = jest.fn()
const mockWrite = jest.fn()
type Runtime = { epochId: number; principalId: string; apiClient: { read: jest.Mock; write: jest.Mock } }
type Product = { routeState: { status: string }; runtime: null | Runtime }
let mockProduct: Product
jest.mock('@/components/providers/product-runtime-provider', () => ({
  useProductRuntime: () => mockProduct,
}))

const personA: Runtime = { epochId: 5, principalId: 'person-a', apiClient: { read: mockRead, write: mockWrite } }
const personB: Runtime = { epochId: 6, principalId: 'person-b', apiClient: { read: mockRead, write: mockWrite } }
const signedIn = (runtime: Runtime): Product => ({ routeState: { status: 'authenticated' }, runtime })
const signedOut: Product = { routeState: { status: 'signed-out' }, runtime: null }

const view: OnboardingJourneyView = {
  cards: [],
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

const LABELS: Record<OnboardingGoal, string> = {
  all_in_one: 'See everything in one place',
  spending: 'Understand where my money goes',
  budget: 'Build a better budget',
  credit_card: 'Keep my credit card under control',
  investments_net_worth: 'Track investments and net worth',
  financial_freedom: 'Plan for long-term goals',
  exploring: 'I\'m just exploring',
}

const ANALYTICS_ANSWER = { available: true, crashReportsEnabled: true, distinctId: null, enabled: true }

/** Waits for the async steps: reads, the phone's copy, the write. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

let client: QueryClient

const withClient = (queryClient: QueryClient) => {
  const Wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  Wrapper.displayName = 'Wrapper'
  return Wrapper
}

/** The screen with the goals the route hands it, read the way `OnboardingRoute` reads them. */
function RoutedScreen(props: OnboardingScreenProps) {
  const accountGoals = useAccountOnboardingGoals()
  const introGoals = useIntroOnboardingGoals()
  return <OnboardingScreen {...props} accountGoals={accountGoals} introGoals={introGoals} />
}

async function renderScreen(props: Partial<OnboardingScreenProps> = {}, { routed = false, queryClient = client } = {}) {
  const i18n = await initMobileI18n('en')
  const screenProps: OnboardingScreenProps = {
    state: { status: 'loaded', view },
    pending: false,
    outcome: 'idle',
    onSkip: jest.fn(),
    onConnectBank: jest.fn(),
    onCreateAccount: jest.fn(),
    onImportStatement: jest.fn(),
    onRetry: jest.fn(),
    onGoalsChosen: jest.fn(),
    ...props,
  }
  const wrap = (next: OnboardingScreenProps) => (
    <QueryClientProvider client={queryClient}>
      <I18nextProvider i18n={i18n}>
        {routed ? <RoutedScreen {...next} /> : <OnboardingScreen {...next} />}
      </I18nextProvider>
    </QueryClientProvider>
  )
  const screen = await render(wrap(screenProps))
  return { ...screen, rerenderWith: (next: Partial<OnboardingScreenProps>) => screen.rerender(wrap({ ...screenProps, ...next })) }
}

function ticked(screen: Awaited<ReturnType<typeof renderScreen>>): OnboardingGoal[] {
  return (Object.keys(LABELS) as OnboardingGoal[]).filter(
    (goal) => screen.getByLabelText(LABELS[goal]).props.accessibilityState?.checked === true,
  )
}

beforeEach(() => {
  mockStore.clear()
  mockCapture.mockReset()
  server = { aiHidden: false, previewFeatures: false, dashboardLayout: [], onboardingGoals: [] }
  mockRead.mockReset().mockImplementation(async (endpoint: { path: string }) => (
    endpoint.path === ANALYTICS_PATH ? ANALYTICS_ANSWER : { ...server }
  ))
  mockWrite.mockReset().mockImplementation(async (_endpoint, { body, commit }: { body: Partial<Preferences>; commit: (state: Preferences) => void }) => {
    Object.assign(server, body)
    commit({ ...server })
    return { ...server }
  })
  mockProduct = signedIn(personA)
  client = new QueryClient({ defaultOptions: { queries: { retry: 0 } } })
})
afterEach(() => client.clear())

describe('the goals step starts from the account\'s goals', () => {
  it('shows the goals the account holds ticked', async () => {
    const screen = await renderScreen({ accountGoals: ['credit_card', 'budget'] })
    await fireEvent.press(screen.getByLabelText('Start setup'))

    expect(ticked(screen)).toEqual(['budget', 'credit_card'])
    await screen.unmount()
  })

  it('ticks them once the account answers, while the person has not ticked anything', async () => {
    const screen = await renderScreen()
    await fireEvent.press(screen.getByLabelText('Start setup'))
    expect(ticked(screen)).toEqual([])

    await screen.rerenderWith({ accountGoals: ['spending'] })
    expect(ticked(screen)).toEqual(['spending'])
    await screen.unmount()
  })

  it('keeps what the person ticked when the account answers afterwards', async () => {
    const screen = await renderScreen()
    await fireEvent.press(screen.getByLabelText('Start setup'))
    await fireEvent.press(screen.getByLabelText(LABELS.exploring))

    await screen.rerenderWith({ accountGoals: ['spending'] })
    expect(ticked(screen)).toEqual(['exploring'])
    await screen.unmount()
  })

  it('changes start from the account\'s goals, and Continue hands on the result', async () => {
    const onGoalsChosen = jest.fn()
    const screen = await renderScreen({ accountGoals: ['budget'], onGoalsChosen })
    await fireEvent.press(screen.getByLabelText('Start setup'))
    await fireEvent.press(screen.getByLabelText(LABELS.spending))
    await fireEvent.press(screen.getByLabelText('Continue'))

    expect(onGoalsChosen.mock.calls).toEqual([[['budget', 'spending']]])
    await screen.unmount()
  })

  it('ignores goals this build does not know', async () => {
    const screen = await renderScreen({ accountGoals: ['a_goal_from_later', 'budget'] })
    await fireEvent.press(screen.getByLabelText('Start setup'))

    expect(ticked(screen)).toEqual(['budget'])
    await screen.unmount()
  })

  it.each([
    ['the account\'s goals', ['credit_card', 'budget'], ['budget', 'credit_card']],
    ['a goal from a newer build beside them', ['a_goal_from_later', 'budget'], ['budget']],
  ])('saves and records no goals when the person continues with %s unchanged', async (_name, held, shown) => {
    server.onboardingGoals = held
    const screen = await renderScreen(
      { onGoalsChosen: (goals) => { void saveOnboardingGoals(personA as never, client, goals) } },
      { routed: true },
    )
    await fireEvent.press(screen.getByLabelText('Start setup'))
    await waitFor(() => expect(ticked(screen)).toEqual(shown))
    await fireEvent.press(screen.getByLabelText('Continue'))
    await settle()

    expect(mockWrite).not.toHaveBeenCalled()
    expect(mockCapture.mock.calls.filter(([event]) => event === 'onboarding_goals_selected')).toEqual([])
    expect(server.onboardingGoals).toEqual(held)
    await screen.unmount()
  })

  it('knows no account goals while signed out', async () => {
    mockProduct = signedOut
    const account = await renderHook(() => useAccountOnboardingGoals(), { wrapper: withClient(client) })
    await settle()

    expect(account.result.current).toBeUndefined()
    expect(mockRead).not.toHaveBeenCalled()
    await account.unmount()
  })
})

describe('the fallback to the intro\'s answer', () => {
  it('the draft prefers the account\'s goals, then the intro\'s', async () => {
    const draft = await renderHook(
      ({ account, intro }: { account?: readonly string[]; intro: readonly OnboardingGoal[] }) => useGoalsDraft(account, intro),
      { initialProps: { account: [] as readonly string[], intro: ['financial_freedom'] as readonly OnboardingGoal[] } },
    )
    expect(draft.result.current[0]).toEqual(['financial_freedom'])

    await draft.rerender({ account: ['spending'], intro: ['financial_freedom'] })
    expect(draft.result.current[0]).toEqual(['spending'])
    await draft.unmount()
  })

  it.each([
    ['nobody has claimed it yet', JSON.stringify(['financial_freedom']), ['financial_freedom']],
    ['this person claimed it', JSON.stringify({ goals: ['financial_freedom'], principalId: 'person-a' }), ['financial_freedom']],
    ['another person claimed it', JSON.stringify({ goals: ['financial_freedom'], principalId: 'person-b' }), []],
  ])('offers the intro\'s answer only when %s', async (_name, stored, expected) => {
    mockStore.set(GOALS_KEY, stored)
    const intro = await renderHook(() => useIntroOnboardingGoals())
    await settle()

    expect(intro.result.current).toEqual(expected)
    expect(mockStore.get(GOALS_KEY)).toBe(stored)
    await intro.unmount()
  })

  it('offers nothing while signed out', async () => {
    mockStore.set(GOALS_KEY, JSON.stringify(['financial_freedom']))
    mockProduct = signedOut
    const intro = await renderHook(() => useIntroOnboardingGoals())
    await settle()

    expect(intro.result.current).toEqual([])
    await intro.unmount()
  })
})

describe('the intro\'s answer belongs to the first person signed in', () => {
  it('is claimed for them as soon as they are signed in, before the account answers', async () => {
    mockStore.set(GOALS_KEY, JSON.stringify(['budget']))
    mockRead.mockImplementation(() => new Promise(() => undefined))

    const upload = await renderHook(() => useOnboardingGoalsUpload(), { wrapper: withClient(client) })
    await waitFor(() => expect(mockStore.get(GOALS_KEY)).toBe(JSON.stringify({ goals: ['budget'], principalId: 'person-a' })))
    expect(mockWrite).not.toHaveBeenCalled()
    await upload.unmount()
  })

  it('is uploaded when the person who claimed it signs in again', async () => {
    mockStore.set(GOALS_KEY, JSON.stringify({ goals: ['budget'], principalId: 'person-a' }))

    const upload = await renderHook(() => useOnboardingGoalsUpload(), { wrapper: withClient(client) })
    await waitFor(() => expect(mockStore.has(GOALS_KEY)).toBe(false))
    expect(mockWrite.mock.calls.map(([, { body }]) => body)).toEqual([{ onboardingGoals: ['budget'] }])
    await upload.unmount()
  })

  it('reaches nobody else: A\'s upload fails, A skips, the session expires, B signs in', async () => {
    // The signed-out intro kept the answer; A signs up, and every upload fails this session.
    mockStore.set(GOALS_KEY, JSON.stringify(['credit_card', 'budget']))
    mockWrite.mockReset().mockRejectedValue(new Error('network'))
    const clientA = new QueryClient({ defaultOptions: { queries: { retry: 0 } } })
    const uploadA = await renderHook(() => useOnboardingGoalsUpload(), { wrapper: withClient(clientA) })
    await waitFor(() => expect(mockWrite).toHaveBeenCalledTimes(1))
    await settle()

    // A skips setup.
    const onSkip = jest.fn()
    const screenA = await renderScreen({ afterIntro: true, onSkip }, { queryClient: clientA })
    await fireEvent.press(screenA.getByLabelText('Finish later'))
    await settle()
    expect(onSkip).toHaveBeenCalledTimes(1)
    await screenA.unmount()

    // The app is closed and A's session expires; it restarts signed out, so no sign-out is seen.
    await uploadA.unmount()
    clientA.clear()
    mockWrite.mockReset().mockImplementation(async (_endpoint, { body, commit }: { body: Partial<Preferences>; commit: (state: Preferences) => void }) => {
      Object.assign(server, body)
      commit({ ...server })
      return { ...server }
    })
    mockProduct = signedOut
    const clientB = new QueryClient({ defaultOptions: { queries: { retry: 0 } } })
    const uploadB = await renderHook(() => useOnboardingGoalsUpload(), { wrapper: withClient(clientB) })
    await settle()

    // B signs in on the same phone and goes through setup.
    mockProduct = signedIn(personB)
    await uploadB.rerender({})
    const screenB = await renderScreen({}, { routed: true, queryClient: clientB })
    await waitFor(() => expect(mockRead.mock.calls.length).toBeGreaterThanOrEqual(4))
    await settle()
    await fireEvent.press(screenB.getByLabelText('Start setup'))

    expect(ticked(screenB)).toEqual([])
    expect(mockWrite).not.toHaveBeenCalled()
    expect(mockCapture.mock.calls.filter(([event]) => event === 'onboarding_goals_selected')).toEqual([])
    expect(mockStore.has(GOALS_KEY)).toBe(false)
    await screenB.unmount()
    await uploadB.unmount()
    clientB.clear()
  })
})

describe('Skip and the intro\'s answer', () => {
  it('intro goals followed by an immediate Skip still reach the account', async () => {
    // The intro kept the answer; the person signs up and skips setup before the upload has run.
    mockStore.set(GOALS_KEY, JSON.stringify(['credit_card', 'budget']))
    let answer: (value: unknown) => void = () => undefined
    mockRead.mockImplementation((endpoint: { path: string }) => (
      endpoint.path === ANALYTICS_PATH ? new Promise((resolve) => { answer = resolve }) : Promise.resolve({ ...server })
    ))
    const upload = await renderHook(() => useOnboardingGoalsUpload(), { wrapper: withClient(client) })
    await waitFor(() => expect(mockRead).toHaveBeenCalledTimes(2))

    const onSkip = jest.fn()
    const screen = await renderScreen({ afterIntro: true, onSkip })
    await fireEvent.press(screen.getByLabelText('Finish later'))
    await settle()
    expect(onSkip).toHaveBeenCalledTimes(1)
    expect(mockWrite).not.toHaveBeenCalled()
    expect(mockStore.get(GOALS_KEY)).toBe(JSON.stringify({ goals: ['credit_card', 'budget'], principalId: 'person-a' }))

    answer(ANALYTICS_ANSWER)
    await waitFor(() => expect(mockStore.has(GOALS_KEY)).toBe(false))
    expect(mockWrite.mock.calls.map(([, { body }]) => body)).toEqual([{ onboardingGoals: ['credit_card', 'budget'] }])
    expect(mockCapture.mock.calls.filter(([event]) => event === 'onboarding_goals_selected')).toEqual([['onboarding_goals_selected', { goals: ['credit_card', 'budget'] }]])
    expect(client.getQueryData<Preferences>(userPreferencesQueryKey(5))?.onboardingGoals).toEqual(['credit_card', 'budget'])
    await screen.unmount()
    await upload.unmount()
  })
})
