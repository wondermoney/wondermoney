import { fireEvent, render } from '@testing-library/react-native'
import { I18nextProvider } from 'react-i18next'

import { initMobileI18n } from '@/lib/i18n'

import { ExpenseGroupCreateRoute } from './expense-groups-routes'

const mockBack = jest.fn()
const mockReplace = jest.fn()
const mockCanGoBack = jest.fn()

let mockAccess = 'allowed'
jest.mock('expo-router', () => ({
  Redirect: ({ href }: { href: string }) => { const Native = jest.requireActual<typeof import('react-native')>('react-native'); return <Native.Text>{`redirect ${href}`}</Native.Text> },
  useRouter: () => ({ back: mockBack, canGoBack: mockCanGoBack, replace: mockReplace }),
}))
jest.mock('@/features/accounts/use-accounts', () => ({ useAccounts: () => ({ data: undefined }) }))
jest.mock('@/features/categories/use-categories', () => ({ useCategories: () => ({ data: undefined }) }))
jest.mock('@/features/loans/use-loan-currencies', () => ({ useLoanCurrencies: () => ({ data: undefined }) }))
jest.mock('./use-group-access', () => ({ useGroupAccess: () => ({ access: mockAccess, candidates: [], canWrite: mockAccess === 'allowed' }) }))
jest.mock('./use-expense-groups', () => ({ useCreateExpenseGroup: () => ({ mutateAsync: jest.fn(), isPending: false }), useSavedInGroups: () => ({ group: jest.fn() }) }))

const open = async () => render(<I18nextProvider i18n={await initMobileI18n('en')}><ExpenseGroupCreateRoute /></I18nextProvider>)

async function close() {
  const view = await open()
  await fireEvent.press(view.getByRole('button', { name: 'Close' }))
}

describe('ExpenseGroupCreateRoute', () => {
  beforeEach(() => { jest.clearAllMocks(); mockAccess = 'allowed' })

  it('waits for the role, and sends someone who can not create a group back to the list', async () => {
    mockAccess = 'checking'
    const waiting = await open()
    expect(waiting.getByRole('progressbar', { name: 'Loading groups' })).toBeOnTheScreen()
    expect(waiting.queryByRole('button', { name: 'Close' })).toBeNull()
    await waiting.unmount()

    mockAccess = 'refused'
    const refused = await open()
    expect(refused.getByText('redirect /groups')).toBeOnTheScreen()
    expect(refused.queryByRole('button', { name: 'Close' })).toBeNull()
  })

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
