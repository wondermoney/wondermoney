import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, waitFor } from '@testing-library/react-native'
import { I18nextProvider } from 'react-i18next'

import { initMobileI18n } from '@/lib/i18n'

import { PortfolioCreateRoute } from './portfolio-create-route'

const mockCreate = jest.fn()
const mockRead = jest.fn()
const mockReplace = jest.fn()
let mockCurrency: string | null = null
let mockAccounts: unknown[] = []
jest.mock('expo-router', () => ({ useRouter: () => ({ replace: mockReplace }), usePreventRemove: () => jest.fn() }))
jest.mock('@/components/providers/product-runtime-provider', () => ({ useProductRuntime: () => ({ runtime: { epochId: 1, apiClient: { read: mockRead } } }) }))
jest.mock('@/features/accounts/use-accounts', () => ({ useAccounts: () => ({ data: { accounts: mockAccounts, currencyCode: mockCurrency } }) }))
jest.mock('./use-portfolio-currencies', () => ({ usePortfolioCurrencies: () => ({ data: { currencies: [{ currencyKey: 1, code: 'EUR', description: 'Euro' }, { currencyKey: 2, code: 'USD', description: 'US dollar' }] } }) }))
jest.mock('./use-create-portfolio', () => ({ useCreatePortfolio: () => ({ mutateAsync: mockCreate, isPending: false, unknownOutcome: null }) }))

it.each([
  ['no visible accounts', []],
  ['only a partner account in another currency', [{ isOwnedByViewer: false, accountOwnerAppuserKey: { currencyKey: { code: 'EUR' } } }]],
])('uses the viewer currency arriving after mount with %s', async (_label, accounts) => {
  mockCurrency = null
  mockAccounts = accounts
  mockCreate.mockClear()
  mockCreate.mockResolvedValue({ portfolioId: 7 })
  mockRead.mockResolvedValue({ portfolio: { portfolioKey: 7, name: 'Investing', currencyKey: { code: 'USD' } } })
  const i18n = await initMobileI18n('en')
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const node = () => <QueryClientProvider client={client}><I18nextProvider i18n={i18n}><PortfolioCreateRoute /></I18nextProvider></QueryClientProvider>
  const view = await render(node())
  await fireEvent.changeText(view.getByLabelText('Portfolio name'), 'Investing')
  expect(view.getByRole('button', { name: 'Review portfolio' })).toBeDisabled()
  mockCurrency = 'USD'
  await view.rerender(node())
  await fireEvent.press(view.getByRole('button', { name: 'Review portfolio' }))
  await fireEvent.press(view.getByRole('button', { name: 'Create portfolio' }))
  await waitFor(() => expect(mockCreate).toHaveBeenCalledWith({ name: 'Investing', currencyId: 2 }))
  await waitFor(() => expect(mockReplace).toHaveBeenCalled())
})

it('preserves an explicit currency choice when the viewer preference arrives', async () => {
  mockCurrency = null
  mockAccounts = []
  mockCreate.mockClear()
  mockReplace.mockClear()
  mockCreate.mockResolvedValue({ portfolioId: 7 })
  mockRead.mockResolvedValue({ portfolio: { portfolioKey: 7, name: 'Investing', currencyKey: { code: 'EUR' } } })
  const i18n = await initMobileI18n('en')
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const node = () => <QueryClientProvider client={client}><I18nextProvider i18n={i18n}><PortfolioCreateRoute /></I18nextProvider></QueryClientProvider>
  const view = await render(node())
  await fireEvent.changeText(view.getByLabelText('Portfolio name'), 'Investing')
  await fireEvent.press(view.getByRole('button', { name: /Portfolio currency/ }))
  await fireEvent.press(view.getByRole('radio', { name: 'EUR · Euro' }))
  mockCurrency = 'USD'
  await view.rerender(node())
  await fireEvent.press(view.getByRole('button', { name: 'Review portfolio' }))
  await fireEvent.press(view.getByRole('button', { name: 'Create portfolio' }))
  await waitFor(() => expect(mockCreate).toHaveBeenCalledWith({ name: 'Investing', currencyId: 1 }))
  await waitFor(() => expect(mockReplace).toHaveBeenCalled())
})
