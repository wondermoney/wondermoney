import { act, renderHook } from '@testing-library/react-native'
import { AppState, type AppStateStatus } from 'react-native'

import { useReportOverlay } from '@/components/ui/open-overlays'
import { endExampleVisit, startExampleVisit } from '@/features/example-data/example-visit'
import { RATING_PROGRESS_KEY, RATING_REQUEST_KEY } from '@/lib/rating/rating-record'
import { noteFailure, resetFailures } from '@/lib/rating/run-failures'

import { AFTER_OPENING_MS, QUIET_MS, type RatingPromptHome, useRatingPrompt } from './use-rating-prompt'

let mockFocused = true
let mockFetching = 0
let mockDemo: boolean | undefined = false
let mockOnboarding: { required: boolean; completed: boolean } | undefined
let mockLock: { isLoaded: boolean; enabled: boolean } | null
const mockStore = new Map<string, string>()
let mockWritable = true
const mockStoreReview = { isAvailableAsync: jest.fn(), requestReview: jest.fn() }
const mockCapture = jest.fn()

jest.mock('expo-router', () => ({ useIsFocused: () => mockFocused }))
jest.mock('@tanstack/react-query', () => ({ ...jest.requireActual('@tanstack/react-query'), useIsFetching: () => mockFetching }))
jest.mock('@/features/navigation/demo-banner', () => ({ useProfileDemoFlag: () => mockDemo }))
jest.mock('@/features/onboarding/use-onboarding-bootstrap', () => ({ useOnboardingBootstrap: () => ({ data: mockOnboarding && { onboarding: mockOnboarding } }) }))
jest.mock('@/components/providers/app-lock-provider', () => ({ useOptionalAppLock: () => mockLock }))
jest.mock('@/lib/telemetry/analytics', () => ({ captureAnalyticsEvent: (...args: unknown[]) => mockCapture(...args) }))
jest.mock('expo-application', () => ({ nativeApplicationVersion: '1.2.0' }))
jest.mock('expo', () => ({ requireOptionalNativeModule: (name: string) => (name === 'ExpoStoreReview' ? {} : null) }))
jest.mock('expo-store-review', () => mockStoreReview)
jest.mock('expo-secure-store', () => ({
  getItem: (key: string) => mockStore.get(key) ?? null,
  setItem: (key: string, value: string) => { if (!mockWritable) throw new Error('keychain'); mockStore.set(key, value) },
}))

const HOME: RatingPromptHome = { loaded: true, trouble: false, synced: true }

let overlay = false
let goTo: (state: AppStateStatus) => void
const renderPrompt = () => renderHook((home: RatingPromptHome) => {
  useReportOverlay(overlay)
  return useRatingPrompt(home)
}, { initialProps: HOME })
const pass = (ms: number) => act(async () => { await jest.advanceTimersByTimeAsync(ms) })
const asked = () => mockStoreReview.requestReview.mock.calls.length

beforeEach(() => {
  jest.useFakeTimers({ now: new Date(2026, 11, 28, 12) })
  mockFocused = true
  mockFetching = 0
  mockDemo = false
  mockOnboarding = { required: false, completed: true }
  mockLock = { isLoaded: true, enabled: false }
  mockWritable = true
  overlay = false
  mockStore.clear()
  mockStore.set(RATING_PROGRESS_KEY, '{"days":3}')
  mockCapture.mockClear()
  mockStoreReview.isAvailableAsync.mockReset().mockResolvedValue(true)
  mockStoreReview.requestReview.mockReset().mockResolvedValue(undefined)
  resetFailures()
  const listeners = new Set<(state: AppStateStatus) => void>()
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_type, listener) => {
    listeners.add(listener as (state: AppStateStatus) => void)
    return { remove: () => listeners.delete(listener as (state: AppStateStatus) => void) } as never
  })
  goTo = (state) => listeners.forEach((listener) => listener(state))
})
afterEach(() => {
  jest.useRealTimers()
  jest.restoreAllMocks()
})

describe('useRatingPrompt', () => {
  it('asks the system once Home has been quiet, not as the app opens, and only once', async () => {
    const { rerender } = await renderPrompt()
    await pass(AFTER_OPENING_MS - 1)
    expect(asked()).toBe(0)
    await pass(1)
    expect(asked()).toBe(1)
    expect(JSON.parse(mockStore.get(RATING_REQUEST_KEY)!)).toEqual({ version: '1.2.0', day: '2026-12-28' })
    expect(mockCapture.mock.calls).toEqual([['rating_prompt_requested']])

    // Leaving Home and coming back, for days, in the same version.
    mockFocused = false
    await rerender(HOME)
    mockFocused = true
    await rerender(HOME)
    await pass(30 * 24 * 60 * 60 * 1000)
    expect(asked()).toBe(1)
  })

  it('asks a few seconds after coming back to Home, when the app has been open for a while', async () => {
    mockFocused = false
    const { rerender } = await renderPrompt()
    await pass(60_000)
    mockFocused = true
    await rerender(HOME)
    await pass(QUIET_MS - 1)
    expect(asked()).toBe(0)
    await pass(1)
    expect(asked()).toBe(1)
  })

  it('waits for the person to stop touching Home', async () => {
    const { result } = await renderPrompt()
    await pass(AFTER_OPENING_MS - 1000)
    await act(() => result.current.onTouch())
    await pass(QUIET_MS - 1)
    expect(asked()).toBe(0)
    await pass(1)
    expect(asked()).toBe(1)
  })

  it('asks after an import on this phone, without a bank', async () => {
    mockStore.set(RATING_PROGRESS_KEY, '{"days":3,"imported":true}')
    const { rerender } = await renderPrompt()
    await rerender({ ...HOME, synced: false })
    await pass(60_000)
    expect(asked()).toBe(1)
  })

  it.each<[string, () => void]>([
    ['on another screen, a form or the example', () => { mockFocused = false }],
    ['while Home is loading', () => { mockFetching = 1 }],
    ['in the demo', () => { mockDemo = true }],
    ['before the account is known', () => { mockDemo = undefined }],
    ['during onboarding', () => { mockOnboarding = { required: true, completed: false } }],
    ['before onboarding is known to be done', () => { mockOnboarding = undefined }],
    ['under a sheet or a menu', () => { overlay = true }],
    ['with the app lock on', () => { mockLock = { isLoaded: true, enabled: true } }],
    ['before the app lock is known', () => { mockLock = { isLoaded: false, enabled: false } }],
    ['after something failed in this run of the app', () => noteFailure(new Error('import'))],
    ['with fewer than three days', () => { mockStore.set(RATING_PROGRESS_KEY, '{"days":2,"lastDay":"2026-12-28"}') }],
    ['twice in one version', () => { mockStore.set(RATING_REQUEST_KEY, '{"version":"1.2.0","day":"2026-01-01"}') }],
    ['when the request cannot be written down first', () => { mockWritable = false }],
    ['without the system prompt', () => { mockStoreReview.isAvailableAsync.mockResolvedValue(false) }],
  ])('never asks %s', async (_when, arrange) => {
    arrange()
    await renderPrompt()
    await pass(120_000)
    expect(asked()).toBe(0)
    expect(mockCapture).not.toHaveBeenCalled()
  })

  it('never asks while the example data is open', async () => {
    startExampleVisit('home')
    mockCapture.mockClear()
    await renderPrompt()
    await pass(120_000)
    expect(asked()).toBe(0)
    await act(() => endExampleVisit())
  })

  it.each<[string, Partial<RatingPromptHome>]>([
    ['without the figures', { loaded: false }],
    ['with a problem on Home', { trouble: true }],
    ['with neither a sync nor an import', { synced: false }],
  ])('never asks %s', async (_when, home) => {
    const { rerender } = await renderPrompt()
    await rerender({ ...HOME, ...home })
    await pass(120_000)
    expect(asked()).toBe(0)
  })

  it('starts over when the app leaves the foreground', async () => {
    await renderPrompt()
    await pass(AFTER_OPENING_MS - 1)
    await act(() => goTo('background'))
    await pass(60 * 60 * 1000)
    expect(asked()).toBe(0)
    await act(() => goTo('active'))
    await pass(AFTER_OPENING_MS - 1)
    expect(asked()).toBe(0)
    await pass(1)
    expect(asked()).toBe(1)
  })

  it('does not ask someone who moved on while the module answered', async () => {
    let answer!: (available: boolean) => void
    mockStoreReview.isAvailableAsync.mockReturnValue(new Promise((resolve) => { answer = resolve }))
    const { rerender } = await renderPrompt()
    await pass(AFTER_OPENING_MS)
    mockFocused = false
    await rerender(HOME)
    await act(async () => answer(true))
    expect(asked()).toBe(0)
    expect(mockStore.has(RATING_REQUEST_KEY)).toBe(false)
  })

  it('stops waiting when Home goes away (signing out, the app lock)', async () => {
    const { unmount } = await renderPrompt()
    await pass(AFTER_OPENING_MS - 1)
    await unmount()
    await pass(120_000)
    expect(asked()).toBe(0)
  })
})
