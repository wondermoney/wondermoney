import { renderHook } from '@testing-library/react-native'

import { useEmailLinkAnalytics } from '@/features/root/use-email-link-analytics'
import { extractEmailCampaignFromUrl } from './email-campaign'

const mockCapture = jest.fn()
let mockInitialUrl: string | null = null
type UrlListener = (event: { url: string }) => void
const urlListeners: UrlListener[] = []

jest.mock('@/lib/telemetry/analytics', () => ({
  captureAnalyticsEvent: (...args: unknown[]) => mockCapture(...args),
}))
jest.mock('@/lib/navigation/early-link', () => ({
  getStartLink: () => null,
}))
jest.mock('expo-linking', () => ({
  getLinkingURL: () => mockInitialUrl,
  addEventListener: (_event: string, listener: UrlListener) => {
    urlListeners.push(listener)
    return { remove: () => urlListeners.splice(urlListeners.indexOf(listener), 1) }
  },
}))

describe('extractEmailCampaignFromUrl', () => {
  it('extracts allowlisted campaigns from standard UTM email links', () => {
    expect(
      extractEmailCampaignFromUrl(
        'https://app.wonder.money/en/accounts?utm_source=wondermoney&utm_medium=email&utm_campaign=weekly_insights',
      ),
    ).toBe('weekly_insights')
  })

  it('extracts allowlisted campaigns from mobile ?campaign= deep links', () => {
    expect(extractEmailCampaignFromUrl('wondermoney://accounts?campaign=budget_alert')).toBe('budget_alert')
    expect(extractEmailCampaignFromUrl('wondermoney://more/banking?campaign=bank_connection_alert')).toBe('bank_connection_alert')
  })

  it('rejects non-allowlisted campaigns, other UTM sources and invalid URLs', () => {
    expect(extractEmailCampaignFromUrl('wondermoney://accounts?campaign=user@example.com')).toBeUndefined()
    expect(extractEmailCampaignFromUrl('wondermoney://accounts?campaign=unknown_campaign')).toBeUndefined()
    expect(
      extractEmailCampaignFromUrl(
        'https://app.wonder.money/en?utm_source=other&utm_medium=email&utm_campaign=weekly_insights',
      ),
    ).toBeUndefined()
    expect(extractEmailCampaignFromUrl('not-a-valid-url')).toBeUndefined()
  })
})

describe('useEmailLinkAnalytics', () => {
  beforeEach(() => {
    mockCapture.mockReset()
    mockInitialUrl = null
    urlListeners.length = 0
  })

  it('captures email_link_opened once on initial deep link and on warm links', async () => {
    mockInitialUrl = 'wondermoney://accounts?campaign=first_data'
    await renderHook(() => useEmailLinkAnalytics())

    expect(mockCapture).toHaveBeenCalledTimes(1)
    expect(mockCapture).toHaveBeenCalledWith('email_link_opened', { campaign: 'first_data' })

    // A later tap may have the same URL, even for a different week's email.
    urlListeners[0]?.({ url: 'wondermoney://accounts?campaign=first_data' })
    expect(mockCapture).toHaveBeenCalledTimes(2)

    // A new email link is captured.
    urlListeners[0]?.({ url: 'wondermoney://budgets?utm_source=wondermoney&utm_medium=email&utm_campaign=budget_alert' })
    expect(mockCapture).toHaveBeenCalledTimes(3)
    expect(mockCapture).toHaveBeenLastCalledWith('email_link_opened', { campaign: 'budget_alert' })

    // Non-allowlisted campaign is ignored.
    urlListeners[0]?.({ url: 'wondermoney://budgets?campaign=not_allowed' })
    expect(mockCapture).toHaveBeenCalledTimes(3)
  })
})
