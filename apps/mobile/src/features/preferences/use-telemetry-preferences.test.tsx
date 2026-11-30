import { focusManager, QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, renderHook, waitFor } from '@testing-library/react-native'
import type { ReactNode } from 'react'

import { useTelemetryPreferences } from './use-telemetry-preferences'

const ACCOUNT_ID = 'd429ca40-d20c-4c37-bfbd-f1dbaeced27a'

const mockStore = new Map<string, string>()
jest.mock('expo-secure-store', () => ({
  getItem: (key: string) => mockStore.get(key) ?? null,
  setItem: (key: string, value: string) => {
    mockStore.set(key, value)
  },
}))

const mockRead = jest.fn()
const mockSetIdentity = jest.fn()
const mockSetAnalyticsEnabled = jest.fn()
const mockSetErrorReportingEnabled = jest.fn()
const mockWrite = jest.fn()
let mockProduct: { routeState: { status: string }; runtime: null | { epochId: number; apiClient: { read: jest.Mock; write: jest.Mock } } }
jest.mock('@/components/providers/product-runtime-provider', () => ({
  useProductRuntime: () => mockProduct,
}))
const mockSession = { value: null as null | object, demo: false as boolean | undefined }
jest.mock('@/components/providers/app-session-context', () => ({ useAppSession: () => ({ session: mockSession.value }) }))
jest.mock('@/features/navigation/demo-banner', () => ({ useProfileDemoFlag: () => mockSession.demo }))
jest.mock('@/lib/telemetry/analytics', () => ({
  setAnalyticsEnabled: (enabled: boolean) => mockSetAnalyticsEnabled(enabled),
  setAnalyticsIdentity: (distinctId: string | null) => mockSetIdentity(distinctId),
}))
jest.mock('@/lib/telemetry/error-reporting', () => ({
  setErrorReportingEnabled: (enabled: boolean) => mockSetErrorReportingEnabled(enabled),
}))

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { resetTelemetryPreferencesCache } = require('@/lib/telemetry/telemetry-preference') as typeof import('@/lib/telemetry/telemetry-preference')

const signedIn = () => {
  mockSession.value = { token: 'session' }
  return { routeState: { status: 'authenticated' }, runtime: { epochId: 3, apiClient: { read: mockRead, write: mockWrite } } }
}
const signedOut = () => {
  mockSession.value = null
  return { routeState: { status: 'signed-out' }, runtime: null }
}

const wrap = (client: QueryClient) => {
  const Wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>
  Wrapper.displayName = 'Wrapper'
  return Wrapper
}

const last = (mock: jest.Mock) => mock.mock.calls.at(-1)?.[0]

describe('useTelemetryPreferences', () => {
  let client: QueryClient
  beforeEach(() => {
    mockStore.clear()
    resetTelemetryPreferencesCache()
    mockRead.mockReset()
    mockSetIdentity.mockReset()
    mockSetAnalyticsEnabled.mockReset()
    mockSetErrorReportingEnabled.mockReset()
    mockWrite.mockReset()
    mockSession.demo = false
    client = new QueryClient({ defaultOptions: { queries: { retry: 0 } } })
  })
  afterEach(() => client.clear())

  it("identifies a signed-in person with the account id the server gives, and goes anonymous on sign-out", async () => {
    mockRead.mockResolvedValue({ available: true, crashReportsEnabled: true, distinctId: ACCOUNT_ID, enabled: true })
    mockProduct = signedIn()
    const hook = await renderHook(() => useTelemetryPreferences(), { wrapper: wrap(client) })

    await waitFor(() => { expect(last(mockSetIdentity)).toBe(ACCOUNT_ID) })
    expect(mockRead).toHaveBeenCalledWith(expect.objectContaining({ method: 'GET', path: '/v1/user/me/service-analytics' }))
    expect(last(mockSetAnalyticsEnabled)).toBe(true)

    mockProduct = signedOut()
    await hook.rerender({})
    expect(last(mockSetIdentity)).toBeNull()
    expect(last(mockSetAnalyticsEnabled)).toBe(true)
    await hook.unmount()
  })

  it("turns analytics and crash reports off as the account says, and keeps them off on the device after sign-out", async () => {
    mockRead.mockResolvedValue({ available: true, crashReportsEnabled: false, distinctId: null, enabled: false })
    mockProduct = signedIn()
    const hook = await renderHook(() => useTelemetryPreferences(), { wrapper: wrap(client) })

    // Mirrored, so the next launch starts with both off before the server answers.
    await waitFor(() => { expect(mockStore.get('wondermoney.analytics')).toBe('off') })
    expect(last(mockSetAnalyticsEnabled)).toBe(false)
    expect(last(mockSetErrorReportingEnabled)).toBe(false)
    expect(mockSetIdentity.mock.calls.every(([id]) => id === null)).toBe(true)
    expect(mockStore.get('wondermoney.crash-reports')).toBe('off')

    mockProduct = signedOut()
    await hook.rerender({})
    expect(last(mockSetAnalyticsEnabled)).toBe(false)
    expect(last(mockSetErrorReportingEnabled)).toBe(false)
    await hook.unmount()
  })

  it("lets the account turn back on what this device had off", async () => {
    mockStore.set('wondermoney.analytics', 'off')
    mockStore.set('wondermoney.crash-reports', 'off')
    mockRead.mockResolvedValue({ available: true, crashReportsEnabled: true, distinctId: ACCOUNT_ID, enabled: true })
    mockProduct = signedIn()
    const hook = await renderHook(() => useTelemetryPreferences(), { wrapper: wrap(client) })

    // Until the server answers, the device's copy applies.
    expect(mockSetAnalyticsEnabled.mock.calls[0]?.[0]).toBe(false)
    expect(mockSetErrorReportingEnabled.mock.calls[0]?.[0]).toBe(false)

    await waitFor(() => { expect(last(mockSetAnalyticsEnabled)).toBe(true) })
    expect(last(mockSetErrorReportingEnabled)).toBe(true)
    expect(last(mockSetIdentity)).toBe(ACCOUNT_ID)
    expect(mockStore.get('wondermoney.analytics')).toBe('on')
    expect(mockStore.get('wondermoney.crash-reports')).toBe('on')
    await hook.unmount()
  })

  it("keeps the device's crash report switch when an older server sends no crash report choice", async () => {
    mockStore.set('wondermoney.crash-reports', 'off')
    mockRead.mockResolvedValue({ available: true, distinctId: ACCOUNT_ID, enabled: true })
    mockProduct = signedIn()
    const hook = await renderHook(() => useTelemetryPreferences(), { wrapper: wrap(client) })

    await waitFor(() => { expect(last(mockSetIdentity)).toBe(ACCOUNT_ID) })
    expect(last(mockSetErrorReportingEnabled)).toBe(false)
    expect(mockStore.get('wondermoney.crash-reports')).toBe('off')
    await hook.unmount()
  })

  it('turns analytics off when the app comes back after the person turned it off on another device', async () => {
    mockRead.mockResolvedValue({ available: true, crashReportsEnabled: true, distinctId: ACCOUNT_ID, enabled: true })
    mockProduct = signedIn()
    const hook = await renderHook(() => useTelemetryPreferences(), { wrapper: wrap(client) })
    await waitFor(() => { expect(last(mockSetIdentity)).toBe(ACCOUNT_ID) })

    mockRead.mockResolvedValue({ available: true, crashReportsEnabled: true, distinctId: null, enabled: false })
    // AppState leaving and coming back to `active` (`app-providers.tsx` wires it to the focus manager).
    await act(async () => { focusManager.setFocused(false) })
    await act(async () => { focusManager.setFocused(true) })

    await waitFor(() => { expect(last(mockSetAnalyticsEnabled)).toBe(false) })
    expect(last(mockSetIdentity)).toBeNull()
    focusManager.setFocused(undefined)
    await hook.unmount()
  })

  it("asks nothing while signed out and applies the device's switches", async () => {
    mockStore.set('wondermoney.analytics', 'off')
    mockProduct = signedOut()
    const hook = await renderHook(() => useTelemetryPreferences(), { wrapper: wrap(client) })

    expect(mockRead).not.toHaveBeenCalled()
    expect(last(mockSetIdentity)).toBeNull()
    expect(last(mockSetAnalyticsEnabled)).toBe(false)
    expect(last(mockSetErrorReportingEnabled)).toBe(true)
    await hook.unmount()
  })

  it('starts nothing on a new device until the account of the person signed in answers', async () => {
    let answer: (value: object) => void = () => undefined
    mockRead.mockReturnValue(new Promise((resolve) => { answer = resolve }))
    mockProduct = signedIn()
    const hook = await renderHook(() => useTelemetryPreferences(), { wrapper: wrap(client) })

    expect(last(mockSetAnalyticsEnabled)).toBe(false)
    expect(last(mockSetErrorReportingEnabled)).toBe(false)

    await act(async () => { answer({ available: true, crashReportsEnabled: true, distinctId: ACCOUNT_ID, enabled: true }) })
    await waitFor(() => { expect(last(mockSetAnalyticsEnabled)).toBe(true) })
    expect(last(mockSetErrorReportingEnabled)).toBe(true)
    await hook.unmount()
  })

  it('starts at once for someone signed out on a new device', async () => {
    mockProduct = signedOut()
    const hook = await renderHook(() => useTelemetryPreferences(), { wrapper: wrap(client) })

    expect(last(mockSetAnalyticsEnabled)).toBe(true)
    expect(last(mockSetErrorReportingEnabled)).toBe(true)
    await hook.unmount()
  })

  it("keeps the demo account's switches on the device, whatever the shared account says", async () => {
    mockSession.demo = true
    mockStore.set('wondermoney.analytics', 'off')
    mockRead.mockResolvedValue({ available: true, crashReportsEnabled: true, distinctId: null, enabled: true })
    mockProduct = signedIn()
    const hook = await renderHook(() => useTelemetryPreferences(), { wrapper: wrap(client) })

    await waitFor(() => { expect(mockRead).toHaveBeenCalled() })
    expect(last(mockSetAnalyticsEnabled)).toBe(false)
    expect(mockStore.get('wondermoney.analytics')).toBe('off')
    await hook.unmount()
  })

  it('keeps an off whose save failed, and saves it again once the account answers', async () => {
    mockStore.set('wondermoney.analytics', 'off')
    mockStore.set('wondermoney.telemetry-unsaved', 'analytics')
    mockRead.mockResolvedValue({ available: true, crashReportsEnabled: true, distinctId: ACCOUNT_ID, enabled: true })
    mockWrite.mockImplementation(async (_endpoint: unknown, request: { commit: (state: object) => void }) => {
      request.commit({ available: true, crashReportsEnabled: true, distinctId: null, enabled: false })
    })
    mockProduct = signedIn()
    const hook = await renderHook(() => useTelemetryPreferences(), { wrapper: wrap(client) })

    await waitFor(() => { expect(mockWrite).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ body: { enabled: false } })) })
    expect(last(mockSetAnalyticsEnabled)).toBe(false)
    expect(mockSetIdentity.mock.calls.every(([id]) => id === null)).toBe(true)
    await waitFor(() => { expect(mockStore.get('wondermoney.telemetry-unsaved')).toBe('') })
    await hook.unmount()
  })
})
