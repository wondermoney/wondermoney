import { fireEvent, render } from '@testing-library/react-native'
import { I18nextProvider } from 'react-i18next'

import { ApiError } from '@/lib/api/errors'
import { initMobileI18n } from '@/lib/i18n'

import { NetWorthHistoryReportRoute } from './net-worth-history-report-route'

jest.mock('victory-native', () => ({
  CartesianChart: (props: { children: (args: { points: { value: unknown } }) => React.ReactNode }) => props.children({ points: { value: [] } }),
  Line: () => null,
}))

const mockReplace = jest.fn()
const mockRefetch = jest.fn()

const responseData = {
  data: [{ date: '2026-07-01', netWorth: 1200, breakdown: { assets: 1500, liabilities: 300 } }],
  currencyCode: 'EUR',
  generatedAt: '2026-08-11T00:00:00.000Z',
  filters: {},
}

let mockQuery: { data?: unknown; isLoading: boolean; isFetching: boolean; isAccessTransition: boolean; error: unknown; refetch: jest.Mock } = {
  data: responseData, isLoading: false, isFetching: false, isAccessTransition: false, error: null, refetch: mockRefetch,
}

jest.mock('expo-router', () => ({ useRouter: () => ({ replace: mockReplace }) }))
jest.mock('./use-net-worth-history-report', () => ({ useNetWorthHistoryReport: (...args: unknown[]) => mockUseNetWorthHistoryReport(...args) }))
// The household's first account belongs to a member who keeps dollars; the viewer keeps euros.
jest.mock('@/features/accounts/use-accounts', () => ({ useAccounts: () => ({ data: { accounts: [{ accountOwnerAppuserKey: { currencyKey: { code: 'USD' } }, currencyKey: { code: 'USD' } }] } }) }))
jest.mock('./use-report-filter-options', () => ({ useReportFilterOptions: () => ({ accounts: [], categories: [], merchants: [], currencies: [] }) }))
jest.mock('./use-report-export', () => ({ useReportExport: () => ({ state: { status: 'idle' }, exportCsv: jest.fn() }) }))

const mockUseNetWorthHistoryReport = jest.fn((..._args: unknown[]) => mockQuery)

async function renderRoute() {
  const i18n = await initMobileI18n('en')
  return render(<I18nextProvider i18n={i18n}><NetWorthHistoryReportRoute /></I18nextProvider>)
}

describe('NetWorthHistoryReportRoute', () => {
  beforeEach(() => {
    mockReplace.mockReset()
    mockRefetch.mockReset()
    mockQuery = { data: responseData, isLoading: false, isFetching: false, isAccessTransition: false, error: null, refetch: mockRefetch }
  })

  it('maps a loaded response into the screen', async () => {
    const view = await renderRoute()
    expect(view.getByLabelText('Assets, €1,500.00')).toBeTruthy()
  })

  it('labels amounts with the currency the report names, not the first account owner\'s', async () => {
    mockQuery = { ...mockQuery, data: { ...responseData, currencyCode: 'GBP' } }
    const view = await renderRoute()
    expect(view.getByLabelText('Assets, £1,500.00')).toBeTruthy()
    expect(view.queryAllByText(/\$/)).toHaveLength(0)
  })

  it('shows plain figures when an older API names no currency, rather than guessing one', async () => {
    const { currencyCode: _named, ...unnamed } = responseData
    mockQuery = { ...mockQuery, data: unnamed }
    const view = await renderRoute()
    expect(view.getByLabelText('Assets, 1,500.00')).toBeTruthy()
  })

  it('surfaces invalid-response distinctly and navigates back to the reports hub', async () => {
    mockQuery = { ...mockQuery, data: undefined, error: new ApiError('invalid-response') }
    const view = await renderRoute()
    expect(view.getByText('The report data received could not be verified')).toBeOnTheScreen()
    await fireEvent.press(view.getByRole('button', { name: 'Back' }))
    expect(mockReplace).toHaveBeenCalledWith('/reports')
  })
})
