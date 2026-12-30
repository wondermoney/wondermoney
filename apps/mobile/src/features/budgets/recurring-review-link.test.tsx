import { fireEvent, render } from '@testing-library/react-native'
import { I18nextProvider } from 'react-i18next'

import { recurringItemFixture } from '@/features/recurring/test-fixtures'
import { initMobileI18n } from '@/lib/i18n'

import { RecurringReviewLink } from './recurring-review-link'

const candidate = { ...recurringItemFixture, status: 'candidate', confidenceScore: 89 }
const state = () => ({
  hidden: false, demo: false, owner: 1, role: 'member', error: false, fresh: true,
  accounts: [{ accountKey: 2, myAccess: 'write' }], items: [candidate],
})
let mockState = state()
const mockStorage = new Map<string, string>()
const mockTrack = jest.fn()
const mockPush = jest.fn()
jest.mock('expo-router', () => ({ useRouter: () => ({ push: mockPush }) }))
jest.mock('expo-secure-store', () => ({
  getItemAsync: async (key: string) => mockStorage.get(key),
  setItemAsync: async (key: string, value: string) => { mockStorage.set(key, value) },
}))
jest.mock('@/components/providers/product-runtime-provider', () => ({ useProductRuntime: () => ({ runtime: { principalId: 'test' } }) }))
jest.mock('@/lib/telemetry/analytics', () => ({ captureAnalyticsEvent: (...args: unknown[]) => mockTrack(...args) }))
jest.mock('@/lib/privacy/privacy-mode', () => ({ usePrivacyMode: () => ({ hidden: mockState.hidden }) }))
jest.mock('@/features/navigation/demo-banner', () => ({ useProfileDemoFlag: () => mockState.demo }))
jest.mock('@/features/household/use-household', () => ({ useHousehold: () => ({
  data: { viewerAppuserKey: 4, members: [{ appuserKey: mockState.owner, role: 'owner' }, { appuserKey: 4, role: mockState.role }] },
}) }))
jest.mock('@/features/accounts/use-accounts', () => ({ useAccounts: () => ({ data: { accounts: mockState.accounts } }) }))
jest.mock('@/features/recurring/use-recurring-items', () => ({ useRecurringItems: () => ({
  data: { items: mockState.items }, isError: mockState.error, isFetchedAfterMount: mockState.fresh,
}) }))

beforeEach(() => {
  mockStorage.clear()
  mockState = state()
  mockTrack.mockClear()
  mockPush.mockClear()
})

const label = { name: 'Review detected recurring payments' }
const setup = async () => {
  const i18n = await initMobileI18n('en')
  const offer = () => <I18nextProvider i18n={i18n}><RecurringReviewLink /></I18nextProvider>
  const view = await render(offer())
  return { view, refresh: () => view.rerender(offer()) }
}

it('opens the queue once, and hides the invitation only in the current household', async () => {
  mockState.items.push({ ...candidate, recurringSeriesKey: 12 })
  const { view, refresh } = await setup()
  await refresh()
  await fireEvent.press(await view.findByRole('button', label))
  expect(mockPush).toHaveBeenCalledWith({ pathname: '/accounts/recurring', params: { review: 'budget' } })
  await fireEvent.press(view.getByRole('button', { name: 'Hide for now' }))
  expect(view.queryByRole('button', label)).toBeNull()
  expect(mockTrack.mock.calls).toEqual(['shown', 'clicked', 'dismissed'].map((action) => ['in_app_nudge_interacted', { nudge: 'recurring_review', action }]))
  mockState.owner = 6
  mockState.fresh = false
  await refresh()
  expect(view.queryByRole('button', label)).toBeNull()
  mockState.fresh = true
  await refresh()
  expect(await view.findByRole('button', label)).toBeOnTheScreen()
  mockState.owner = 1
  await refresh()
  expect(view.queryByRole('button', label)).toBeNull()
})

it('stays quiet for unavailable and already reviewed payments, then stops as the queue empties', async () => {
  mockState.items = []
  const { view, refresh } = await setup()
  for (const change of [
    { items: [{ ...candidate, status: 'dismissed' }] }, { items: [{ ...candidate, status: 'confirmed' }] },
    { items: [{ ...candidate, confidenceScore: 90 }] }, { items: [{ ...candidate, accountKey: null }] },
    { accounts: [] }, { accounts: [{ accountKey: 2, myAccess: 'read' }] },
    { hidden: true }, { demo: true }, { role: 'viewer' }, { error: true }, { fresh: false },
  ]) {
    mockState = { ...state(), ...change }
    await refresh()
    expect(view.queryByRole('button', label)).toBeNull()
  }
  expect(mockTrack).not.toHaveBeenCalled()
  mockState = state()
  await refresh()
  expect(await view.findByRole('button', label)).toBeOnTheScreen()
  mockState.items = []
  await refresh()
  expect(view.queryByRole('button', label)).toBeNull()
})
