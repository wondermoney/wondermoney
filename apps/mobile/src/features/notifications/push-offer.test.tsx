import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render, waitFor, within } from '@testing-library/react-native'
import { I18nextProvider } from 'react-i18next'

import { ApiError } from '@/lib/api/errors'
import { initMobileI18n } from '@/lib/i18n'
import type { PushPermission } from '@/lib/push/push-device'

import { PushOffer } from './push-offer'
import { PUSH_OFFER_KEYS } from './push-offer-store'
import type { PushCategory, PushPreferencesDto } from './push-contract'

const OFF: PushPreferencesDto = { bankSyncAlerts: false, budgetAlerts: false, creditCardDueReminders: false }
const TITLE = 'Get bank connection alerts on this phone?'
const TOKEN = 'ExponentPushToken[phone-0001]'

const mockKeychain = new Map<string, string>()
let mockKeychainFails = false
let mockWriteFails = false
jest.mock('expo-secure-store', () => ({
  getItemAsync: async (key: string) => {
    if (mockKeychainFails) throw new Error('locked')
    return mockKeychain.get(key) ?? null
  },
  setItemAsync: async (key: string, value: string) => {
    if (mockWriteFails) throw new Error('locked')
    mockKeychain.set(key, value)
  },
}))

let mockFocused = true
let mockOnboarding = false
jest.mock('@/features/onboarding/use-onboarding-bootstrap', () => ({
  useOnboardingBootstrap: () => ({ data: { onboarding: { required: true, completed: !mockOnboarding } } }),
}))
let mockVisit = 'visit'
const mockPush = jest.fn()
jest.mock('expo-router', () => ({
  useIsFocused: () => mockFocused,
  useRoute: () => ({ key: mockVisit }),
  useRouter: () => ({ push: mockPush }),
}))

const mockCapture = jest.fn()
jest.mock('@/lib/telemetry/analytics', () => ({
  captureAnalyticsEvent: (...args: unknown[]) => mockCapture(...args),
}))

let mockDemo: boolean | undefined
jest.mock('@/features/navigation/demo-banner', () => ({ useProfileDemoFlag: () => mockDemo }))
let mockPushOn = true
jest.mock('@/lib/server/use-instance', () => ({
  useConfirmedFeature: (select: (features: { push?: boolean }) => boolean | undefined) => select({ push: mockPushOn }) === true,
}))

const mockDevice = {
  appVersion: '1.0.0',
  getPermission: jest.fn<Promise<PushPermission>, []>(),
  getToken: jest.fn<Promise<string | null>, []>(),
  platform: 'ios' as const,
  requestPermission: jest.fn<Promise<PushPermission>, []>(),
  stopTokenUpdates: jest.fn(async () => undefined),
}
jest.mock('@/lib/push/push-device', () => ({ get expoPushDevice() { return mockDevice } }))

let mockStored: PushPreferencesDto = OFF
const mockRead = jest.fn(async () => mockStored)
const mockWrites: { body: unknown; path: string }[] = []
const mockWrite = jest.fn(async (endpoint: { path: string }, options: { body?: unknown }): Promise<unknown> => {
  mockWrites.push({ body: options.body, path: endpoint.path })
  return endpoint.path.endsWith('push-preferences') ? { ...mockStored, ...(options.body as object) } : undefined
})
const mockRuntime = { apiClient: { read: mockRead, write: mockWrite }, epochId: 1 }
jest.mock('@/components/providers/product-runtime-provider', () => ({
  useProductRuntime: () => ({ blockAccess: jest.fn(), runtime: mockRuntime }),
}))

let visits = 0
async function renderOffer(client = new QueryClient({ defaultOptions: { queries: { retry: false } } }), category: PushCategory = 'bankSyncAlerts', confirmation?: string) {
  const i18n = await initMobileI18n('en')
  const view = await render(
    <QueryClientProvider client={client}>
      <I18nextProvider i18n={i18n}><PushOffer category={category} confirmation={confirmation} /></I18nextProvider>
    </QueryClientProvider>,
  )
  // Every check the offer waits for has answered.
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)) })
  return { client, view }
}
const turnOn = async (view: Awaited<ReturnType<typeof renderOffer>>['view']) => {
  await fireEvent.press(view.getByRole('button', { name: 'Turn on' }))
}

describe('PushOffer', () => {
  beforeEach(() => {
    mockKeychain.clear(); mockKeychainFails = false; mockWriteFails = false
    mockFocused = true; mockOnboarding = false
    mockVisit = `visit-${visits += 1}`
    mockDemo = false; mockPushOn = true; mockStored = OFF
    mockWrites.length = 0
    mockCapture.mockReset()
    mockPush.mockClear(); mockRead.mockClear(); mockWrite.mockClear()
    mockDevice.getPermission.mockReset().mockResolvedValue('undetermined')
    mockDevice.requestPermission.mockReset().mockResolvedValue('granted')
    mockDevice.getToken.mockReset().mockResolvedValue(TOKEN)
  })

  it.each(['budgetAlerts', 'creditCardDueReminders'] as const)('offers %s independently and changes only its own switch', async (category) => {
    mockStored = { ...OFF, bankSyncAlerts: true }
    const { view } = await renderOffer(undefined, category)
    expect(view.getByText(/lock screen/u)).toBeOnTheScreen()
    expect(mockCapture.mock.calls).toEqual([['push_offer_shown', { category }]])
    expect(mockDevice.requestPermission).not.toHaveBeenCalled()
    await turnOn(view)
    await waitFor(() => expect(mockWrites.at(-1)).toEqual({ path: '/v1/user/me/push-preferences', body: { [category]: true } }))
    expect(mockCapture.mock.calls).toEqual([
      ['push_offer_shown', { category }],
      ['push_category_toggled', { category, enabled: true }],
    ])
    expect(view.queryByRole('button', { name: 'Turn on' })).toBeNull()
  })

  it('keeps the first save confirmation in the offer, then on its own after dismissal', async () => {
    const confirmation = 'First budget saved.'
    const { view } = await renderOffer(undefined, 'budgetAlerts', confirmation)
    expect(within(view.getByTestId('push-offer')).getByText(confirmation)).toBeOnTheScreen()
    expect(view.getAllByText(confirmation)).toHaveLength(1)
    await fireEvent.press(view.getByRole('button', { name: 'Not now' }))
    expect(view.queryByTestId('push-offer')).toBeNull()
    expect(view.getByText(confirmation)).toBeOnTheScreen()
    expect(mockDevice.requestPermission).not.toHaveBeenCalled()
    expect(mockWrites).toEqual([])
  })

  it('remembers each category separately across statement views and imports', async () => {
    for (const category of ['budgetAlerts', 'creditCardDueReminders', 'creditCardDueReminders', 'budgetAlerts'] as const) {
      mockVisit = `visit-${visits += 1}`
      const { view } = await renderOffer(undefined, category)
      const dismiss = view.queryByRole('button', { name: 'Not now' })
      if (dismiss) await fireEvent.press(dismiss)
      await view.unmount()
    }
    expect(mockCapture.mock.calls).toEqual([
      ['push_offer_shown', { category: 'budgetAlerts' }],
      ['push_offer_shown', { category: 'creditCardDueReminders' }],
    ])
    expect(mockWrites).toEqual([])
  })

  it.each(['budgetAlerts', 'creditCardDueReminders'] as const)('skips %s when already enabled', async (category) => {
    mockStored = { ...OFF, [category]: true }
    const { view } = await renderOffer(undefined, category)
    expect(view.queryByTestId('push-offer')).toBeNull()
    expect(mockCapture).not.toHaveBeenCalled()
  })

  it('shows without asking the phone for permission, and changes nothing by itself', async () => {
    const { view } = await renderOffer()
    expect(view.getByText(TITLE)).toBeOnTheScreen()
    expect(mockDevice.requestPermission).not.toHaveBeenCalled()
    expect(mockDevice.getToken).not.toHaveBeenCalled()
    expect(mockWrites).toEqual([])
    expect(mockCapture).toHaveBeenCalledWith('push_offer_shown', { category: 'bankSyncAlerts' })
  })

  it('asks for permission on "Turn on", then registers the phone and turns on bank alerts only', async () => {
    const { view } = await renderOffer()
    await turnOn(view)
    await waitFor(() => expect(view.getByText('Bank connection alerts are on')).toBeOnTheScreen())
    expect(mockCapture.mock.calls).toEqual([
      ['push_offer_shown', { category: 'bankSyncAlerts' }],
      ['push_category_toggled', { category: 'bankSyncAlerts', enabled: true }],
    ])
    expect(mockDevice.requestPermission).toHaveBeenCalledTimes(1)
    expect(mockWrites).toEqual([
      { body: { appVersion: '1.0.0', platform: 'ios', token: TOKEN }, path: '/v1/user/me/push-devices' },
      { body: { bankSyncAlerts: true }, path: '/v1/user/me/push-preferences' },
    ])
    expect(view.queryByRole('button', { name: 'Turn on' })).toBeNull()
  })

  it('leaves everything off when permission is refused, and says how to change it', async () => {
    mockDevice.requestPermission.mockResolvedValue('denied')
    const { view } = await renderOffer()
    await turnOn(view)
    await waitFor(() => expect(view.getByText(/turned off for WonderMoney in your phone's settings/u)).toBeOnTheScreen())
    expect(mockWrites).toEqual([])
    expect(mockDevice.getToken).not.toHaveBeenCalled()

    expect(mockCapture.mock.calls).toEqual([['push_offer_shown', { category: 'bankSyncAlerts' }]])

    // Allowed in the phone's settings since: the same button works.
    mockDevice.getPermission.mockResolvedValue('granted')
    await turnOn(view)
    await waitFor(() => expect(view.getByText('Bank connection alerts are on')).toBeOnTheScreen())
  })

  it('says so when this phone can get no push token', async () => {
    mockDevice.getToken.mockResolvedValue(null)
    const { view } = await renderOffer()
    await turnOn(view)
    await waitFor(() => expect(view.getByText(/can't receive push notifications/u)).toBeOnTheScreen())
    expect(mockWrites).toEqual([])
  })

  it('offers to try again when the server cannot be reached', async () => {
    mockWrite.mockRejectedValueOnce(new ApiError('network'))
    const { view } = await renderOffer()
    await turnOn(view)
    await waitFor(() => expect(view.getByText('This change could not be saved. Try again.')).toBeOnTheScreen())
    await turnOn(view)
    await waitFor(() => expect(view.getByText('Bank connection alerts are on')).toBeOnTheScreen())
  })

  it('goes away on "Not now" and does not come back after another connection', async () => {
    const first = await renderOffer()
    await fireEvent.press(first.view.getByRole('button', { name: 'Not now' }))
    expect(first.view.queryByTestId('push-offer')).toBeNull()
    await first.view.unmount()

    mockVisit = 'another connection'
    const second = await renderOffer()
    expect(second.view.queryByTestId('push-offer')).toBeNull()
    expect(mockWrites).toEqual([])
  })

  it('is made once even when the person ignores it', async () => {
    const first = await renderOffer()
    expect(mockKeychain.has(PUSH_OFFER_KEYS.bankSyncAlerts)).toBe(true)
    await first.view.unmount()

    mockVisit = 'another connection'
    const second = await renderOffer()
    expect(second.view.queryByTestId('push-offer')).toBeNull()
  })

  // The app lock replaces the screen when iOS shows its permission prompt.
  it('keeps the answer when the screen is replaced while the phone asks for permission', async () => {
    let answer!: (permission: PushPermission) => void
    mockDevice.requestPermission.mockReturnValue(new Promise((resolve) => { answer = resolve }))
    const { client, view } = await renderOffer()
    await turnOn(view)
    await waitFor(() => expect(mockDevice.requestPermission).toHaveBeenCalled())
    await view.unmount()
    await act(async () => { answer('denied'); await new Promise((resolve) => setTimeout(resolve, 0)) })

    const back = await renderOffer(client)
    expect(mockCapture.mock.calls).toEqual([['push_offer_shown', { category: 'bankSyncAlerts' }]])
    expect(back.view.getByText(/turned off for WonderMoney in your phone's settings/u)).toBeOnTheScreen()
  })

  it('links to the notification settings for the other categories', async () => {
    const { view } = await renderOffer()
    await fireEvent.press(view.getByRole('button', { name: 'Other notifications' }))
    expect(mockPush).toHaveBeenCalledWith('/settings/notifications')
  })

  it.each<[string, () => void]>([
    ['onboarding is in progress', () => { mockOnboarding = true }],
    ['the screen is in the background', () => { mockFocused = false }],
    ['the phone cannot remember an offer', () => { mockWriteFails = true }],
    ['bank alerts are already on', () => { mockStored = { ...OFF, bankSyncAlerts: true } }],
    ['another push category is already on', () => { mockStored = { ...OFF, budgetAlerts: true } }],
    ['the phone has refused permission', () => { mockDevice.getPermission.mockResolvedValue('denied') }],
    ['the account is the demo', () => { mockDemo = true }],
    ['the account is not known yet', () => { mockDemo = undefined }],
    ['the server has no push', () => { mockPushOn = false }],
    ['the switches could not be read', () => { mockRead.mockRejectedValueOnce(new ApiError('network')) }],
    ['the phone cannot say whether it was made', () => { mockKeychainFails = true }],
  ])('is not made when %s', async (_reason, arrange) => {
    arrange()
    const { view } = await renderOffer()
    expect(view.queryByTestId('push-offer')).toBeNull()
    expect(mockKeychain.has(PUSH_OFFER_KEYS.bankSyncAlerts)).toBe(false)
    expect(mockDevice.requestPermission).not.toHaveBeenCalled()
  })
})
