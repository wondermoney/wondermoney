import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render, waitFor } from '@testing-library/react-native'
import { I18nextProvider } from 'react-i18next'
import { Alert, AppState } from 'react-native'

import { householdKey } from '@/features/household/query-keys'
import { initMobileI18n } from '@/lib/i18n'
import { initAnalytics, resetAnalytics, setAnalyticsEnabled } from '@/lib/telemetry/analytics'

import { GoalsRoute } from './goals-route'
import { goalFixture } from './test-fixtures'

const mockTrack = jest.fn()
const tags = { app: 'wondermoney', environment: 'development', surface: 'mobile' }
const actions = () => mockTrack.mock.calls.map(([, p]) => p.action)
const initial = AppState.currentState
let mockFocused = true
const mockRead = jest.fn()
const mockWrite = jest.fn()
const mockSave = jest.fn()
let mockHidden = false
jest.mock('@/features/household/use-write-access', () => ({ useHouseholdWriteAccess: () => ({ access: 'allowed', demo: false, refetch: jest.fn() }) }))
jest.mock('expo-router', () => ({ useFocusEffect: jest.fn(), useIsFocused: () => mockFocused, useRouter: () => ({ push: jest.fn() }) }))
jest.mock('expo-secure-store', () => ({
  getItemAsync: async () => null,
  setItemAsync: (...args: unknown[]) => mockSave(...args),
}))
jest.mock('@/lib/privacy/privacy-mode', () => ({ usePrivacyMode: () => ({ hidden: mockHidden }) }))
jest.mock('@/components/providers/product-runtime-provider', () => ({
  useProductRuntime: () => ({ runtime: { epochId: 7, apiClient: { read: mockRead, write: mockWrite } }, blockAccess: jest.fn() }),
}))

const household = (role: string) => ({ members: [{ appuserKey: 3, emailAddress: 'member@example.test', firstName: 'Alex', role }], viewerAppuserKey: 3 })
let balance: number
let held: null | { amount: number; isComplete: boolean }
let client: QueryClient

beforeEach(() => {
  initAnalytics({
    config: { environment: 'local', apiKey: 'synthetic' },
    createClient: () => ({ capture: mockTrack, reset: jest.fn(), optIn: jest.fn(), optOut: jest.fn(), identify: jest.fn(), setPersonProperties: jest.fn() }),
  })
  AppState.currentState = 'active'
  mockFocused = true
  balance = 12.35
  held = null
  mockHidden = false
  client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { gcTime: 0 } } })
  mockSave.mockResolvedValue(undefined)
  mockRead.mockImplementation(async ({ path }: { path: string }) => {
    const responses: Record<string, unknown> = {
      '/v1/goals?includeArchived=true': { goals: [{ ...goalFixture, type: 'save_up' }] },
      '/v1/account': { accounts: [], currencyCode: 'EUR' },
      '/v1/household': household('member'),
      '/v1/user/me/profile': { profile: { demo: false, reviewScope: 'a'.repeat(64) } },
      '/v1/goals/available-to-assign': { availableToAssign: balance, heldInBudget: held, isComplete: true, unconvertedAccounts: 0 },
    }
    return responses[path]
  })
})

afterEach(() => { resetAnalytics(); AppState.currentState = initial; client.clear(); jest.restoreAllMocks(); jest.clearAllMocks() })

async function show(locale = 'en') {
  const i18n = await initMobileI18n(locale)
  const element = () => (
    <QueryClientProvider client={client}>
      <I18nextProvider i18n={i18n}><GoalsRoute /></I18nextProvider>
    </QueryClientProvider>
  )
  const view = await render(element())
  const press = async (name: string) => fireEvent.press(await view.findByRole('button', { name }, { timeout: 5000 }))
  return { view, press, i18n, refresh: () => view.rerender(element()) }
}

it.each(['en', 'pt-PT', 'es', 'fr', 'it', 'de'])('cancels then confirms a single edited assignment in %s', async locale => {
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(jest.fn())
  const { view, press, i18n } = await show(locale)
  const number = new Intl.NumberFormat(locale)
  await press(i18n.t('goals.contribution.review'))
  const amount = view.getByLabelText(i18n.t('goalDetail.reserve.amount'))
  expect(amount.props.value).toBe(number.format(12.35))
  await fireEvent.changeText(amount, number.format(9.5))
  await press(i18n.t('goalDetail.reserve.assign'))
  await act(async () => { alert.mock.calls[0][2]![0].onPress?.() })
  expect(mockWrite).not.toHaveBeenCalled()
  expect(actions()).not.toContain('completed')
  expect(mockSave).not.toHaveBeenCalled()
  mockWrite.mockImplementation(async (_endpoint, options) => { options.commit() })
  await press(i18n.t('goalDetail.reserve.assign'))
  const confirm = alert.mock.calls[1][2]![1]
  await act(async () => { confirm.onPress?.(); confirm.onPress?.() })
  await waitFor(() => expect(mockSave).toHaveBeenCalledTimes(1))
  expect(mockTrack.mock.calls).toEqual(['shown', 'clicked', 'completed'].map(action =>
    ['in_app_nudge_interacted', { nudge: 'goal_contribution', action, ...tags }]))
  expect(mockWrite).toHaveBeenCalledTimes(1)
  expect(mockWrite.mock.calls[0][0]).toMatchObject({ method: 'POST', path: '/v1/goals/3/assign' })
  expect(mockWrite.mock.calls[0][1].body).toEqual({ amount: 9.5 })
  expect(view.queryByLabelText(i18n.t('goalDetail.reserve.amount'))).toBeNull()
  expect(view.getByText(/9[,.]50.*Emergency reserve/)).toBeOnTheScreen()
})

it('says beside the suggestion and in its form what budget categories hold, without lowering it', async () => {
  held = { amount: 9.5, isComplete: true }
  const { view, press } = await show()
  await press('Review contribution')
  expect(view.getAllByText(/hold €9\.50\..*still included in Available to assign/, { includeHiddenElements: true })).toHaveLength(2)
  expect(view.getByLabelText('Amount').props.value).toBe('12.35')
})

it('says beside the suggestion and in its form when categories hold more than is available', async () => {
  held = { amount: 20, isComplete: true }
  const { view, press } = await show()
  await press('Review contribution')
  expect(view.getAllByText('Budget categories already hold €20.00, more than is available to assign.', { includeHiddenElements: true })).toHaveLength(2)
  expect(view.queryByText(/still included/, { includeHiddenElements: true })).toBeNull()
})

it('offers no more than a converted balance holds, and shows it in cents', async () => {
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(jest.fn())
  balance = 12.3478
  const { view, press } = await show()
  await press('Review contribution')
  // The card, and the available amount in the sheet over it.
  expect(view.getAllByText('€12.34').length).toBeGreaterThanOrEqual(2)
  expect(view.queryByText(/12\.347|12\.35/)).toBeNull()
  expect(view.getByLabelText('Amount').props.value).toBe('12.34')
  await fireEvent.changeText(view.getByLabelText('Amount'), '12.35')
  await press('Assign to goal')
  expect(view.getByText('Enter up to €12.34, the contribution suggested for this month.')).toBeOnTheScreen()
  expect(alert).not.toHaveBeenCalled()
  // Confirming "€12.34" must not save 12.3399.
  await fireEvent.changeText(view.getByLabelText('Amount'), '12.3399')
  await press('Assign to goal')
  expect(view.getByText('Enter an amount above zero. The smallest unit is €0.01')).toBeOnTheScreen()
  expect(alert).not.toHaveBeenCalled()
  await fireEvent.changeText(view.getByLabelText('Amount'), '12.34')
  await press('Assign to goal')
  expect(alert.mock.calls[0][1]).toContain('€12.34')
})

it('rejects a stale confirmation and offers the refreshed smaller amount', async () => {
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(jest.fn())
  const { view, press } = await show()
  await press('Review contribution')
  await press('Assign to goal')
  balance = 4.5
  await act(async () => { alert.mock.calls[0][2]![1].onPress?.() })
  await waitFor(() => expect(view.queryByLabelText('Amount')).toBeNull())
  await press('Review contribution')
  expect(view.getByLabelText('Amount').props.value).toBe('4.5')
  expect(mockWrite).not.toHaveBeenCalled()
  expect(actions()).not.toContain('completed')
})

it('hides the suggestion in privacy mode and ignores a pending confirmation after losing access', async () => {
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(jest.fn())
  const { view, press, refresh } = await show()
  await press('Review contribution')
  mockHidden = true
  await refresh()
  expect(view.queryByLabelText('Amount')).toBeNull()
  expect(view.queryByText('Review contribution')).toBeNull()
  mockHidden = false
  await refresh()
  await press('Review contribution')
  await press('Assign to goal')
  client.setQueryData(householdKey(7), household('viewer'))
  await waitFor(() => expect(view.queryByLabelText('Amount')).toBeNull())
  await act(async () => { alert.mock.calls[0][2]![1].onPress?.() })
  expect(mockWrite).not.toHaveBeenCalled()
  expect(actions()).not.toContain('completed')
})

it('stores only the scoped month dismissal and leaves the goal accessible', async () => {
  const { view, press } = await show()
  await press('Hide for this month')
  expect(actions()).toEqual(['shown', 'dismissed'])
  expect(mockSave.mock.calls[0]).toEqual([expect.stringMatching(/^goal-contribution\.a{64}\.\d{4}-\d{2}$/), expect.stringMatching(/^\d+$/)])
  expect(view.queryByText('Review contribution')).toBeNull()
  expect(view.getByRole('button', { name: /Emergency reserve/ })).toBeOnTheScreen()
  expect(mockWrite).not.toHaveBeenCalled()
  expect(actions()).not.toContain('completed')
})

it('keeps an unavailable or legacy capacity out of the list without blocking ordinary goal details', async () => {
  const read = mockRead.getMockImplementation()!
  mockRead.mockImplementation(endpoint => endpoint.path === '/v1/goals/available-to-assign'
    ? Promise.resolve({ availableToAssign: 500 })
    : read(endpoint))
  const { view } = await show()
  await waitFor(() => expect(mockRead).toHaveBeenCalledWith(expect.objectContaining({ path: '/v1/goals/available-to-assign' })))
  expect(view.queryByText('Review contribution')).toBeNull()
  expect(view.getByRole('button', { name: /Emergency reserve/ })).toBeOnTheScreen()
  expect(mockWrite).not.toHaveBeenCalled()
  expect(actions()).not.toContain('completed')
})

it('waits for the focused card in view and keeps the first iOS keyboard tap for cancel or assign', async () => {
  mockFocused = false
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(jest.fn())
  const { view, press, refresh } = await show()
  let card = (await view.findByText('Review contribution')).parent
  while (card && !card.props.onLayout) card = card.parent
  if (!card) throw new Error('Missing contribution')
  let scroll = card.parent
  while (scroll && !scroll.props.onScroll) scroll = scroll.parent
  if (!scroll) throw new Error('Missing Goals scroll view')
  expect(scroll.props.keyboardShouldPersistTaps).toBe('handled')
  await fireEvent(scroll, 'layout', { nativeEvent: { layout: { height: 500 } } })
  await fireEvent(card, 'layout', { nativeEvent: { layout: { y: 120, height: 150 } } })
  expect(mockTrack).not.toHaveBeenCalled()
  await fireEvent(card, 'layout', { nativeEvent: { layout: { y: 650, height: 150 } } })
  mockFocused = true
  await refresh()
  expect(mockTrack).not.toHaveBeenCalled()
  for (const y of [400, 0, 400]) {
    await fireEvent(scroll, 'scroll', { nativeEvent: { contentOffset: { y }, layoutMeasurement: { height: 500 } } })
  }
  expect(actions()).toEqual(['shown'])
  await press('Review contribution')
  await fireEvent.changeText(view.getByLabelText('Amount'), '8')
  await fireEvent.press(view.getByText('Cancel'))
  expect(view.queryByLabelText('Amount')).toBeNull()
  await press('Review contribution')
  expect(view.getByLabelText('Amount').props.value).toBe('12.35')
  await fireEvent.changeText(view.getByLabelText('Amount'), '9')
  await press('Assign to goal')
  expect(alert).toHaveBeenCalledTimes(1)
  mockWrite.mockRejectedValueOnce(new Error('failed'))
  await act(async () => { alert.mock.calls[0][2]![1].onPress?.() })
  await waitFor(() => expect(mockWrite).toHaveBeenCalledTimes(1))
  expect(actions()).toEqual(['shown', 'clicked', 'clicked'])
})

it.each(['disabled', 'unconfigured'])('allows confirmation without capture when analytics is %s', async mode => {
  if (mode === 'disabled') setAnalyticsEnabled(false)
  else resetAnalytics()
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(jest.fn())
  const { press } = await show()
  await press('Review contribution')
  await press('Assign to goal')
  mockWrite.mockImplementationOnce(async (_endpoint, options) => { options.commit() })
  await act(async () => { alert.mock.calls[0][2]![1].onPress?.() })
  await waitFor(() => expect(mockSave).toHaveBeenCalledTimes(1))
  expect(mockTrack).not.toHaveBeenCalled()
})
