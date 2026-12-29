import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, renderHook, waitFor } from '@testing-library/react-native'
import { dashboardLayoutForGoals, mergeDashboardLayout } from '@wondermoney/shared/dashboard-layout'
import type { ReactNode } from 'react'
import { I18nextProvider } from 'react-i18next'

import { userPreferencesQueryKey } from '@/features/preferences/use-user-preferences'
import { initMobileI18n } from '@/lib/i18n'

import { OnboardingScreen } from '../onboarding-screen'
import type { OnboardingJourneyView } from '../onboarding-view-model'
import { saveOnboardingGoals, useOnboardingGoalsUpload } from '../use-onboarding-goals'

/*
 * The signed-out intro asks for the goals before the account exists, so they wait on the phone.
 * Signed in, they are uploaded once while the account holds none, recorded, and the phone's copy
 * is forgotten.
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

const mockDemo = { value: false as boolean | undefined }
jest.mock('@/features/navigation/demo-banner', () => ({ useProfileDemoFlag: () => mockDemo.value }))

type Preferences = { aiHidden: boolean; previewFeatures: boolean; dashboardLayout: []; onboardingGoals: string[] }
let server: Preferences
const mockRead = jest.fn()
const mockWrite = jest.fn()
type Product = { routeState: { status: string }; runtime: null | { epochId: number; principalId: string; apiClient: { read: jest.Mock; write: jest.Mock } } }
let mockProduct: Product
jest.mock('@/components/providers/product-runtime-provider', () => ({
  useProductRuntime: () => mockProduct,
}))

const signedIn = (epochId = 3): Product => ({
  routeState: { status: 'authenticated' },
  runtime: { epochId, principalId: `person-${epochId}`, apiClient: { read: mockRead, write: mockWrite } },
})

const wrap = (client: QueryClient) => {
  const Wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>
  Wrapper.displayName = 'Wrapper'
  return Wrapper
}

/** Waits for the upload's async steps: the read, the phone's copy, the write. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

describe('useOnboardingGoalsUpload', () => {
  let client: QueryClient
  beforeEach(() => {
    mockStore.clear()
    mockCapture.mockReset()
    mockDemo.value = false
    server = { aiHidden: false, previewFeatures: false, dashboardLayout: [], onboardingGoals: [] }
    mockRead.mockReset().mockImplementation(async (endpoint: { path: string }) => (
      endpoint.path === ANALYTICS_PATH ? { available: true, crashReportsEnabled: true, distinctId: null, enabled: true } : { ...server }
    ))
    mockWrite.mockReset().mockImplementation(async (_endpoint, { body, commit }: { body: Partial<Preferences>; commit: (state: Preferences) => void }) => {
      Object.assign(server, body)
      commit({ ...server })
      return { ...server }
    })
    mockProduct = signedIn()
    client = new QueryClient({ defaultOptions: { queries: { retry: 0 } } })
  })
  afterEach(() => client.clear())

  it('uploads the goals the intro kept while the account holds none, records them and forgets the copy', async () => {
    mockStore.set(GOALS_KEY, JSON.stringify(['credit_card', 'budget']))

    const hook = await renderHook(() => useOnboardingGoalsUpload(), { wrapper: wrap(client) })

    await waitFor(() => expect(mockCapture).toHaveBeenCalled())
    await waitFor(() => expect(mockStore.has(GOALS_KEY)).toBe(false))
    expect(mockWrite).toHaveBeenCalledTimes(1)
    expect(mockWrite.mock.calls[0]?.[1].body).toEqual({ onboardingGoals: ['credit_card', 'budget'] })
    expect(mockCapture.mock.calls).toEqual([['onboarding_goals_selected', { goals: ['credit_card', 'budget'] }]])
    expect(client.getQueryData<Preferences>(userPreferencesQueryKey(3))?.onboardingGoals).toEqual(['credit_card', 'budget'])

    await hook.rerender({})
    await settle()
    expect(mockWrite).toHaveBeenCalledTimes(1)
    await hook.unmount()
  })

  it('leaves goals the account already holds, and forgets the phone\'s copy', async () => {
    server.onboardingGoals = ['spending']
    mockStore.set(GOALS_KEY, JSON.stringify(['credit_card']))

    const hook = await renderHook(() => useOnboardingGoalsUpload(), { wrapper: wrap(client) })

    await waitFor(() => expect(mockStore.has(GOALS_KEY)).toBe(false))
    expect(mockWrite).not.toHaveBeenCalled()
    expect(mockCapture).not.toHaveBeenCalled()
    await hook.unmount()
  })

  it('uploads nothing when the phone kept no goal this build knows', async () => {
    mockStore.set(GOALS_KEY, JSON.stringify(['a_goal_from_later']))

    const hook = await renderHook(() => useOnboardingGoalsUpload(), { wrapper: wrap(client) })

    await waitFor(() => expect(mockRead).toHaveBeenCalled())
    await settle()
    expect(mockWrite).not.toHaveBeenCalled()
    expect(mockCapture).not.toHaveBeenCalled()
    await hook.unmount()
  })

  it('does nothing for the demo account, or while signed out', async () => {
    mockStore.set(GOALS_KEY, JSON.stringify(['budget']))
    mockDemo.value = true
    const demo = await renderHook(() => useOnboardingGoalsUpload(), { wrapper: wrap(client) })
    await waitFor(() => expect(mockRead).toHaveBeenCalled())
    await settle()
    await demo.unmount()

    mockProduct = { routeState: { status: 'signed-out' }, runtime: null }
    mockDemo.value = undefined
    const signedOut = await renderHook(() => useOnboardingGoalsUpload(), { wrapper: wrap(new QueryClient()) })
    await settle()
    await signedOut.unmount()

    expect(mockWrite).not.toHaveBeenCalled()
    expect(mockStore.get(GOALS_KEY)).toBe(JSON.stringify(['budget']))
  })

  it('waits for the account\'s analytics answer, so the person is identified before the goals are recorded', async () => {
    mockStore.set(GOALS_KEY, JSON.stringify(['budget']))
    let answer: (value: unknown) => void = () => undefined
    mockRead.mockImplementation((endpoint: { path: string }) => (
      endpoint.path === ANALYTICS_PATH ? new Promise((resolve) => { answer = resolve }) : Promise.resolve({ ...server })
    ))

    const hook = await renderHook(() => useOnboardingGoalsUpload(), { wrapper: wrap(client) })
    await waitFor(() => expect(mockRead).toHaveBeenCalledTimes(2))
    await settle()
    expect(mockWrite).not.toHaveBeenCalled()

    answer({ available: true, crashReportsEnabled: true, distinctId: null, enabled: true })
    await waitFor(() => expect(mockWrite).toHaveBeenCalledTimes(1))
    await hook.unmount()
  })

  it('forgets an answer it could not upload when the person signs out, so the next account gets nothing', async () => {
    mockStore.set(GOALS_KEY, JSON.stringify(['budget']))
    mockWrite.mockRejectedValueOnce(new Error('network'))
    const hook = await renderHook(() => useOnboardingGoalsUpload(), { wrapper: wrap(client) })
    await waitFor(() => expect(mockWrite).toHaveBeenCalledTimes(1))
    await settle()
    expect(mockStore.get(GOALS_KEY)).toBe(JSON.stringify({ goals: ['budget'], principalId: 'person-3' }))

    mockProduct = { routeState: { status: 'signed-out' }, runtime: null }
    await hook.rerender({})
    await waitFor(() => expect(mockStore.has(GOALS_KEY)).toBe(false))

    mockProduct = signedIn(4)
    await hook.rerender({})
    await waitFor(() => expect(mockRead.mock.calls.length).toBeGreaterThanOrEqual(4))
    await settle()
    expect(mockWrite).toHaveBeenCalledTimes(1)
    expect(mockCapture).not.toHaveBeenCalled()
    await hook.unmount()
  })

  it('keeps the phone\'s copy, and records nothing, when the account refuses the goals', async () => {
    mockStore.set(GOALS_KEY, JSON.stringify(['budget']))
    mockWrite.mockReset().mockRejectedValue(new Error('network'))

    const hook = await renderHook(() => useOnboardingGoalsUpload(), { wrapper: wrap(client) })

    await waitFor(() => expect(mockWrite).toHaveBeenCalled())
    await settle()
    expect(mockCapture).not.toHaveBeenCalled()
    expect(mockStore.get(GOALS_KEY)).toBe(JSON.stringify({ goals: ['budget'], principalId: 'person-3' }))
    await hook.unmount()
  })
})

describe('the signed-in goals step and the next account on this phone', () => {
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

  beforeEach(() => {
    mockStore.clear()
    mockCapture.mockReset()
    mockDemo.value = false
    server = { aiHidden: false, previewFeatures: false, dashboardLayout: [], onboardingGoals: [] }
    mockRead.mockReset().mockImplementation(async (endpoint: { path: string }) => (
      endpoint.path === ANALYTICS_PATH ? { available: true, crashReportsEnabled: true, distinctId: null, enabled: true } : { ...server }
    ))
    mockWrite.mockReset()
  })

  it('uploads nothing for B after A ticks goals and skips setup', async () => {
    // A, signed in, ticks two goals and skips setup without continuing.
    const i18n = await initMobileI18n('en')
    const screen = await render(
      <I18nextProvider i18n={i18n}>
        <OnboardingScreen
          state={{ status: 'loaded', view }}
          pending={false}
          outcome="idle"
          onSkip={jest.fn()}
          onConnectBank={jest.fn()}
          onCreateAccount={jest.fn()}
          onImportStatement={jest.fn()}
          onRetry={jest.fn()}
          onGoalsChosen={jest.fn()}
        />
      </I18nextProvider>,
    )
    await fireEvent.press(screen.getByLabelText('Start setup'))
    await fireEvent.press(screen.getByLabelText('Keep my credit card under control'))
    await fireEvent.press(screen.getByLabelText('Build a better budget'))
    await fireEvent.press(screen.getByLabelText('Skip setup'))
    await settle()
    await screen.unmount()
    expect(mockStore.has(GOALS_KEY)).toBe(false)

    // A signs out; B signs in on the same phone.
    mockProduct = signedIn(9)
    const b = await renderHook(() => useOnboardingGoalsUpload(), { wrapper: wrap(new QueryClient()) })
    await waitFor(() => expect(mockRead).toHaveBeenCalledTimes(2))
    await settle()

    expect(mockWrite).not.toHaveBeenCalled()
    expect(mockCapture.mock.calls).toEqual([
      ['onboarding_step_viewed', { step: 'welcome' }],
      ['onboarding_step_viewed', { step: 'goals' }],
      ['onboarding_step_skipped', { step: 'goals' }],
    ])
    await b.unmount()
  })
})

describe('saveOnboardingGoals', () => {
  it('saves and records nothing again when the account already holds these goals', async () => {
    const runtime = signedIn().runtime!
    const queryClient = new QueryClient()
    queryClient.setQueryData(userPreferencesQueryKey(runtime.epochId), { ...server, onboardingGoals: ['credit_card'] })
    mockWrite.mockReset()
    mockCapture.mockReset()
    mockStore.set(GOALS_KEY, JSON.stringify(['credit_card']))

    await expect(saveOnboardingGoals(runtime as never, queryClient, ['credit_card'])).resolves.toBe(false)

    expect(mockWrite).not.toHaveBeenCalled()
    expect(mockCapture).not.toHaveBeenCalled()
    expect(mockStore.has(GOALS_KEY)).toBe(false)
  })

  it('keeps the home layout the account set from the goals, so the first Home already shows it', async () => {
    const runtime = signedIn().runtime!
    const queryClient = new QueryClient()
    const key = userPreferencesQueryKey(runtime.epochId)
    queryClient.setQueryData(key, { aiHidden: false, previewFeatures: false, dashboardLayout: [], onboardingGoals: [] })
    mockStore.set(GOALS_KEY, JSON.stringify(['credit_card']))
    // The API answers with the layout it saved for a new person's first goals.
    mockWrite.mockReset().mockImplementation(async (_endpoint, { body, commit }: { body: { onboardingGoals: string[] }; commit: (state: unknown) => void }) => {
      const state = {
        aiHidden: false,
        previewFeatures: false,
        dashboardLayout: dashboardLayoutForGoals(body.onboardingGoals),
        onboardingGoals: body.onboardingGoals,
      }
      commit(state)
      return state
    })

    await expect(saveOnboardingGoals(runtime as never, queryClient, ['credit_card'])).resolves.toBe(true)

    const cached = queryClient.getQueryData<{ dashboardLayout: { id: string; hidden: boolean }[] }>(key)
    expect(mergeDashboardLayout(cached?.dashboardLayout).slice(0, 3).map((entry) => entry.id)).toEqual([
      'net-worth',
      'credit-cards',
      'this-month',
    ])
  })

  it('saves and records nothing without a goal this build knows', async () => {
    const runtime = signedIn().runtime!
    mockWrite.mockReset()
    mockCapture.mockReset()

    await expect(saveOnboardingGoals(runtime as never, new QueryClient(), [])).resolves.toBe(false)
    await expect(saveOnboardingGoals(runtime as never, new QueryClient(), ['a_goal_from_later'])).resolves.toBe(false)

    expect(mockWrite).not.toHaveBeenCalled()
    expect(mockCapture).not.toHaveBeenCalled()
  })
})
