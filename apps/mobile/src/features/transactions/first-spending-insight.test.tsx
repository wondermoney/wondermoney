import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, waitFor } from '@testing-library/react-native'
import { I18nextProvider } from 'react-i18next'

import { initMobileI18n } from '@/lib/i18n'

import { FirstSpendingInsight } from './first-spending-insight'
import { transactionFilterParams } from './transactions-contract'

const mockRead = jest.fn()
const mockCapture = jest.fn()
const mockStore = new Map<string, string>()
let mockHidden = false
let mockOwner = 1
let mockRole = 'member'
jest.mock('@/components/providers/product-runtime-provider', () => ({
  useProductRuntime: () => ({ runtime: { epochId: 6, principalId: 'session', apiClient: { read: mockRead } }, blockAccess: jest.fn() }),
}))
jest.mock('@/features/household/use-household', () => ({
  useHousehold: () => ({ data: { viewerAppuserKey: 3, members: [{ appuserKey: mockOwner, role: 'owner' }, { appuserKey: 3, role: mockRole }] } }),
}))
jest.mock('@/features/navigation/demo-banner', () => ({ useProfileDemoFlag: () => false }))
jest.mock('@/lib/privacy/privacy-mode', () => ({ usePrivacyMode: () => ({ hidden: mockHidden }) }))
jest.mock('@/lib/telemetry/analytics', () => ({ captureAnalyticsEvent: (...args: unknown[]) => mockCapture(...args) }))
jest.mock('expo-secure-store', () => ({
  getItemAsync: async (key: string) => mockStore.get(key),
  setItemAsync: async (key: string, value: string) => { mockStore.set(key, value) },
}))

it('hides private figures, opens only the missing expenses for that month and scopes dismissal to the household', async () => {
  const completeness = { currencyCode: 'EUR', isComplete: true, unconvertedTransactions: 0 }
  mockRead.mockImplementation(async ({ path }) => path.includes('cashflow')
    ? { completeness, cashflow: [{ date: '2025-03-01T00:00:00.000Z', expenses: 12 }] }
    : { completeness, totalSpending: 12, categorySpending: [{ categoryKey: -1, amount: 12 }] })
  const client = new QueryClient()
  const i18n = await initMobileI18n('en')
  const review = jest.fn()
  const content = () => <QueryClientProvider client={client}><I18nextProvider i18n={i18n}><FirstSpendingInsight writable onReview={review} /></I18nextProvider></QueryClientProvider>
  mockHidden = true
  const view = await render(content())
  expect(mockRead).not.toHaveBeenCalled()
  mockHidden = false
  await view.rerender(content())
  expect(await view.findByText(/March 2025/)).toBeOnTheScreen()
  await fireEvent.press(view.getByRole('button', { name: 'Review uncategorized spending' }))
  expect(transactionFilterParams(review.mock.calls[0][0], 'UTC')).toEqual({
    fromDate: String(new Date(2025, 2, 1).getTime()), toDate: String(new Date(2025, 2, 31, 23, 59, 59, 999).getTime()),
    timezone: 'UTC', categoryKeys: '__uncategorized__', direction: 'out', excludeNonSpending: 'true', excludeTransfers: 'true',
  })
  expect(mockCapture).toHaveBeenLastCalledWith('in_app_nudge_interacted', { action: 'clicked', nudge: 'first_spending' })
  await fireEvent.press(view.getByRole('button', { name: 'Dismiss spending insight' }))
  expect(view.queryByText(/March 2025/)).toBeNull()
  mockOwner = 2
  mockRole = 'viewer'
  await view.rerender(content())
  await waitFor(() => expect(view.getByText(/March 2025/)).toBeOnTheScreen())
  expect(view.queryByRole('button', { name: 'Review uncategorized spending' })).toBeNull()
  mockOwner = 1
  await view.rerender(content())
  expect(view.queryByText(/March 2025/)).toBeNull()
  await view.unmount()
  client.clear()
})
