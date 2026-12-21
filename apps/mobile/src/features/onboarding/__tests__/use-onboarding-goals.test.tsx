import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { renderHook, waitFor } from '@testing-library/react-native'
import type { ReactNode } from 'react'

import { userPreferencesQueryKey } from '@/features/preferences/use-user-preferences'

import { saveOnboardingGoals, useOnboardingGoalsUpload } from '../use-onboarding-goals'

/*
 * The signed-out intro asks for the goals before the account exists, so they wait on the phone.
 * Signed in, they are uploaded once while the account holds none, recorded, and the phone's copy
 * is forgotten.
 */

const GOALS_KEY = 'wondermoney.onboarding.goals'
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
type Product = { routeState: { status: string }; runtime: null | { epochId: number; apiClient: { read: jest.Mock; write: jest.Mock } } }
let mockProduct: Product
jest.mock('@/components/providers/product-runtime-provider', () => ({
  useProductRuntime: () => mockProduct,
}))

const signedIn = (epochId = 3): Product => ({
  routeState: { status: 'authenticated' },
  runtime: { epochId, apiClient: { read: mockRead, write: mockWrite } },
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
    mockRead.mockReset().mockImplementation(async () => ({ ...server }))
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

  it('keeps the phone\'s copy, and records nothing, when the account refuses the goals', async () => {
    mockStore.set(GOALS_KEY, JSON.stringify(['budget']))
    mockWrite.mockReset().mockRejectedValue(new Error('network'))

    const hook = await renderHook(() => useOnboardingGoalsUpload(), { wrapper: wrap(client) })

    await waitFor(() => expect(mockWrite).toHaveBeenCalled())
    await settle()
    expect(mockCapture).not.toHaveBeenCalled()
    expect(mockStore.get(GOALS_KEY)).toBe(JSON.stringify(['budget']))
    await hook.unmount()
  })
})

describe('saveOnboardingGoals', () => {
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
