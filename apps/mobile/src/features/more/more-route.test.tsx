import { fireEvent, render, waitFor } from '@testing-library/react-native'
import { I18nextProvider } from 'react-i18next'

import { initMobileI18n } from '@/lib/i18n'
import { captureAnalyticsEvent } from '@/lib/telemetry/analytics'

import { externalDestinations, whatsNewDocs } from './link-policy'
import { MoreRoute } from './more-route'

const mockOpenURL = jest.fn()
const mockPush = jest.fn()
const mockSignOut = jest.fn()
jest.mock('@/lib/telemetry/analytics', () => ({ captureAnalyticsEvent: jest.fn() }))
const captured = jest.mocked(captureAnalyticsEvent)
jest.mock('expo-linking', () => ({ openURL: (destination: string) => mockOpenURL(destination) }))
const mockOpenBrowser = jest.fn()
jest.mock('expo-web-browser', () => ({ openBrowserAsync: (destination: string) => mockOpenBrowser(destination) }))
jest.mock('expo-router', () => ({ useIsFocused: () => true, usePreventRemove: () => jest.fn(), useRouter: () => ({ push: mockPush }) }))
jest.mock('./app-display-info', () => ({
  getRuntimeAppDisplayInfo: () => ({ version: '1.0.0', environment: 'local' }),
  getRuntimeAppVersion: () => ({ version: '1.0.0', buildNumber: null, updateId: null }),
}))
jest.mock('@/components/providers/product-runtime-provider', () => ({
  useProductRuntime: () => ({ signOut: mockSignOut }),
}))
jest.mock('@/features/self/use-self-resource', () => ({
  useProfile: () => ({ data: { profile: { emailAddress: 'person@wonder.money' } } }),
}))
const mockPendingCount = { available: true, count: 2 }
jest.mock('@/features/assistant-proposals/use-assistant-proposals', () => ({
  usePendingProposalCount: () => mockPendingCount,
}))
let mockMarketData = true
let mockHasAssistant = true
jest.mock('@/features/assistant/use-assistant-consent', () => ({ useAssistantAvailable: () => mockHasAssistant }))
jest.mock('@/lib/server/use-instance', () => ({
  useFeature: (select: (features: { marketData: boolean }) => boolean) => select({ marketData: mockMarketData }),
  useServerBuildInfo: () => ({ commit: 'abc1234', version: '1.1.0' }),
}))

describe('MoreRoute', () => {
  beforeEach(() => {
    mockOpenURL.mockReset().mockResolvedValue(undefined)
    mockOpenBrowser.mockReset().mockResolvedValue({ type: 'dismiss' })
    mockSignOut.mockReset()
    captured.mockClear()
  })

  it('opens the assistant only where there is one', async () => {
    const i18n = await initMobileI18n('en')
    const view = await render(<I18nextProvider i18n={i18n}><MoreRoute /></I18nextProvider>)
    await fireEvent.press(view.getByTestId('more-assistant'))
    expect(mockPush).toHaveBeenLastCalledWith('/more/assistant')

    mockHasAssistant = false
    await view.rerender(<I18nextProvider i18n={i18n}><MoreRoute /></I18nextProvider>)
    expect(view.queryByTestId('more-assistant')).toBeNull()
    mockHasAssistant = true
  })

  it('signs out through the account menu, matching where the web app puts it', async () => {
    const i18n = await initMobileI18n('en')
    const view = await render(<I18nextProvider i18n={i18n}><MoreRoute /></I18nextProvider>)
    expect(view.getByText('person@wonder.money')).toBeOnTheScreen()
    await fireEvent.press(view.getByRole('button', { name: 'Sign out, opens in the app' }))
    expect(mockSignOut).toHaveBeenCalledTimes(1)
  })

  it('opens Help in the app language even when the browser uses another language', async () => {
    const i18n = await initMobileI18n('it')
    const view = await render(<I18nextProvider i18n={i18n}><MoreRoute /></I18nextProvider>)
    await fireEvent.press(view.getByRole('button', { name: /^Aiuto,/ }))
    expect(mockOpenURL).toHaveBeenLastCalledWith('https://docs.wonder.money/it')
  })

  it("opens What's new in the app's language", async () => {
    const i18n = await initMobileI18n('pt-PT')
    const view = await render(<I18nextProvider i18n={i18n}><MoreRoute /></I18nextProvider>)
    await fireEvent.press(view.getByRole('button', { name: /^Novidades,/ }))
    expect(mockOpenURL).toHaveBeenLastCalledWith('https://docs.wonder.money/pt/docs/whats-new')
  })

  it('flags the English privacy policy and terms in Italian', async () => {
    const i18n = await initMobileI18n('it')
    const view = await render(<I18nextProvider i18n={i18n}><MoreRoute /></I18nextProvider>)
    await fireEvent.press(view.getByRole('button', { name: /^Informativa sulla privacy \(in inglese\),/ }))
    expect(mockOpenURL).toHaveBeenLastCalledWith(externalDestinations.privacy)
    await fireEvent.press(view.getByRole('button', { name: /^Termini di servizio \(in inglese\),/ }))
    expect(mockOpenURL).toHaveBeenLastCalledWith(externalDestinations.terms)
  })

  it('does not open a destination on render and uses exact policy destinations on action', async () => {
    const i18n = await initMobileI18n('en')
    const view = await render(<I18nextProvider i18n={i18n}><MoreRoute /></I18nextProvider>)
    expect(mockOpenURL).not.toHaveBeenCalled()
    await fireEvent.press(view.getByRole('button', { name: 'Privacy policy, opens outside the app' }))
    expect(mockOpenURL).toHaveBeenLastCalledWith(externalDestinations.privacy)
    await fireEvent.press(view.getByRole('button', { name: 'Terms of service, opens outside the app' }))
    expect(mockOpenURL).toHaveBeenLastCalledWith(externalDestinations.terms)
    await fireEvent.press(view.getByRole('button', { name: 'Support, opens your mail app' }))
    expect(mockOpenURL.mock.calls.at(-1)?.[0]).toMatch(/^mailto:support@wonder\.money\?/)
    await fireEvent.press(view.getByRole('button', { name: 'Settings, opens in the app' }))
    expect(mockPush).toHaveBeenLastCalledWith('/settings/profile')
    await fireEvent.press(view.getByRole('button', { name: 'Overview, opens in the app' }))
    expect(mockPush).toHaveBeenLastCalledWith('/accounts')
    await fireEvent.press(view.getByRole('button', { name: 'Transactions, opens in the app' }))
    expect(mockPush).toHaveBeenLastCalledWith('/accounts/transactions')
    await fireEvent.press(view.getByRole('button', { name: 'Bills & subscriptions, opens in the app' }))
    expect(mockPush).toHaveBeenLastCalledWith('/accounts/recurring')
    await fireEvent.press(view.getByRole('button', { name: 'Financial Markets, opens in the app' }))
    expect(mockPush).toHaveBeenLastCalledWith('/markets')
    await fireEvent.press(view.getByRole('button', { name: 'Loans, opens in the app' }))
    expect(mockPush).toHaveBeenLastCalledWith('/loans')
    await fireEvent.press(view.getByRole('button', { name: 'Groups, opens in the app' }))
    expect(mockPush).toHaveBeenLastCalledWith('/groups')
    await fireEvent.press(view.getByRole('button', { name: 'Goals, opens in the app' }))
    expect(mockPush).toHaveBeenLastCalledWith('/goals')
    await fireEvent.press(view.getByRole('button', { name: 'Reports, opens in the app' }))
    expect(mockPush).toHaveBeenLastCalledWith('/reports')
  })

  it.each([
    ['Privacy policy', externalDestinations.privacy],
    ['Terms of service', externalDestinations.terms],
    ['Help', 'https://docs.wonder.money/en'],
    ["What's new", whatsNewDocs.en],
  ])('opens %s in the in-app browser when iOS refuses the link (#830)', async (name, url) => {
    mockOpenURL.mockRejectedValue(new Error(`Unable to open URL: ${url}`))
    const i18n = await initMobileI18n('en')
    const view = await render(<I18nextProvider i18n={i18n}><MoreRoute /></I18nextProvider>)
    await fireEvent.press(view.getByRole('button', { name: `${name}, opens outside the app` }))
    await waitFor(() => expect(mockOpenBrowser).toHaveBeenCalledWith(url))
    expect(view.queryByText(/^Could not open/)).toBeNull()
  })

  it('says so when the privacy policy opens neither way', async () => {
    mockOpenURL.mockRejectedValue(new Error('Unable to open URL'))
    mockOpenBrowser.mockRejectedValue(new Error('No browser'))
    const i18n = await initMobileI18n('en')
    const view = await render(<I18nextProvider i18n={i18n}><MoreRoute /></I18nextProvider>)
    await fireEvent.press(view.getByRole('button', { name: 'Privacy policy, opens outside the app' }))
    expect(await view.findByText('Could not open Privacy policy. Try again')).toBeOnTheScreen()
  })

  it('submits feedback through the enriched, approved mailto destination', async () => {
    const i18n = await initMobileI18n('en')
    const view = await render(<I18nextProvider i18n={i18n}><MoreRoute /></I18nextProvider>)
    await fireEvent.press(view.getByRole('button', { name: 'Share feedback, opens in the app' }))
    await fireEvent.press(view.getByRole('radio', { name: 'Bug' }))
    await fireEvent.changeText(view.getByLabelText('Your feedback'), 'The app crashed on launch')
    await fireEvent.press(view.getByRole('button', { name: 'Send feedback' }))
    const destination = mockOpenURL.mock.calls.at(-1)?.[0] as string
    expect(destination).toMatch(/^mailto:support@wonder\.money\?/)
    expect(destination).toContain(encodeURIComponent('WonderMoney feedback: Bug'))
    expect(destination).toContain(encodeURIComponent('The app crashed on launch'))
  })

  it('records only the category after the mail app opens, even after a failed handoff', async () => {
    mockOpenURL.mockRejectedValueOnce(new Error('No mail app'))
    const i18n = await initMobileI18n('en')
    const view = await render(<I18nextProvider i18n={i18n}><MoreRoute /></I18nextProvider>)
    await fireEvent.press(view.getByRole('button', { name: 'Share feedback, opens in the app' }))
    expect(captured).not.toHaveBeenCalled()

    await fireEvent.press(view.getByRole('radio', { name: 'Feature request' }))
    await fireEvent.changeText(view.getByLabelText('Your feedback'), 'Please add a widget for my balance')
    await fireEvent.press(view.getByRole('button', { name: 'Send feedback' }))

    expect(mockOpenURL).toHaveBeenCalledTimes(1)
    expect(captured).not.toHaveBeenCalled()
    await fireEvent.press(view.getByRole('button', { name: 'Send feedback' }))
    expect(mockOpenURL).toHaveBeenCalledTimes(2)
    expect(captured.mock.calls).toEqual([['feedback_submitted', { category: 'feature_request' }]])
    expect(JSON.stringify(captured.mock.calls)).not.toContain('widget')
  })

  it('captures nothing for the navigation and support-mail actions the ADR does not approve', async () => {
    const i18n = await initMobileI18n('en')
    const view = await render(<I18nextProvider i18n={i18n}><MoreRoute /></I18nextProvider>)

    await fireEvent.press(view.getByRole('button', { name: 'Support, opens your mail app' }))
    await fireEvent.press(view.getByRole('button', { name: 'Privacy policy, opens outside the app' }))
    await fireEvent.press(view.getByRole('button', { name: 'Reports, opens in the app' }))

    expect(captured).not.toHaveBeenCalled()
  })
  it('leaves Financial Markets out on a server without market data', async () => {
    mockMarketData = false
    try {
      const i18n = await initMobileI18n('en')
      const view = await render(<I18nextProvider i18n={i18n}><MoreRoute /></I18nextProvider>)
      expect(view.getByText('Goals')).toBeOnTheScreen()
      expect(view.queryByText('Financial Markets')).toBeNull()
    } finally {
      mockMarketData = true
    }
  })
  it('opens Pending changes from its row, and leaves the row out when proposals are unavailable', async () => {
    const i18n = await initMobileI18n('en')
    const view = await render(<I18nextProvider i18n={i18n}><MoreRoute /></I18nextProvider>)
    await fireEvent.press(view.getByRole('button', { name: 'Pending changes, 2 waiting, opens in the app' }))
    expect(mockPush).toHaveBeenLastCalledWith('/more/pending-changes')
    await view.unmount()

    mockPendingCount.available = false
    const hidden = await render(<I18nextProvider i18n={i18n}><MoreRoute /></I18nextProvider>)
    expect(hidden.queryByText('Pending changes')).toBeNull()
    mockPendingCount.available = true
  })
})
