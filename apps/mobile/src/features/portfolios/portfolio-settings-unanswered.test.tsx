import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, waitFor } from '@testing-library/react-native'
import { I18nextProvider } from 'react-i18next'

import { ApiError } from '@/lib/api/errors'
import { initMobileI18n } from '@/lib/i18n'

import { PortfolioSettingsRoute } from './portfolio-settings-route'
import type { PortfolioResponseDto } from './portfolios-contract'

const saved: PortfolioResponseDto['portfolio'] = { portfolioKey: 7, name: 'Investments', description: null, currencyKey: { code: 'EUR' } }
const mockWrite = jest.fn()
const mockReplace = jest.fn()
const mockPreventRemove = jest.fn()
const mockRefetch = jest.fn()
const mockDetail = { data: { portfolio: saved }, error: null, isAccessTransition: false, isInvalidId: false, isInvalidResponse: false, isNotFound: false, refetch: mockRefetch }

jest.mock('expo-router', () => ({ useLocalSearchParams: () => ({ portfolioId: '7' }), usePreventRemove: (prevent: boolean) => { mockPreventRemove(prevent); return jest.fn() }, useRouter: () => ({ replace: mockReplace }) }))
jest.mock('@/components/providers/product-runtime-provider', () => ({ useProductRuntime: () => ({ runtime: { epochId: 8, apiClient: { write: mockWrite } }, blockAccess: jest.fn(), signOut: jest.fn() }) }))
jest.mock('@/features/household/use-write-access', () => ({ useHouseholdWriteAccess: () => ({ access: 'allowed', demo: false, refetch: jest.fn() }) }))
jest.mock('@/features/accounts/use-accounts', () => ({ useAccounts: () => ({ data: { accounts: [] } }) }))
jest.mock('./use-portfolio-metadata', () => ({ usePortfolioMetadata: () => mockDetail }))

/** The server's answer to the check after the lost save. */
const serverHas = (portfolio: Partial<PortfolioResponseDto['portfolio']>) => mockRefetch.mockImplementation(async () => {
  mockDetail.data = { portfolio: { ...saved, ...portfolio } }
  return { data: mockDetail.data, error: null }
})

const loseRename = async () => {
  const i18n = await initMobileI18n('en')
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false, gcTime: 0 } } })
  const view = await render(<I18nextProvider i18n={i18n}><QueryClientProvider client={client}><PortfolioSettingsRoute /></QueryClientProvider></I18nextProvider>)
  mockWrite.mockRejectedValueOnce(new ApiError('network'))
  await fireEvent.changeText(view.getByLabelText('Portfolio name'), 'Long-term')
  await fireEvent.press(view.getByRole('button', { name: 'Review changes' }))
  await fireEvent.press(view.getByRole('button', { name: 'Confirm changes' }))
  return { client, view }
}

describe('portfolio settings after a save without an answer', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    mockDetail.data = { portfolio: saved }
  })

  it('keeps what was typed when nothing was saved, shows what changed meanwhile, and saves it again', async () => {
    serverHas({ description: 'Written on the web' })
    const { client, view } = await loseRename()
    await waitFor(() => expect(view.getByText('None of your changes were saved. Continue to save them again')).toBeOnTheScreen())
    await fireEvent.press(view.getByRole('button', { name: 'Continue' }))

    expect(view.getByLabelText('Portfolio name')).toHaveDisplayValue('Long-term')
    expect(view.getByLabelText('Description')).toHaveDisplayValue('Written on the web')
    // Leaving now would lose it, so the page asks first.
    expect(mockPreventRemove).toHaveBeenLastCalledWith(true)

    mockWrite.mockResolvedValueOnce({ portfolio: { ...saved, name: 'Long-term' } })
    await fireEvent.press(view.getByRole('button', { name: 'Review changes' }))
    await fireEvent.press(view.getByRole('button', { name: 'Confirm changes' }))
    await waitFor(() => expect(mockReplace).toHaveBeenCalledTimes(1))
    expect(mockWrite.mock.calls.map(([, options]) => options.body)).toEqual([{ name: 'Long-term' }, { name: 'Long-term' }])
    client.clear()
  })

  it('shows the saved values when the lost save arrived after all', async () => {
    serverHas({ name: 'Long-term', description: 'Written on the web' })
    const { client, view } = await loseRename()
    await waitFor(() => expect(view.getByText('All your changes were saved')).toBeOnTheScreen())
    expect(view.getByLabelText('Portfolio name')).toHaveDisplayValue('Long-term')
    expect(view.getByLabelText('Description')).toHaveDisplayValue('Written on the web')
    expect(view.getByRole('button', { name: 'Review changes' })).toBeDisabled()
    expect(mockPreventRemove).toHaveBeenLastCalledWith(false)
    client.clear()
  })

  it('shows the saved values when a second try was saved though its answer was lost too', async () => {
    serverHas({})
    const { client, view } = await loseRename()
    await waitFor(() => expect(view.getByText(/^None of your changes/)).toBeOnTheScreen())
    await fireEvent.press(view.getByRole('button', { name: 'Continue' }))
    serverHas({ name: 'Long-term' })
    mockWrite.mockRejectedValueOnce(new ApiError('network'))
    await fireEvent.press(view.getByRole('button', { name: 'Review changes' }))
    await fireEvent.press(view.getByRole('button', { name: 'Confirm changes' }))
    await waitFor(() => expect(view.getByText('All your changes were saved')).toBeOnTheScreen())
    expect(view.getByRole('button', { name: 'Review changes' })).toBeDisabled()
    client.clear()
  })
})
