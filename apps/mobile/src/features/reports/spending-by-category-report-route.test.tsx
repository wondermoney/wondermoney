import { fireEvent, render } from '@testing-library/react-native'
import { I18nextProvider } from 'react-i18next'

import { ApiError } from '@/lib/api/errors'
import { initMobileI18n } from '@/lib/i18n'

import { SpendingByCategoryReportRoute } from './spending-by-category-report-route'

const mockReplace = jest.fn()
const mockRefetch = jest.fn()

const responseData = {
  data: [{ categoryKey: 'a', parentKey: null, name: 'Groceries', color: '#111111', totalAmount: 150, transactionCount: 3, percentOfTotal: 100 }],
  completeness: { currencyCode: 'EUR', isComplete: true, unconvertedTransactions: 0 },
  generatedAt: '2026-08-11T00:00:00.000Z',
  filters: {},
}

let mockQuery: { data?: unknown; isLoading: boolean; isFetching: boolean; isAccessTransition: boolean; error: unknown; refetch: jest.Mock; priorData?: unknown } = {
  data: responseData, isLoading: false, isFetching: false, isAccessTransition: false, error: null, refetch: mockRefetch, priorData: undefined,
}

jest.mock('expo-router', () => ({ useRouter: () => ({ replace: mockReplace }) }))
jest.mock('./use-spending-by-category-report', () => ({ useSpendingByCategoryReport: (...args: unknown[]) => mockUseSpendingByCategoryReport(...args) }))
// The household's first account belongs to a member who keeps dollars; the viewer keeps euros.
jest.mock('@/features/accounts/use-accounts', () => ({ useAccounts: () => ({ data: { accounts: [{ accountOwnerAppuserKey: { currencyKey: { code: 'USD' } }, currencyKey: { code: 'USD' } }] } }) }))
jest.mock('./use-report-filter-options', () => ({ useReportFilterOptions: () => ({ accounts: [], categories: [], merchants: [], currencies: [] }) }))
jest.mock('./use-report-export', () => ({ useReportExport: () => ({ state: { status: 'idle' }, exportCsv: jest.fn() }) }))

const mockUseSpendingByCategoryReport = jest.fn((..._args: unknown[]) => mockQuery)

async function renderRoute() {
  const i18n = await initMobileI18n('en')
  return render(<I18nextProvider i18n={i18n}><SpendingByCategoryReportRoute /></I18nextProvider>)
}

describe('SpendingByCategoryReportRoute', () => {
  beforeEach(() => {
    mockReplace.mockReset()
    mockRefetch.mockReset()
    mockQuery = { data: responseData, isLoading: false, isFetching: false, isAccessTransition: false, error: null, refetch: mockRefetch, priorData: undefined }
  })

  it('maps a loaded response into the screen', async () => {
    const view = await renderRoute()
    expect(view.getByLabelText('Groceries, €150.00')).toBeTruthy()
  })

  it('does not imply a trend when the comparison query has finished without data', async () => {
    const view = await renderRoute()
    expect(view.getByLabelText('Groceries, €150.00')).toBeTruthy()
    expect(view.queryByText('vs. prior period')).toBeNull()
  })

  it.each(['current', 'prior'])('withholds the trend when the %s period excludes unconverted spending', async (period) => {
    const partial = { ...responseData, completeness: { ...responseData.completeness, isComplete: false, unconvertedTransactions: 1 } }
    mockQuery = {
      ...mockQuery,
      data: period === 'current' ? partial : responseData,
      priorData: period === 'prior' ? partial : responseData,
    }
    const view = await renderRoute()
    expect(view.getByLabelText('Groceries, €150.00')).toBeOnTheScreen()
    expect(view.queryByText('vs. prior period')).toBeNull()
  })

  it('shows the trend when both periods have complete figures', async () => {
    mockQuery = { ...mockQuery, priorData: responseData }
    const view = await renderRoute()
    expect(view.getByText('vs. prior period')).toBeOnTheScreen()
  })

  it('surfaces invalid-response distinctly and navigates back to the reports hub', async () => {
    mockQuery = { ...mockQuery, data: undefined, error: new ApiError('invalid-response') }
    const view = await renderRoute()
    expect(view.getByText('The report data received could not be verified')).toBeOnTheScreen()
    await fireEvent.press(view.getByRole('button', { name: 'Back' }))
    expect(mockReplace).toHaveBeenCalledWith('/reports')
  })
})
