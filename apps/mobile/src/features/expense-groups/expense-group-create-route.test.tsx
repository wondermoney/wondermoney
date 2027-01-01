import { act, fireEvent, render, waitFor } from '@testing-library/react-native'
import { I18nextProvider } from 'react-i18next'
import { Alert } from 'react-native'

import { initMobileI18n } from '@/lib/i18n'

import { ExpenseGroupCreateRoute } from './expense-groups-routes'

const mockBack = jest.fn()
const mockReplace = jest.fn()
const mockCanGoBack = jest.fn()
const mockCreate = jest.fn()
let mockRemovalBlocked = false

let mockAccess = 'allowed'
jest.mock('expo-router', () => ({
  Redirect: ({ href }: { href: string }) => { const Native = jest.requireActual<typeof import('react-native')>('react-native'); return <Native.Text>{`redirect ${href}`}</Native.Text> },
  usePreventRemove: (prevent: boolean) => { mockRemovalBlocked = prevent; return () => { mockRemovalBlocked = false } },
  useRouter: () => ({ back: mockBack, canGoBack: mockCanGoBack, replace: mockReplace }),
}))
jest.mock('@/features/accounts/use-accounts', () => ({ useAccounts: () => ({ data: { accounts: [], currencyCode: 'EUR' } }) }))
jest.mock('@/features/categories/use-categories', () => ({ useCategories: () => ({ data: undefined }) }))
jest.mock('@/features/loans/use-loan-currencies', () => ({ useLoanCurrencies: () => ({ data: { currencies: [{ currencyKey: 1, code: 'EUR', description: 'Euro' }] } }) }))
jest.mock('./use-group-access', () => ({ useGroupAccess: () => ({ candidates: [] }) }))
jest.mock('@/features/household/use-write-access', () => ({ useHouseholdWriteAccess: () => ({ access: mockAccess, demo: false }) }))
jest.mock('./use-expense-groups', () => ({ useCreateExpenseGroup: () => ({ mutateAsync: mockCreate, isPending: false }), useSavedInGroups: () => ({ group: jest.fn() }) }))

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

  it('asks before it closes a group with a name, and not once the group is saved', async () => {
    mockCanGoBack.mockReturnValue(true)
    mockCreate.mockResolvedValue({ group: { expenseGroupKey: 4 } })
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined)
    const changed = await open()
    await fireEvent.changeText(changed.getByPlaceholderText('Lisbon trip'), 'Lisbon')
    expect(mockRemovalBlocked).toBe(true)
    await fireEvent.press(changed.getByRole('button', { name: 'Close' }))
    expect(alert).toHaveBeenCalledTimes(1)
    expect(mockBack).not.toHaveBeenCalled()
    await act(async () => alert.mock.lastCall?.[2]?.[1]?.onPress?.())
    expect(mockBack).toHaveBeenCalledTimes(1)
    await changed.unmount()
    alert.mockClear()

    const saved = await open()
    await fireEvent.changeText(saved.getByPlaceholderText('Lisbon trip'), 'Lisbon')
    mockReplace.mockImplementationOnce(() => expect(mockRemovalBlocked).toBe(false))
    await fireEvent.press(saved.getByRole('button', { name: 'Create' }))
    await waitFor(() => expect(mockReplace).toHaveBeenCalledWith({ pathname: '/groups/[groupId]', params: { groupId: '4' } }))
    expect(alert).not.toHaveBeenCalled()
    alert.mockRestore()
  })
})
