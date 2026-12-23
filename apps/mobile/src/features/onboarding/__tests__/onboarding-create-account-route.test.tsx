import { act, fireEvent, render } from '@testing-library/react-native'
import { I18nextProvider } from 'react-i18next'

import { initMobileI18n } from '@/lib/i18n'

import { OnboardingCreateAccountRoute } from '../onboarding-create-account-route'

async function renderRoute() {
  const i18n = await initMobileI18n('en')
  return render(
    <I18nextProvider i18n={i18n}>
      <OnboardingCreateAccountRoute />
    </I18nextProvider>,
  )
}

const mockReplace = jest.fn()
const mockUsePreventRemove = jest.fn((_preventRemove: boolean, _onPrevented?: (options: { data: { action: object }; repeat: () => void }) => void) => jest.fn())
const mockCreateMutate = jest.fn()
const mockReconcile = jest.fn()
const mockClear = jest.fn()
const mockCompletionMutate = jest.fn()
let mockCreatePending = false
let mockCompletionPending = false
let mockOptionsLoaded = true
let mockSearchParams: { version?: string; then?: string; from?: string } = { version: '3' }

jest.mock('expo-router', () => ({
  useLocalSearchParams: () => mockSearchParams,
  useRouter: () => ({ replace: mockReplace }),
  usePreventRemove: (preventRemove: boolean, onPrevented?: (options: { data: { action: object }; repeat: () => void }) => void) => mockUsePreventRemove(preventRemove, onPrevented),
}))
jest.mock('@/features/accounts/use-offline-account-options', () => ({ useOfflineAccountOptions: () => ({
  currencies: { data: mockOptionsLoaded ? { currencies: [{ currencyKey: 151, code: 'EUR', description: 'Euro' }] } : undefined },
  institutions: { data: { accountFinancialInstitutions: [] } },
  isAccessTransition: false,
  isLoading: false,
  error: null,
  refetch: jest.fn(),
}) }))
jest.mock('@/features/accounts/use-create-offline-account', () => ({
  useCreateOfflineAccount: () => ({ isPending: mockCreatePending, unknownGuard: null, mutateAsync: mockCreateMutate, reconcile: mockReconcile, clearUnknownGuard: mockClear }),
  classifyOfflineAccountCreateFailure: () => 'general',
}))
const mockSnapshot = jest.fn()
const mockFindCreated = jest.fn()
jest.mock('@/features/accounts/use-created-account', () => ({
  useCreatedAccount: () => ({ snapshot: mockSnapshot, find: mockFindCreated }),
}))
jest.mock('../use-complete-onboarding', () => ({
  useCompleteOnboarding: () => ({ isPending: mockCompletionPending, mutateAsync: mockCompletionMutate }),
}))
jest.mock('@/features/accounts/offline-account-create-screen', () => ({ OfflineAccountCreateScreen: (props: { onConfirm: (payload: unknown) => Promise<unknown>; onCheckAccounts: () => Promise<void>; onBack: () => void }) => {
  const Native = jest.requireActual<typeof import('react-native')>('react-native')
  return <><Native.Pressable accessibilityRole="button" accessibilityLabel="Confirm" onPress={() => void props.onConfirm({ name: 'Cash', currentBalance: 1, currencyId: 151 })}><Native.Text>Confirm</Native.Text></Native.Pressable><Native.Pressable accessibilityRole="button" accessibilityLabel="Check" onPress={() => void props.onCheckAccounts()}><Native.Text>Check</Native.Text></Native.Pressable><Native.Pressable accessibilityRole="button" accessibilityLabel="Leave" onPress={props.onBack}><Native.Text>Leave</Native.Text></Native.Pressable></>
} }))

describe('onboarding create-account route', () => {
  beforeEach(() => {
    mockReplace.mockReset(); mockUsePreventRemove.mockClear(); mockCreateMutate.mockReset(); mockReconcile.mockReset(); mockClear.mockReset(); mockCompletionMutate.mockReset()
    mockCreatePending = false; mockCompletionPending = false; mockOptionsLoaded = true; mockSearchParams = { version: '3' }
    mockSnapshot.mockReset(); mockFindCreated.mockReset(); mockFindCreated.mockResolvedValue(null)
  })

  it('opens the new account on its first transactions once the list shows which one it is', async () => {
    const before = [{ accountKey: 3 }]
    mockSnapshot.mockReturnValue(before)
    mockFindCreated.mockResolvedValue(42)
    mockCreateMutate.mockResolvedValue(undefined)
    mockCompletionMutate.mockResolvedValue(undefined)
    const view = await renderRoute()
    await fireEvent.press(view.getByRole('button', { name: 'Confirm' }))
    expect(mockFindCreated).toHaveBeenCalledWith(before)
    expect(mockCompletionMutate).toHaveBeenCalledWith({ version: 3 })
    expect(mockReplace).toHaveBeenCalledWith({ pathname: '/accounts/[accountId]', params: { accountId: '42' } })
  })

  it('opens the import on that account when the person came to import a statement', async () => {
    mockSearchParams = { version: '3', then: 'import' }
    mockFindCreated.mockResolvedValue(42)
    mockCreateMutate.mockResolvedValue(undefined)
    mockCompletionMutate.mockResolvedValue(undefined)
    const view = await renderRoute()
    await fireEvent.press(view.getByRole('button', { name: 'Confirm' }))
    expect(mockReplace).toHaveBeenCalledWith({ pathname: '/accounts/transactions/import', params: { accountId: '42' } })
  })

  it('creates the account, completes onboarding with the version from params, and returns to the authenticated shell', async () => {
    mockCreateMutate.mockResolvedValue(undefined)
    mockCompletionMutate.mockResolvedValue(undefined)
    const view = await renderRoute()
    await fireEvent.press(view.getByRole('button', { name: 'Confirm' }))
    expect(mockCreateMutate).toHaveBeenCalledTimes(1)
    expect(mockCompletionMutate).toHaveBeenCalledWith({ version: 3 })
    expect(mockReplace).toHaveBeenCalledWith('/')
  })

  it('Back returns to the view the screen was opened from, not to the first step', async () => {
    mockSearchParams = { version: '3', from: 'no-bank' }
    const fromChoice = await renderRoute()
    await fireEvent.press(fromChoice.getByRole('button', { name: 'Leave' }))
    expect(mockReplace).toHaveBeenLastCalledWith('/onboarding?resume=no-bank')
    fromChoice.unmount()

    mockSearchParams = { version: '3' }
    const unknown = await renderRoute()
    await fireEvent.press(unknown.getByRole('button', { name: 'Leave' }))
    expect(mockReplace).toHaveBeenLastCalledWith('/onboarding')
  })

  it('opens the import on the new account when the person came to import a statement', async () => {
    mockSearchParams = { version: '3', then: 'import' }
    mockCreateMutate.mockResolvedValue(undefined)
    mockCompletionMutate.mockResolvedValue(undefined)
    const view = await renderRoute()
    await fireEvent.press(view.getByRole('button', { name: 'Confirm' }))
    expect(mockCompletionMutate).toHaveBeenCalledWith({ version: 3 })
    expect(mockReplace).toHaveBeenCalledWith('/accounts/transactions/import')
  })

  it('still returns to the authenticated shell if completing onboarding fails after the account was created', async () => {
    mockCreateMutate.mockResolvedValue(undefined)
    mockCompletionMutate.mockRejectedValue(new Error('stale version'))
    const view = await renderRoute()
    await fireEvent.press(view.getByRole('button', { name: 'Confirm' }))
    expect(mockReplace).toHaveBeenCalledWith('/')
  })

  it('does not complete onboarding or navigate away when account creation itself fails', async () => {
    mockCreateMutate.mockRejectedValue(new Error('validation'))
    const view = await renderRoute()
    await fireEvent.press(view.getByRole('button', { name: 'Confirm' }))
    expect(mockCompletionMutate).not.toHaveBeenCalled()
    expect(mockReplace).not.toHaveBeenCalled()
  })

  it('checks authoritative account families and returns to the authenticated shell', async () => {
    mockReconcile.mockResolvedValue(undefined)
    const view = await renderRoute()
    await fireEvent.press(view.getByRole('button', { name: 'Check' }))
    expect(mockReconcile).toHaveBeenCalledTimes(1)
    expect(mockReplace).toHaveBeenCalledWith('/')
  })

  it('registers a pending navigation removal lock while either mutation is in flight', async () => {
    mockCreatePending = true
    await renderRoute()
    expect(mockUsePreventRemove.mock.lastCall?.[0]).toBe(true)
  })

  it('keeps the creation locked while the new account is being located', async () => {
    let finish = (_id: number) => {}
    mockCreateMutate.mockResolvedValue(undefined)
    mockFindCreated.mockReturnValue(new Promise<number>((resolve) => { finish = resolve }))
    mockCompletionMutate.mockResolvedValue(undefined)
    const view = await renderRoute()
    await fireEvent.press(view.getByRole('button', { name: 'Confirm' }))
    expect(mockFindCreated).toHaveBeenCalledTimes(1)
    expect(mockUsePreventRemove.mock.lastCall?.[0]).toBe(true)
    await fireEvent.press(view.getByRole('button', { name: 'Confirm' }))
    expect(mockCreateMutate).toHaveBeenCalledTimes(1)
    await act(async () => finish(42))
    expect(mockReplace).toHaveBeenCalledWith({ pathname: '/accounts/[accountId]', params: { accountId: '42' } })
  })

  it('returns to the no-bank choice even if the account setup options failed to load', async () => {
    mockOptionsLoaded = false
    mockSearchParams = { version: '3', from: 'no-bank' }
    const view = await renderRoute()
    await fireEvent.press(view.getByLabelText('Back to onboarding'))
    expect(mockReplace).toHaveBeenCalledWith('/onboarding?resume=no-bank')
  })

  it('falls back to an invalid-version state and returns to onboarding when the version param is missing', async () => {
    mockSearchParams = {}
    const view = await renderRoute()
    expect(view.queryByRole('button', { name: 'Confirm' })).toBeNull()
    fireEvent.press(view.getByLabelText('Back to onboarding'))
    expect(mockReplace).toHaveBeenCalledWith('/onboarding')
  })

  it('falls back to an invalid-version state when the version param is not a valid integer', async () => {
    mockSearchParams = { version: 'not-a-number' }
    const view = await renderRoute()
    expect(view.queryByRole('button', { name: 'Confirm' })).toBeNull()
    expect(view.getByLabelText('Back to onboarding')).toBeTruthy()
  })

  it.each(['', ' ', '0x3', '3e0', '9007199254740992'])('rejects a malformed version parameter %p', async (version) => {
    mockSearchParams = { version }
    const view = await renderRoute()
    expect(view.queryByRole('button', { name: 'Confirm' })).toBeNull()
    expect(view.getByLabelText('Back to onboarding')).toBeOnTheScreen()
  })
})
