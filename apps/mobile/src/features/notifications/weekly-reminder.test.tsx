import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render, waitFor } from '@testing-library/react-native'
import { I18nextProvider } from 'react-i18next'
import { AppState } from 'react-native'

import { initMobileI18n } from '@/lib/i18n'

import { WeeklyReminder } from './weekly-reminder'

const mockRead = jest.fn(),
  mockWrite = jest.fn()
const mockAsk = jest.fn()
const mockPermission = jest.fn()
const mockTelemetry = jest.fn()
const mockNavigate = jest.fn()
let mockSupported = true
jest.mock('@/components/providers/product-runtime-provider', () => ({
  useProductRuntime: () => ({ runtime: { epochId: 7, apiClient: { read: mockRead, write: mockWrite } } }),
}))
jest.mock('expo-router', () => ({ useIsFocused: () => true, useRouter: () => ({ push: mockNavigate }) }))
jest.mock('expo-device', () => ({ isDevice: true }))
jest.mock('@/lib/server/use-instance', () => ({ useConfirmedFeature: () => mockSupported }))
jest.mock('@/features/self/use-self-resource', () => ({
  useProfile: () => ({ data: { profile: { reviewScope: 'member', demo: false } } }),
}))
jest.mock('@/lib/push/push-device', () => ({
  hasPushProject: () => true,
  expoPushDevice: {
    platform: 'ios',
    getPermission: () => mockPermission(),
    requestPermission: () => mockAsk(),
    getToken: async () => 'ExpoPushToken[simulated-01]',
    stopTokenUpdates: jest.fn(),
  },
}))
jest.mock('@/lib/push/push-token-store', () => ({ securePushTokenStore: { load: async () => null, save: jest.fn() } }))
jest.mock('@/lib/telemetry/analytics', () => ({ captureAnalyticsEvent: (...args: unknown[]) => mockTelemetry(...args) }))

async function mount(settings = false, enabled = false) {
  let state = { available: true, enabled, thisPhone: enabled, offer: !enabled, weeklyEmail: true }
  mockRead.mockImplementation(async e => (e.path.endsWith('push-preferences') ? {} : state))
  mockWrite.mockImplementation(async (e, { body }) => {
    if (e.path.endsWith('push-devices')) return
    state = { ...state, offer: false, enabled: body.action === 'enable', thisPhone: body.action === 'enable' }
    return { ...state, claimed: body.action === 'claim' }
  })
  const i18n = await initMobileI18n('en')
  return render(
    <I18nextProvider i18n={i18n}>
      <QueryClientProvider client={new QueryClient()}>
        <WeeklyReminder settings={settings} />
      </QueryClientProvider>
    </I18nextProvider>,
  )
}
beforeEach(() => {
  jest.clearAllMocks()
  mockPermission.mockResolvedValue('undetermined')
  mockSupported = true
})
test('offers one private reminder with the weekly email status, without asking permission on display', async () => {
  const view = await mount()
  await view.findByText('Get weekly reminders')
  expect(view.getByText('Your weekly email is on.')).toBeOnTheScreen()
  expect(mockAsk).not.toHaveBeenCalled()
  expect(mockWrite).toHaveBeenCalledTimes(1)
  await fireEvent.press(view.getByText('Not now'))
  await waitFor(() => expect(view.queryByText('Weekly reminders')).toBeNull())
  expect(mockAsk).not.toHaveBeenCalled()
})
test('a refusal leads to phone settings and never reports success', async () => {
  mockAsk.mockResolvedValueOnce('denied')
  const view = await mount()
  await fireEvent.press(await view.findByText('Get weekly reminders'))
  expect(await view.findByText('Open phone settings')).toBeOnTheScreen()
  expect(mockWrite).toHaveBeenCalledTimes(1)
  expect(view.queryByText('Reminders are on for this phone.')).toBeNull()
})
test('allows an explicit retry after granting permission in phone settings', async () => {
  const events = jest.spyOn(AppState, 'addEventListener')
  try {
    mockPermission.mockResolvedValue('denied')
    const view = await mount(true)
    await fireEvent.press(await view.findByText('Get weekly reminders'))
    await view.findByText('Open phone settings')
    mockPermission.mockResolvedValue('granted')
    await act(async () => {
      for (const [type, listener] of events.mock.calls) if (type === 'change') listener('active')
    })
    expect(mockWrite).not.toHaveBeenCalled()
    await fireEvent.press(await view.findByText('Get weekly reminders'))
    expect(await view.findByText('Reminders are on for this phone.')).toBeOnTheScreen()
    expect(mockAsk).not.toHaveBeenCalled()
  } finally {
    events.mockRestore()
  }
})
test('the mobile setting can opt in and out without changing email', async () => {
  mockAsk.mockResolvedValueOnce('granted')
  const view = await mount(true)
  await fireEvent.press(await view.findByText('Get weekly reminders'))
  await view.findByText('Reminders are on for this phone.')
  await fireEvent.press(view.getByText('Turn off reminders'))
  expect(await view.findByText('Get weekly reminders')).toBeOnTheScreen()
  expect(view.getByText('Your weekly email is on.')).toBeOnTheScreen()
  expect(mockAsk).toHaveBeenCalledTimes(1)
  expect(mockTelemetry.mock.calls).toEqual([
    ['push_category_toggled', { category: 'weeklyReview', enabled: true }],
    ['push_category_toggled', { category: 'weeklyReview', enabled: false }],
  ])
})
test('Manage email opens notification settings without changing the registered phone', async () => {
  const view = await mount(true, true)
  await fireEvent.press(await view.findByRole('button', { name: 'Manage email' }))
  expect(mockNavigate).toHaveBeenCalledWith('/settings/notifications')
  expect(mockWrite).not.toHaveBeenCalled()
  expect(view.getByText('Reminders are on for this phone.')).toBeOnTheScreen()
})
test('does not claim the offer on an unsupported server', async () => {
  mockSupported = false
  const view = await mount()
  expect(view.queryByText('Weekly reminders')).toBeNull()
  expect(mockRead).not.toHaveBeenCalled()
})
