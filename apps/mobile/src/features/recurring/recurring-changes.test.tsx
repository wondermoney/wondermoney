import { fireEvent, render } from '@testing-library/react-native'
import { I18nextProvider } from 'react-i18next'
import { AppState } from 'react-native'

import { initMobileI18n } from '@/lib/i18n'
import { inTimeZone } from '@/test/time-zone'

import { recurringItemsResponseSchema } from './recurring-contract'
import { RecurringScreen } from './recurring-screen'
import { mapRecurringItems } from './recurring-view-model'
import { recurringItemFixture } from './test-fixtures'

const mockCapture = jest.fn()
const initialAppState = AppState.currentState
jest.mock('@/lib/telemetry/use-inspection-scope', () => ({ useInspectionScope: () => ({ focused: true, scope: 1 }) }))
jest.mock('@/lib/telemetry/analytics', () => ({ captureAnalyticsEvent: (...args: unknown[]) => mockCapture(...args) }))
beforeEach(() => { AppState.currentState = 'active'; mockCapture.mockClear() })
afterEach(() => { AppState.currentState = initialAppState })

const mockStorage = new Map<string, string>()
let mockHidden = false
jest.mock('expo-secure-store', () => ({
  getItemAsync: async (key: string) => mockStorage.get(key),
  setItemAsync: async (key: string, value: string) => { mockStorage.set(key, value) },
}))
jest.mock('@/lib/privacy/privacy-mode', () => ({ usePrivacyMode: () => ({ hidden: mockHidden }) }))

const chargeChange = {
  id: 'a'.repeat(64), currency: 'EUR',
  previous: { amount: 20, date: '2026-06-01T00:00:00.000Z' },
  latest: { amount: 22, date: '2026-07-01T00:00:00.000Z' },
}
const account = { accountKey: 2, accountName: 'Daily account', myAccess: 'read' }
const mutation = jest.fn()
const setup = async (locale: string) => {
  const i18n = await initMobileI18n(locale)
  const screen = (id = chargeChange.id, accounts = [account]) => {
    const rows = mapRecurringItems(recurringItemsResponseSchema.parse({ items: [{ ...recurringItemFixture, chargeChange: { ...chargeChange, id } }] }))
    return <I18nextProvider i18n={i18n}><RecurringScreen
      state={{ status: 'loaded', summary: null, refreshing: false, rows, reviewAccounts: accounts }}
      onBack={jest.fn()} onRefresh={jest.fn()} onDismiss={mutation} onScan={mutation} onUpdate={mutation}
    /></I18nextProvider>
  }
  return { screen, i18n, view: await render(screen()) }
}

inTimeZone('America/New_York')
beforeEach(() => { mockStorage.clear(); mockHidden = false; mutation.mockClear() })

it('opens the read-only series, hides it on loss of access and dismisses only this payment', async () => {
  const { view, screen } = await setup('en')
  const action = { name: 'View series' }
  await fireEvent.press(await view.findByRole('button', action))
  expect(view.getByRole('header', { name: 'Music service' })).toBeOnTheScreen()
  expect(view.getByText('Daily account · Subscription · Monthly')).toBeOnTheScreen()
  expect(view.getAllByText('Jul 1, 2026').length).toBeGreaterThan(0)
  expect(view.getAllByText('Jun 1, 2026').length).toBeGreaterThan(0)
  expect(view.getByText('Expected amount')).toBeOnTheScreen()
  const expected = (action: string) => ['in_app_nudge_interacted', { nudge: 'recurring_change', action }]
  expect(mockCapture.mock.calls).toEqual(['shown', 'clicked'].map(expected))
  let sheet = view.getByText('Expected amount').parent
  while (sheet && !sheet.props.onShow) sheet = sheet.parent
  if (!sheet) throw new Error('Missing inspection sheet')
  await fireEvent(sheet, 'show')
  expect(mockCapture.mock.calls).toEqual(['shown', 'clicked', 'completed'].map(expected))
  await view.rerender(screen(chargeChange.id, []))
  expect(view.queryByText('Expected amount')).toBeNull()
  expect(view.queryByRole('button', action)).toBeNull()
  await view.rerender(screen())
  await fireEvent.press(await view.findByRole('button', { name: 'Dismiss change' }))
  expect(view.queryByRole('button', action)).toBeNull()
  expect([...mockStorage.keys()]).toEqual([`charge-change.${chargeChange.id}`])
  expect(Number([...mockStorage.values()][0])).toBeGreaterThan(Date.now())
  await view.unmount()
  const reopened = await render(screen())
  expect(reopened.queryByRole('button', action)).toBeNull()
  await reopened.rerender(screen('b'.repeat(64)))
  expect(await reopened.findByRole('button', action)).toBeOnTheScreen()
  expect(mutation).not.toHaveBeenCalled()
  expect(mockCapture.mock.calls).toEqual(['shown', 'clicked', 'completed', 'shown', 'dismissed'].map(expected))
})

it.each(['en', 'pt-PT', 'es', 'fr', 'it', 'de'])('shows both dated amounts only outside privacy mode in %s', async (locale) => {
  const { view, screen, i18n } = await setup(locale)
  const header = { name: i18n.t('recurring.chargeChanged') }
  expect(await view.findByRole('header', header)).toBeOnTheScreen()
  expect(view.getByText(/22[,.]00/)).toBeOnTheScreen()
  expect(view.getByText(/20[,.]00/)).toBeOnTheScreen()
  mockHidden = true
  await view.rerender(screen())
  expect(view.queryByRole('header', header)).toBeNull()
  expect(view.queryByText(/22[,.]00/)).toBeNull()
})
