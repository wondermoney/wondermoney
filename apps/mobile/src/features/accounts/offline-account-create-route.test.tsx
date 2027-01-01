import { act, fireEvent, render } from '@testing-library/react-native'
import { Alert } from 'react-native'

import { OfflineAccountCreateRoute } from './offline-account-create-route'

let mockInstitutionsFailed = false
const mockRetryInstitutions = jest.fn()
const mockReplace = jest.fn()
const mockUsePreventRemove = jest.fn((_preventRemove: boolean, _onPrevented?: (options: { data: { action: object }; repeat: () => void }) => void) => jest.fn())
const mockMutate = jest.fn()
const mockReconcile = jest.fn()
const mockReadAccounts = jest.fn()
let mockPending = false
let mockSearchParams: { then?: string } = {}

jest.mock('expo-router', () => ({
  useLocalSearchParams: () => mockSearchParams,
  useRouter: () => ({ replace: mockReplace }),
  usePreventRemove: (preventRemove: boolean, onPrevented?: (options: { data: { action: object }; repeat: () => void }) => void) => mockUsePreventRemove(preventRemove, onPrevented),
}))
jest.mock('./use-offline-account-options', () => ({ useOfflineAccountOptions: () => ({
  currencies: { data: { currencies: [{ currencyKey: 151, code: 'EUR', description: 'Euro' }] } },
  institutionStatus: mockInstitutionsFailed ? 'error' : undefined,
  institutions: { data: mockInstitutionsFailed ? undefined : { accountFinancialInstitutions: [] }, isError: mockInstitutionsFailed, refetch: mockRetryInstitutions },
  isAccessTransition: false,
  isLoading: false,
  error: null,
  refetch: jest.fn(),
}) }))
jest.mock('./use-create-offline-account', () => ({
  useCreateOfflineAccount: () => ({ isPending: mockPending, unknownGuard: null, mutateAsync: mockMutate, reconcile: mockReconcile, readAccounts: mockReadAccounts }),
  classifyOfflineAccountCreateFailure: () => 'general',
}))
const mockScreen = jest.fn()
const mockSnapshot = jest.fn()
const mockFindCreated = jest.fn()
jest.mock('./use-created-account', () => ({ useCreatedAccount: () => ({ snapshot: mockSnapshot, find: mockFindCreated }) }))
jest.mock('./offline-account-create-screen', () => ({ OfflineAccountCreateScreen: (props: { quickAdd?: boolean; onConfirm: (payload: unknown) => Promise<unknown>; onCheckAccounts: () => Promise<void>; onBack: () => void; onDirtyChange?: (dirty: boolean) => void }) => {
  mockScreen(props)
  const Native = jest.requireActual<typeof import('react-native')>('react-native')
  return <><Native.Pressable accessibilityRole="button" accessibilityLabel="Confirm" onPress={() => void props.onConfirm({ name: 'Cash', currentBalance: 1, currencyId: 151 })}><Native.Text>Confirm</Native.Text></Native.Pressable><Native.Pressable accessibilityRole="button" accessibilityLabel="Check" onPress={() => void props.onCheckAccounts()}><Native.Text>Check</Native.Text></Native.Pressable><Native.Pressable accessibilityRole="button" accessibilityLabel="Change a value" onPress={() => props.onDirtyChange?.(true)} /><Native.Pressable accessibilityRole="button" accessibilityLabel="Close form" onPress={props.onBack} /></>
} }))

describe('manual account creation route', () => {
  beforeEach(() => {
    mockInstitutionsFailed = false
    mockRetryInstitutions.mockReset()
    mockReplace.mockReset(); mockUsePreventRemove.mockClear(); mockMutate.mockReset(); mockReconcile.mockReset(); mockReadAccounts.mockReset().mockResolvedValue(false); mockPending = false; mockSearchParams = {}
    mockScreen.mockClear(); mockSnapshot.mockReset(); mockFindCreated.mockReset(); mockFindCreated.mockResolvedValue(null)
  })

  it('allows a manual account without a bank when only the optional institution lookup fails', async () => {
    mockInstitutionsFailed = true
    mockMutate.mockResolvedValue(undefined)
    const view = await render(<OfflineAccountCreateRoute />)
    expect(mockScreen.mock.lastCall?.[0]).toMatchObject({ institutions: [], institutionStatus: 'error' })
    await fireEvent.press(view.getByRole('button', { name: 'Confirm' }))
    expect(mockMutate).toHaveBeenCalledWith({ name: 'Cash', currentBalance: 1, currencyId: 151 })
  })

  it('goes on to the statement import when the account was added to import one', async () => {
    mockSearchParams = { then: 'import' }
    mockMutate.mockResolvedValue(undefined)
    const view = await render(<OfflineAccountCreateRoute />)
    await fireEvent.press(view.getByRole('button', { name: 'Confirm' }))
    expect(mockReplace).toHaveBeenCalledWith('/accounts/transactions/import')
  })

  it('awaits successful creation and returns to Accounts when the list cannot tell which account is new', async () => {
    mockMutate.mockResolvedValue(undefined)
    const view = await render(<OfflineAccountCreateRoute />)
    await fireEvent.press(view.getByRole('button', { name: 'Confirm' }))
    expect(mockMutate).toHaveBeenCalledTimes(1)
    expect(mockReplace).toHaveBeenCalledWith('/accounts')
    expect(mockReplace).not.toHaveBeenCalledWith(expect.objectContaining({ pathname: expect.stringContaining('[accountId]') }))
  })

  it('opens the new account on its first transactions once the list shows which one it is', async () => {
    const before = [{ accountKey: 3 }]
    mockSnapshot.mockReturnValue(before)
    mockFindCreated.mockResolvedValue(42)
    mockMutate.mockResolvedValue(undefined)
    const view = await render(<OfflineAccountCreateRoute />)
    await fireEvent.press(view.getByRole('button', { name: 'Confirm' }))
    expect(mockFindCreated).toHaveBeenCalledWith(before)
    expect(mockReplace).toHaveBeenCalledWith({ pathname: '/accounts/[accountId]', params: { accountId: '42' } })
  })

  it('never looks for the account after an unknown outcome: checking returns to Accounts', async () => {
    mockReconcile.mockResolvedValue(undefined)
    const view = await render(<OfflineAccountCreateRoute />)
    await fireEvent.press(view.getByRole('button', { name: 'Check' }))
    expect(mockFindCreated).not.toHaveBeenCalled()
    expect(mockReplace).toHaveBeenCalledWith('/accounts')
  })

  it('checks authoritative account families and then returns to Accounts', async () => {
    mockReconcile.mockResolvedValue(undefined)
    const view = await render(<OfflineAccountCreateRoute />)
    await fireEvent.press(view.getByRole('button', { name: 'Check' }))
    expect(mockReconcile).toHaveBeenCalledTimes(1)
    expect(mockReplace).toHaveBeenCalledWith('/accounts')
  })

  it('asks before it closes a changed form, not an untouched or a saved one', async () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined)
    const view = await render(<OfflineAccountCreateRoute />)
    await fireEvent.press(view.getByRole('button', { name: 'Change a value' }))
    await fireEvent.press(view.getByRole('button', { name: 'Close form' }))
    expect(alert).toHaveBeenCalledTimes(1)
    expect(mockReplace).not.toHaveBeenCalled()
    await act(async () => alert.mock.lastCall?.[2]?.[0]?.onPress?.())

    // Saved, and the list is still being read for the new account.
    mockMutate.mockResolvedValue(undefined)
    mockFindCreated.mockReturnValue(new Promise(() => undefined))
    await fireEvent.press(view.getByRole('button', { name: 'Confirm' }))
    expect(mockUsePreventRemove.mock.lastCall?.[0]).toBe(false)
    await fireEvent.press(view.getByRole('button', { name: 'Close form' }))
    expect(mockReplace).toHaveBeenCalledWith('/accounts')
    expect(alert).toHaveBeenCalledTimes(1)
    alert.mockRestore()
  })

  it('registers a pending navigation removal lock', async () => {
    mockPending = true
    await render(<OfflineAccountCreateRoute />)
    expect(mockUsePreventRemove.mock.lastCall?.[0]).toBe(true)
  })
})

  it('uses quick defaults only when the known account list is empty', async () => {
    mockSnapshot.mockReturnValue([])
    const empty = await render(<OfflineAccountCreateRoute />)
    expect(mockScreen.mock.lastCall?.[0].quickAdd).toBe(true)
    empty.unmount()
    mockSnapshot.mockReturnValue([{ accountKey: 3 }])
    const existing = await render(<OfflineAccountCreateRoute />)
    expect(mockScreen.mock.lastCall?.[0].quickAdd).toBe(false)
    existing.unmount()
    mockSnapshot.mockReturnValue(undefined)
    await render(<OfflineAccountCreateRoute />)
    expect(mockScreen.mock.lastCall?.[0].quickAdd).toBe(false)
  })
