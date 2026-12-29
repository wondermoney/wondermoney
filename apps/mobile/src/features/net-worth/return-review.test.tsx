import { act, fireEvent, render } from '@testing-library/react-native'
import { recordVisit } from '@wondermoney/shared/return-visit'
import * as SecureStore from 'expo-secure-store'
import { I18nextProvider } from 'react-i18next'
import { AppState, type AppStateStatus } from 'react-native'

import { initMobileI18n } from '@/lib/i18n'

import { ReturnReview } from './return-review'
import { ReturnVisitProvider, useReturnVisit } from './return-visit-provider'

let mockStored: string | null
let mockScope: string
let mockPath: string
let mockCount: number
let mockError: boolean
const mockTrack = jest.fn()
const mockNavigate = jest.fn()
jest.mock('expo-secure-store', () => ({
  getItem: () => mockStored,
  setItem: (_key: string, value: string) => { mockStored = value },
}))
jest.mock('expo-router', () => ({ usePathname: () => mockPath, useGlobalSearchParams: () => ({}) }))
jest.mock('@/components/providers/server-switch-provider', () => ({ useServerSwitch: () => ({ apiBaseUrl: 'local' }) }))
jest.mock('@/features/self/use-self-resource', () => ({ useProfile: () => ({
  isSuccess: true, data: { profile: { demo: false, reviewScope: mockScope } },
}) }))
jest.mock('@/features/transactions/use-transaction-review-summary', () => ({
  useTransactionReviewSummary: () => ({ data: { count: mockCount }, isFetchedAfterMount: true, isSuccess: !mockError }),
}))
jest.mock('@/lib/telemetry/analytics', () => ({ captureAnalyticsEvent: (...args: unknown[]) => mockTrack(...args) }))

function Home({ blocked }: { blocked: boolean }) {
  const returning = useReturnVisit()
  return returning?.offeredAt ? <ReturnReview visit={returning.visit} blocked={blocked} ready onNavigate={mockNavigate} /> : null
}

const now = Date.UTC(2026, 11, 29)
const month = 30 * 86400000
let emit: (state: AppStateStatus) => void
const initial = AppState.currentState
beforeEach(() => {
  mockStored = null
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
const open = async (blocked = false) => {
  const i18n = await initMobileI18n('en')
  return render(<I18nextProvider i18n={i18n}><ReturnVisitProvider><Home blocked={blocked} /></ReturnVisitProvider></I18nextProvider>)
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
