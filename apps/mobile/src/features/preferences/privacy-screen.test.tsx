import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, waitFor } from '@testing-library/react-native'
import { I18nextProvider } from 'react-i18next'

import { initMobileI18n } from '@/lib/i18n'

import { TelemetrySection } from './privacy-screen'

const mockStore = new Map<string, string>()
jest.mock('expo-secure-store', () => ({
  getItem: (key: string) => mockStore.get(key) ?? null,
  setItem: (key: string, value: string) => {
    mockStore.set(key, value)
  },
}))

const mockRead = jest.fn()
const mockWrite = jest.fn()
jest.mock('@/components/providers/product-runtime-provider', () => ({
  useProductRuntime: () => ({ runtime: { epochId: 1, apiClient: { read: mockRead, write: mockWrite } } }),
}))

const mockDemo = { value: false as boolean | undefined }
jest.mock('@/features/navigation/demo-banner', () => ({ useProfileDemoFlag: () => mockDemo.value }))

const mockInstalled = { analytics: true, errorReporting: true }
jest.mock('@/lib/telemetry/analytics', () => ({ isAnalyticsInstalled: () => mockInstalled.analytics }))
jest.mock('@/lib/telemetry/error-reporting', () => ({ isErrorReportingInstalled: () => mockInstalled.errorReporting }))

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { resetTelemetryPreferencesCache } = require('@/lib/telemetry/telemetry-preference') as typeof import('@/lib/telemetry/telemetry-preference')

const ON = { available: true, crashReportsEnabled: true, distinctId: 'd429ca40-d20c-4c37-bfbd-f1dbaeced27a', enabled: true }

/** The API client's write: the server answers with the state after applying the body. */
const answerWith = (state: (body: Record<string, boolean>) => object) =>
  mockWrite.mockImplementation(async (_endpoint: unknown, request: { body: Record<string, boolean>; commit: (state: object) => void }) => {
    request.commit(state(request.body))
  })

async function renderSection() {
  const i18n = await initMobileI18n('en')
  const client = new QueryClient({ defaultOptions: { queries: { retry: 0 } } })
  return render(
    <QueryClientProvider client={client}>
      <I18nextProvider i18n={i18n}>
        <TelemetrySection />
      </I18nextProvider>
    </QueryClientProvider>,
  )
}

describe('Settings › Privacy', () => {
  beforeEach(() => {
    mockStore.clear()
    resetTelemetryPreferencesCache()
    mockRead.mockReset()
    mockWrite.mockReset()
    Object.assign(mockInstalled, { analytics: true, errorReporting: true })
    mockDemo.value = false
  })

  it('shows both switches on by default, and saves turning analytics off on the account and the device', async () => {
    mockRead.mockResolvedValue(ON)
    answerWith((body) => ({ ...ON, ...body, distinctId: null }))
    const view = await renderSection()

    await waitFor(() => { expect(view.getByTestId('privacy-analytics').props.disabled).toBeFalsy() })
    expect(view.getByTestId('privacy-analytics').props.value).toBe(true)
    expect(view.getByTestId('privacy-crash-reports').props.value).toBe(true)

    await fireEvent(view.getByTestId('privacy-analytics'), 'valueChange', false)

    await waitFor(() => { expect(view.getByTestId('privacy-analytics').props.value).toBe(false) })
    expect(mockWrite).toHaveBeenCalledWith(expect.objectContaining({ method: 'PUT', path: '/v1/user/me/service-analytics' }), expect.objectContaining({ body: { enabled: false } }))
    expect(mockStore.get('wondermoney.analytics')).toBe('off')
    expect(view.getByTestId('privacy-crash-reports').props.value).toBe(true)
  })

  it('saves turning crash reports off on the account and the device', async () => {
    mockRead.mockResolvedValue(ON)
    answerWith((body) => ({ ...ON, ...body }))
    const view = await renderSection()
    await waitFor(() => { expect(view.getByTestId('privacy-crash-reports').props.disabled).toBeFalsy() })

    await fireEvent(view.getByTestId('privacy-crash-reports'), 'valueChange', false)

    await waitFor(() => { expect(view.getByTestId('privacy-crash-reports').props.value).toBe(false) })
    expect(mockWrite).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ body: { crashReportsEnabled: false } }))
    expect(mockStore.get('wondermoney.crash-reports')).toBe('off')
  })

  // Offline, a server error or a refusal: what the person turned off stays off.
  it('keeps the switch and the device off when saving off fails, and says it was not saved', async () => {
    mockRead.mockResolvedValue(ON)
    mockWrite.mockRejectedValue(new Error('offline'))
    const view = await renderSection()
    await waitFor(() => { expect(view.getByTestId('privacy-analytics').props.disabled).toBeFalsy() })

    await fireEvent(view.getByTestId('privacy-analytics'), 'valueChange', false)

    expect(await view.findByText('Could not save. Try again.')).toBeOnTheScreen()
    expect(view.getByTestId('privacy-analytics').props.value).toBe(false)
    expect(mockStore.get('wondermoney.analytics')).toBe('off')
    expect(mockStore.get('wondermoney.telemetry-unsaved')).toBe('analytics')
  })

  it('puts the switch back to off when saving on fails', async () => {
    mockStore.set('wondermoney.crash-reports', 'off')
    mockRead.mockResolvedValue({ ...ON, crashReportsEnabled: false })
    mockWrite.mockRejectedValue(new Error('offline'))
    const view = await renderSection()
    await waitFor(() => { expect(view.getByTestId('privacy-crash-reports').props.disabled).toBeFalsy() })

    await fireEvent(view.getByTestId('privacy-crash-reports'), 'valueChange', true)

    expect(await view.findByText('Could not save. Try again.')).toBeOnTheScreen()
    expect(view.getByTestId('privacy-crash-reports').props.value).toBe(false)
    expect(mockStore.get('wondermoney.crash-reports')).toBe('off')
  })

  // The shared demo account may not change its settings on the server (403).
  it('changes only the device on the demo account', async () => {
    mockDemo.value = true
    mockRead.mockResolvedValue(ON)
    const view = await renderSection()
    await waitFor(() => { expect(view.getByTestId('privacy-analytics').props.disabled).toBeFalsy() })

    await fireEvent(view.getByTestId('privacy-analytics'), 'valueChange', false)
    await fireEvent(view.getByTestId('privacy-crash-reports'), 'valueChange', false)

    expect(mockWrite).not.toHaveBeenCalled()
    expect(view.getByTestId('privacy-analytics').props.value).toBe(false)
    expect(mockStore.get('wondermoney.analytics')).toBe('off')
    expect(mockStore.get('wondermoney.crash-reports')).toBe('off')
  })

  it("shows the account's choice, and only once it is read can it be changed", async () => {
    let answer: (value: object) => void = () => undefined
    mockRead.mockReturnValue(new Promise((resolve) => { answer = resolve }))
    const view = await renderSection()

    expect(view.getByTestId('privacy-analytics').props.disabled).toBe(true)

    answer({ ...ON, crashReportsEnabled: false, enabled: false })
    await waitFor(() => { expect(view.getByTestId('privacy-analytics').props.value).toBe(false) })
    expect(view.getByTestId('privacy-crash-reports').props.value).toBe(false)
  })

  it('says the app sends nothing on a server where it has no analytics or crash reports', async () => {
    Object.assign(mockInstalled, { analytics: false, errorReporting: false })
    mockRead.mockResolvedValue({ ...ON, available: false, distinctId: null })
    const view = await renderSection()

    expect(await view.findByText('The app sends no analytics or crash reports while it is connected to this server.')).toBeOnTheScreen()
    expect(view.queryByTestId('privacy-analytics')).toBeNull()
    expect(view.queryByTestId('privacy-crash-reports')).toBeNull()
  })

  it('still offers the analytics switch where only the server records events', async () => {
    Object.assign(mockInstalled, { analytics: false, errorReporting: false })
    mockRead.mockResolvedValue(ON)
    const view = await renderSection()

    expect(await view.findByTestId('privacy-analytics')).toBeOnTheScreen()
    expect(view.queryByTestId('privacy-crash-reports')).toBeNull()
  })
})
