import { act, renderHook, waitFor } from '@testing-library/react-native'

import { coverApp } from '@/lib/security/app-cover'

import { usePushNotificationNavigation, usePushRegistrationRefresh, useRenewPushRegistration } from './use-push-lifecycle'

const mockPush = jest.fn()
const mockCapture = jest.fn()
type Listener = (response: unknown) => void
const mockListeners: Listener[] = []
let mockLastResponse: unknown = null
let mockRuntime: { apiClient: object; epochId: number } | null = null
let mockPushOn = false
const mockRefresh = jest.fn()

jest.mock('expo-router', () => ({ useRouter: () => ({ push: mockPush }) }))
jest.mock('@/lib/telemetry/analytics', () => ({ captureAnalyticsEvent: (...args: unknown[]) => mockCapture(...args) }))
jest.mock('@/components/providers/product-runtime-provider', () => ({ useProductRuntime: () => ({ runtime: mockRuntime }) }))
jest.mock('@/lib/server/use-instance', () => ({ useConfirmedFeature: () => mockPushOn }))
jest.mock('./push-registration', () => ({ refreshPushRegistration: (deps: unknown) => mockRefresh(deps) }))
jest.mock('expo-notifications', () => ({
  DEFAULT_ACTION_IDENTIFIER: 'expo.modules.notifications.actions.DEFAULT',
  addNotificationResponseReceivedListener: (listener: Listener) => {
    mockListeners.push(listener)
    return { remove: () => mockListeners.splice(mockListeners.indexOf(listener), 1) }
  },
  clearLastNotificationResponseAsync: () => Promise.resolve(),
  getLastNotificationResponseAsync: () => Promise.resolve(mockLastResponse),
}))

const tap = (url: unknown, actionIdentifier = 'expo.modules.notifications.actions.DEFAULT', identifier = 'notification-1') => ({
  actionIdentifier,
  notification: { request: { content: { data: { url } }, identifier } },
})

describe('usePushNotificationNavigation', () => {
  beforeEach(() => {
    mockPush.mockReset()
    mockCapture.mockReset()
    mockListeners.length = 0
    mockLastResponse = null
  })

  it('opens the screen of a notification tapped while the app runs and tracks push_notification_opened', async () => {
    renderHook(() => usePushNotificationNavigation())
    await waitFor(() => expect(mockListeners).toHaveLength(1))

    mockListeners[0]?.(tap('/budgets/3/2026/11'))

    expect(mockPush).toHaveBeenCalledWith('/budgets/3/2026/11')
    expect(mockCapture).toHaveBeenCalledWith('push_notification_opened', { category: 'budgetAlerts' })
  })

  it('does not track push_notification_opened for test notifications', async () => {
    renderHook(() => usePushNotificationNavigation())
    await waitFor(() => expect(mockListeners).toHaveLength(1))

    mockListeners[0]?.(tap('/settings/notifications'))

    expect(mockPush).toHaveBeenCalledWith('/settings/notifications')
    expect(mockCapture).not.toHaveBeenCalled()
  })

  it('opens the screen of the notification that launched the app', async () => {
    mockLastResponse = tap('/accounts/42')
    renderHook(() => usePushNotificationNavigation())

    await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/accounts/42'))
  })

  it('opens a notification once when both launch recovery and the listener deliver it', async () => {
    mockLastResponse = tap('/accounts/42')
    renderHook(() => usePushNotificationNavigation())
    await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/accounts/42'))

    await act(async () => { mockListeners[0]?.(mockLastResponse) })
    expect(mockPush).toHaveBeenCalledTimes(1)

    await act(async () => { mockListeners[0]?.(tap('/accounts/42', undefined, 'notification-2')) })
    expect(mockPush).toHaveBeenCalledTimes(2)
  })

  it('opens a notification tapped while the app lock covers the page after the unlock', async () => {
    renderHook(() => usePushNotificationNavigation())
    await waitFor(() => expect(mockListeners).toHaveLength(1))

    let uncover = () => undefined as void
    await act(async () => { uncover = coverApp() })
    expect(mockListeners).toHaveLength(0)
    mockLastResponse = tap('/accounts/42')
    await act(async () => undefined)
    expect(mockPush).not.toHaveBeenCalled()

    await act(async () => { uncover() })
    await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/accounts/42'))
    expect(mockPush).toHaveBeenCalledTimes(1)
  })

  it('stays put for a link to anywhere else, or a dismissal', async () => {
    renderHook(() => usePushNotificationNavigation())
    await waitFor(() => expect(mockListeners).toHaveLength(1))

    mockListeners[0]?.(tap('https://example.test/phish'))
    mockListeners[0]?.(tap('/budgets', 'expo.modules.notifications.actions.DISMISS'))

    expect(mockPush).not.toHaveBeenCalled()
  })
})

describe('push registration', () => {
  beforeEach(() => {
    mockRefresh.mockReset().mockResolvedValue('registered')
    mockRuntime = { apiClient: {}, epochId: 1 }
    mockPushOn = true
  })
  afterAll(() => { mockRuntime = null; mockPushOn = false })

  it('registers the phone once per sign-in, and again when asked to', async () => {
    const hook = await renderHook(() => { usePushRegistrationRefresh(); return useRenewPushRegistration() })
    expect(mockRefresh).toHaveBeenCalledTimes(1)
    await hook.rerender(undefined)
    expect(mockRefresh).toHaveBeenCalledTimes(1)

    await act(async () => { hook.result.current() })
    expect(mockRefresh).toHaveBeenCalledTimes(2)
    expect(mockRefresh).toHaveBeenLastCalledWith(expect.objectContaining({ api: mockRuntime?.apiClient }))
  })

  it('asks a server without push for nothing', async () => {
    mockPushOn = false
    const hook = await renderHook(() => { usePushRegistrationRefresh(); return useRenewPushRegistration() })
    await act(async () => { hook.result.current() })
    expect(mockRefresh).not.toHaveBeenCalled()
  })
})
