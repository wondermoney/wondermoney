import { fireEvent, render } from '@testing-library/react-native'
import { I18nextProvider } from 'react-i18next'

import { initMobileI18n } from '@/lib/i18n'

import { ExpenseGroupCreateRoute } from './expense-groups-routes'

const mockBack = jest.fn()
const mockReplace = jest.fn()
const mockCanGoBack = jest.fn()

jest.mock('expo-router', () => ({
  useRouter: () => ({ back: mockBack, canGoBack: mockCanGoBack, replace: mockReplace }),
}))
jest.mock('@/features/accounts/use-accounts', () => ({ useAccounts: () => ({ data: undefined }) }))
jest.mock('@/features/categories/use-categories', () => ({ useCategories: () => ({ data: undefined }) }))
jest.mock('@/features/loans/use-loan-currencies', () => ({ useLoanCurrencies: () => ({ data: undefined }) }))
jest.mock('./use-group-access', () => ({ useGroupAccess: () => ({ candidates: [], canWrite: true }) }))
jest.mock('./use-expense-groups', () => ({ useCreateExpenseGroup: () => ({ mutateAsync: jest.fn(), isPending: false }) }))

async function close() {
  const view = await render(<I18nextProvider i18n={await initMobileI18n('en')}><ExpenseGroupCreateRoute /></I18nextProvider>)
  await fireEvent.press(view.getByRole('button', { name: 'Close' }))
}

describe('ExpenseGroupCreateRoute', () => {
  beforeEach(() => jest.clearAllMocks())

  it('goes back to where it was opened from', async () => {
    mockCanGoBack.mockReturnValue(true)
    await close()
    expect(mockBack).toHaveBeenCalledTimes(1)
    expect(mockReplace).not.toHaveBeenCalled()
  })

  it('closes to the groups when a link started the app on it', async () => {
    mockCanGoBack.mockReturnValue(false)
    await close()
    expect(mockReplace).toHaveBeenCalledWith('/groups')
    expect(mockBack).not.toHaveBeenCalled()
  })
})
