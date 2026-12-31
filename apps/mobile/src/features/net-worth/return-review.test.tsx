import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render, waitFor } from '@testing-library/react-native'
import { recordVisit, VISIT_KEY } from '@wondermoney/shared/return-visit'
import * as SecureStore from 'expo-secure-store'
import { I18nextProvider } from 'react-i18next'
import { AppState, type AppStateStatus, ScrollView } from 'react-native'

import { AppSessionProvider } from '@/components/providers/app-session-context'
import { AuthenticatedRouteBoundary } from '@/components/providers/authenticated-route-boundary'
import { ProductRuntimeProvider } from '@/components/providers/product-runtime-provider'
import { OnboardingGate } from '@/features/onboarding/onboarding-gate'
import { initMobileI18n } from '@/lib/i18n'
import { useCardViewport } from '@/lib/telemetry/use-card-viewport'

import { ReturnReview } from './return-review'
import { ReturnVisitProvider, useReturnVisit } from './return-visit-provider'

const mockStored = new Map<string, string>()
let mockScope: string
let mockPath: string
let mockCount: number
let mockError: boolean
const mockTrack = jest.fn()
const mockNavigate = jest.fn()
jest.mock('expo-secure-store', () => ({
  getItem: (key: string) => mockStored.get(key) ?? null,
  setItem: (key: string, value: string) => { mockStored.set(key, value) },
}))
jest.mock('expo-router', () => ({
  usePathname: () => mockPath, useGlobalSearchParams: () => ({}), useRouter: () => ({ replace: mockNavigate }),
}))
jest.mock('@/lib/auth/provision-app-user', () => ({ provisionAppUser: async () => ({ joinScope: 'a'.repeat(64) }) }))
jest.mock('@/components/providers/server-switch-provider', () => ({ useServerSwitch: () => ({ apiBaseUrl: 'local' }) }))
jest.mock('@/features/self/use-self-resource', () => ({ useProfile: () => ({
  isFetchedAfterMount: true, isSuccess: true, data: { profile: { demo: false, reviewScope: mockScope } },
}) }))
jest.mock('@/features/transactions/use-transaction-review-summary', () => ({
  useTransactionReviewSummary: () => ({ data: { count: mockCount }, isFetchedAfterMount: true, isSuccess: !mockError }),
}))
jest.mock('@/lib/telemetry/analytics', () => ({ captureAnalyticsEvent: (...args: unknown[]) => mockTrack(...args) }))

function Home({ blocked, weekly }: { blocked: boolean; weekly?: boolean }) {
  const returning = useReturnVisit()
  const viewport = useCardViewport()
  return returning?.offeredAt || (weekly && returning?.weekly) ? (
    <ScrollView testID="home" onLayout={viewport.onLayout} onScroll={viewport.onScroll}>
      <ReturnReview role="member" promoted={returning.promoted} weekly={returning.weekly} visit={returning.visit}
        inView={viewport.inView} onLayout={viewport.onCardLayout} blocked={blocked} ready onNavigate={mockNavigate} />
    </ScrollView>
  ) : null
}

const now = Date.UTC(2026, 11, 29)
const month = 30 * 86400000
let emit: (state: AppStateStatus) => void
const initial = AppState.currentState
beforeEach(() => {
  mockStored.clear()
  mockScope = 'person-household'
  mockCount = 1
  mockError = false
  mockPath = '/'
  mockTrack.mockClear()
  mockNavigate.mockClear()
  AppState.currentState = 'active'
  jest.spyOn(Date, 'now').mockReturnValue(now)
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_event, listener) => {
    emit = listener as (state: AppStateStatus) => void
    return { remove: jest.fn() } as never
  })
})
afterEach(() => { AppState.currentState = initial; jest.restoreAllMocks() })
const open = async (blocked = false, weekly = false, locale = 'en') => {
  const i18n = await initMobileI18n(locale)
  return render(<I18nextProvider i18n={i18n}><ReturnVisitProvider><Home blocked={blocked} weekly={weekly} /></ReturnVisitProvider></I18nextProvider>)
}

it.each(['first visit', 'too soon', 'different account', 'viewer', 'no change', 'stale on failure', 'deep link', 'bank alert'])('no suggestion on %s', async reason => {
  if (reason !== 'first visit') recordVisit(SecureStore, 'local/person-household', now - month + (reason === 'too soon' ? 1 : 0))
  if (reason === 'different account') mockScope = 'other'
  if (reason === 'deep link') mockPath = '/accounts'
  if (reason === 'no change') mockCount = 0
  if (reason === 'stale on failure') mockError = true
  const view = await open(reason === 'viewer' || reason === 'bank alert')
  expect(view.queryByRole('button')).toBeNull()
  expect(mockTrack).not.toHaveBeenCalled()
})

it('offers one review after exactly 30 days and opens the filtered ledger', async () => {
  recordVisit(SecureStore, 'local/person-household', now - month)
  const view = await open()
  await fireEvent.press(view.getByRole('button', { name: 'Review now' }))
  expect(mockNavigate).toHaveBeenCalledWith('/accounts/transactions?filter=unreviewed')
  expect(mockTrack.mock.calls).toEqual(['shown', 'clicked'].map(action => ['in_app_nudge_interacted', { action, nudge: 'return_review' }]))
})

it('dismissal lasts across backgrounding and reopening Home', async () => {
  recordVisit(SecureStore, 'local/person-household', now - month)
  const view = await open()
  await fireEvent.press(view.getByRole('button', { name: 'Not now' }))
  await act(() => emit('background'))
  await act(() => emit('active'))
  expect(view.queryByRole('button')).toBeNull()
  await view.unmount()
  expect((await open()).queryByRole('button')).toBeNull()
  expect(mockTrack.mock.calls.map(([, event]) => event.action)).toEqual(['shown', 'dismissed'])
})

it.each([false, true])('a household rejoin owns Home even after dismissal (late profile: %s)', async late => {
  recordVisit(SecureStore, 'local/person-household', now - month)
  if (late) mockScope = ''
  const i18n = await initMobileI18n('en')
  const client = new QueryClient()
  const read = jest.fn().mockImplementation(async ({ path }) => path === '/v1/household/join-guide'
    ? { joinScope: 'a'.repeat(64), role: 'member', hasAccounts: true }
    : { onboarding: { required: true, completed: false } })
  const view = await render(
    <QueryClientProvider client={client}>
      <I18nextProvider i18n={i18n}>
        <AppSessionProvider session={{ user: { id: 'synthetic' } } as never}>
          <ProductRuntimeProvider auth={{} as never} transport={{} as never}
            createRuntime={({ epochId, principalId }) => ({ epochId, principalId, apiClient: { read, readRaw: jest.fn(), stream: jest.fn(), write: jest.fn() } })}>
            <AuthenticatedRouteBoundary>
              <OnboardingGate>
                <ReturnVisitProvider><Home blocked={false} /></ReturnVisitProvider>
              </OnboardingGate>
            </AuthenticatedRouteBoundary>
          </ProductRuntimeProvider>
        </AppSessionProvider>
      </I18nextProvider>
    </QueryClientProvider>,
  )
  await view.findByText(i18n.t('household.guide.title'))
  expect(mockNavigate).not.toHaveBeenCalled()
  expect(mockTrack).not.toHaveBeenCalled()
  if (late) expect(mockStored.get(VISIT_KEY)).toBe('')
  mockScope = 'person-household'
  await fireEvent.press(view.getByRole('button', { name: i18n.t('household.guide.skip') }))
  await waitFor(() => expect(mockNavigate).toHaveBeenCalledWith('/onboarding'))
  expect(view.queryByText('Review now')).toBeNull()
  expect(mockTrack).not.toHaveBeenCalled()
  await view.unmount()
  client.clear()
  expect((await open()).queryByText('Review now')).toBeNull()
})

it.each(['en', 'pt-PT', 'es', 'fr', 'it', 'de'])('the weekly action opens the unreviewed ledger in %s', async locale => {
  recordVisit(SecureStore, 'local/person-household', now - 86400000)
  const i18n = await initMobileI18n(locale)
  const view = await open(false, true, locale)
  expect(view.getByText(i18n.t('home.latest.weekly'))).toBeOnTheScreen()
  await fireEvent.press(view.getByRole('button', { name: i18n.t('home.latest.reviewNow') }))
  expect(mockNavigate).toHaveBeenCalledWith('/accounts/transactions?filter=unreviewed')
  expect(view.queryByRole('button')).toBeNull()
  expect(mockTrack.mock.calls).toEqual(['shown', 'clicked'].map(action => ['in_app_nudge_interacted', { action, nudge: 'weekly_review' }]))
})

it('weekly dismissal survives a background cycle and a new session', async () => {
  recordVisit(SecureStore, 'local/person-household', now - 86400000)
  const view = await open(false, true)
  await fireEvent.press(view.getByRole('button', { name: 'Not now' }))
  await act(() => emit('background'))
  await act(() => emit('active'))
  expect(view.queryByRole('button')).toBeNull()
  await view.unmount()
  expect((await open(false, true)).queryByRole('button')).toBeNull()
  expect(mockTrack.mock.calls).toEqual(['shown', 'dismissed'].map(action => ['in_app_nudge_interacted', { action, nudge: 'weekly_review' }]))
})

it('waits for the weekly card to scroll into view and counts it once', async () => {
  recordVisit(SecureStore, 'local/person-household', now - 86400000)
  const view = await open(false, true)
  const scroll = view.getByTestId('home')
  await fireEvent(scroll, 'layout', { nativeEvent: { layout: { height: 500 } } })
  let card = view.getByRole('button', { name: 'Review now' }).parent
  while (card && !card.props.onLayout) card = card.parent
  if (!card || card === scroll) throw new Error('Missing card')
  await fireEvent(card, 'layout', { nativeEvent: { layout: { y: 600, height: 150 } } })
  expect(mockTrack).not.toHaveBeenCalled()
  for (const y of [300, 0, 300]) await fireEvent(scroll, 'scroll', { nativeEvent: { contentOffset: { y } } })
  expect(mockTrack.mock.calls).toEqual([['in_app_nudge_interacted', { action: 'shown', nudge: 'weekly_review' }]])
})
