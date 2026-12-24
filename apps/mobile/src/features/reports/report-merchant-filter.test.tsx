import { onlineManager, QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native'
import type { ReactNode } from 'react'
import { I18nextProvider } from 'react-i18next'
import { Text } from 'react-native'

import { initMobileI18n } from '@/lib/i18n'

import { ReportFilterPanel } from './report-filter-panel'
import { useReportFilterOptions } from './use-report-filter-options'
import { useReportFilters } from './use-report-filters'

/**
 * The Reports merchant filter against a stand-in for `GET /v1/account/transaction-merchants`
 * that answers as the API does: merchants sorted by name, filtered by `search`, at most `limit`
 * of them (20 by default, 50 at most). A household with more merchants than one page must still
 * find and pick any of them (#1409).
 */
const merchants = Array.from({ length: 300 }, (_, index) => ({ transactionMerchantKey: index + 1, name: `Shop ${String(index + 1).padStart(3, '0')}` }))

const mockRead = jest.fn()
const mockUseCategories = jest.fn()
jest.mock('@/components/providers/product-runtime-provider', () => ({
  useProductRuntime: () => ({ runtime: { epochId: 1, apiClient: { read: mockRead } } }),
}))
jest.mock('@/features/accounts/use-accounts', () => ({ useAccounts: () => ({ data: { accounts: [] } }) }))
jest.mock('@/features/categories/use-categories', () => ({ useCategories: () => mockUseCategories() }))
jest.mock('@/features/household/use-household-members', () => ({ useHouseholdMembers: () => jest.requireActual('@/features/household/member-attribution').NO_HOUSEHOLD_MEMBERS }))

function merchantsApi(path: string) {
  const url = new URL(path, 'https://api.example.test')
  if (url.pathname !== '/v1/account/transaction-merchants') throw new Error(`Unexpected request: ${path}`)
  const search = (url.searchParams.get('search') ?? '').trim().toLowerCase()
  const limit = Math.min(Number(url.searchParams.get('limit') ?? 20), 50)
  return { transactionMerchants: merchants.filter((merchant) => merchant.name.toLowerCase().includes(search)).slice(0, limit) }
}

function Harness() {
  const filterState = useReportFilters()
  const filterOptions = useReportFilterOptions()
  return (
    <>
      <ReportFilterPanel filterState={filterState} filterOptions={filterOptions} />
      <Text testID="picked-merchants">{filterState.fields.merchantKeys.join(',')}</Text>
    </>
  )
}

async function renderHarness() {
  const i18n = await initMobileI18n('en')
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>
      <I18nextProvider i18n={i18n}>{children}</I18nextProvider>
    </QueryClientProvider>
  )
  await render(<Harness />, { wrapper })
  await fireEvent.press(screen.getByRole('button', { name: 'Filters' }))
  await fireEvent.press(await screen.findByRole('button', { name: /^Merchants,/ }))
}

describe('Reports merchant filter', () => {
  beforeEach(() => {
    mockRead.mockReset()
    mockRead.mockImplementation(async (endpoint: { path: string }) => merchantsApi(endpoint.path))
    mockUseCategories.mockReset().mockReturnValue({ data: undefined })
  })

  it('finds and picks a merchant beyond the first page of the list', async () => {
    await renderHarness()
    await fireEvent.changeText(screen.getByLabelText('Search Merchants'), 'shop 287')
    await fireEvent.press(await screen.findByRole('checkbox', { name: 'Shop 287' }))
    expect(screen.getByTestId('picked-merchants')).toHaveTextContent('287')
  })

  it('keeps a picked merchant in the list, ticked, once the search is cleared', async () => {
    await renderHarness()
    await fireEvent.changeText(screen.getByLabelText('Search Merchants'), '287')
    await fireEvent.press(await screen.findByRole('checkbox', { name: 'Shop 287' }))
    await fireEvent.changeText(screen.getByLabelText('Search Merchants'), '')
    expect(await screen.findByRole('checkbox', { name: 'Shop 287', checked: true })).toBeOnTheScreen()
    await fireEvent.press(screen.getByRole('checkbox', { name: 'Shop 287' }))
    expect(screen.getByTestId('picked-merchants')).toHaveTextContent('')
  })

  it('keeps selections from different searches available to remove', async () => {
    await renderHarness()
    await fireEvent.changeText(screen.getByLabelText('Search Merchants'), '287')
    await fireEvent.press(await screen.findByRole('checkbox', { name: 'Shop 287' }))
    await fireEvent.changeText(screen.getByLabelText('Search Merchants'), '279')
    await fireEvent.press(await screen.findByRole('checkbox', { name: 'Shop 279' }))
    await fireEvent.changeText(screen.getByLabelText('Search Merchants'), '')

    expect(await screen.findByRole('checkbox', { name: 'Shop 287', checked: true })).toBeOnTheScreen()
    expect(await screen.findByRole('checkbox', { name: 'Shop 279', checked: true })).toBeOnTheScreen()
    await fireEvent.press(screen.getByRole('checkbox', { name: 'Shop 287' }))
    expect(screen.getByTestId('picked-merchants')).toHaveTextContent(/^279$/)
  })

  it('shows a failed search with a retry instead of an empty result', async () => {
    await renderHarness()
    mockRead.mockRejectedValueOnce(new Error('offline'))
    await fireEvent.changeText(screen.getByLabelText('Search Merchants'), '287')

    expect(screen.queryByText('No results found')).toBeNull()
    expect(await screen.findByRole('alert')).toBeOnTheScreen()
    expect(screen.queryByText('No results found')).toBeNull()
    await fireEvent.press(screen.getByRole('button', { name: 'Retry' }))
    await fireEvent.press(await screen.findByRole('checkbox', { name: 'Shop 287' }))
    await waitFor(() => expect(screen.getByTestId('picked-merchants')).toHaveTextContent('287'))
  })

  it('keeps waiting for merchant results when the first read is paused offline', async () => {
    const wasOnline = onlineManager.isOnline()
    onlineManager.setOnline(false)
    try {
      await renderHarness()
      expect(mockRead).not.toHaveBeenCalled()
      expect(screen.queryByText('No results found')).toBeNull()
      expect(screen.getByLabelText('Loading')).toBeOnTheScreen()
    } finally {
      onlineManager.setOnline(wasOnline)
    }
  })

  it('offers to retry a failed category filter read while merchant results stay available', async () => {
    const refetch = jest.fn().mockResolvedValue(undefined)
    mockUseCategories.mockReturnValue({ isError: true, refetch })
    await renderHarness()
    await screen.findByRole('checkbox', { name: 'Shop 001' })
    await fireEvent.press(screen.getByRole('button', { name: /^Categories,/ }))
    expect(screen.queryByText('No results found')).toBeNull()
    await fireEvent.press(screen.getByRole('button', { name: 'Retry' }))
    expect(refetch).toHaveBeenCalledTimes(1)
  })

  it('keeps the query and selected labels when the filter sheet is reopened', async () => {
    const reopen = async () => {
      await fireEvent.press(screen.getByRole('button', { name: 'Close filters' }))
      await fireEvent.press(screen.getByRole('button', { name: /^Filters/ }))
      await fireEvent.press(screen.getByRole('button', { name: /^Merchants,/ }))
    }
    await renderHarness()
    await fireEvent.changeText(screen.getByLabelText('Search Merchants'), '287')
    await fireEvent.press(await screen.findByRole('checkbox', { name: 'Shop 287' }))
    await reopen()
    expect(screen.getByLabelText('Search Merchants')).toHaveDisplayValue('287')
    expect(screen.getByRole('checkbox', { name: 'Shop 287', checked: true })).toBeOnTheScreen()

    await fireEvent.changeText(screen.getByLabelText('Search Merchants'), '')
    await screen.findByRole('checkbox', { name: 'Shop 001' })
    await reopen()
    expect(screen.getByLabelText('Search Merchants')).toHaveDisplayValue('')
    await fireEvent.press(screen.getByRole('checkbox', { name: 'Shop 287', checked: true }))
    expect(screen.getByTestId('picked-merchants')).toHaveTextContent('')
  })
})
