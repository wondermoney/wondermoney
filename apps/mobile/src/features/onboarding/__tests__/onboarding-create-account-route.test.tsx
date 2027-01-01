import { act, fireEvent, render } from '@testing-library/react-native'
import { I18nextProvider } from 'react-i18next'
import { Alert } from 'react-native'

import { initMobileI18n } from '@/lib/i18n'
import { touchHeight } from '@/test/touch-target'

import { OnboardingCreateAccountRoute } from '../onboarding-create-account-route'

async function renderRoute(language = 'en') {
  const i18n = await initMobileI18n(language)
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
const mockReadAccounts = jest.fn()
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
  useCreateOfflineAccount: () => ({ isPending: mockCreatePending, unknownGuard: null, mutateAsync: mockCreateMutate, reconcile: mockReconcile, readAccounts: mockReadAccounts }),
  classifyOfflineAccountCreateFailure: (error: Error) => error.message === 'uncertain' ? 'unknown' : 'general',
}))
const mockSnapshot = jest.fn()
const mockFindCreated = jest.fn()
jest.mock('@/features/accounts/use-created-account', () => ({
  useCreatedAccount: () => ({ snapshot: mockSnapshot, find: mockFindCreated }),
}))
jest.mock('../use-complete-onboarding', () => ({
  useCompleteOnboarding: () => ({ isPending: mockCompletionPending, mutateAsync: mockCompletionMutate }),
}))
async function review() {
  const view = await renderRoute()
  await fireEvent.press(view.getByRole('button', { name: 'Review account' }))
  return view
}

describe('onboarding create-account route', () => {
  beforeEach(() => {
    mockReplace.mockReset(); mockUsePreventRemove.mockClear(); mockCreateMutate.mockReset(); mockReconcile.mockReset(); mockReadAccounts.mockReset().mockResolvedValue(false); mockCompletionMutate.mockReset()
    mockCreatePending = false; mockCompletionPending = false; mockOptionsLoaded = true; mockSearchParams = { version: '3' }
    mockSnapshot.mockReset(); mockFindCreated.mockReset(); mockFindCreated.mockResolvedValue(null)
  })

  it.each(['en', 'pt-PT', 'es', 'fr', 'it', 'de'])('offers distinct, accessible actions after review in %s', async (language) => {
    const { t } = await initMobileI18n(language)
    const view = await renderRoute(language)
    await fireEvent.press(view.getByRole('button', { name: t('offlineAccount.review') }))
    for (const key of ['saveAndAdd', 'saveOnly']) {
      const button = view.getByRole('button', { name: t(`offlineAccount.${key}`) })
      expect(touchHeight(button)).toBeGreaterThanOrEqual(44)
    }
    await fireEvent.press(view.getByRole('button', { name: t('offlineAccount.edit') }))
    expect(view.getByRole('button', { name: t('offlineAccount.review') })).toBeEnabled()
    expect(mockCreateMutate).not.toHaveBeenCalled()
  })

  it('continues once into the saved account even if another account appears in the list', async () => {
    mockCreateMutate.mockResolvedValue({ accountKey: 42 })
    mockFindCreated.mockResolvedValue(17)
    const view = await review()
    await fireEvent.press(view.getByRole('button', { name: 'Save and add a transaction' }))
    await fireEvent.press(view.getByRole('button', { name: 'Save account only' }))
    expect(mockCreateMutate).toHaveBeenCalledTimes(1)
    expect(mockCompletionMutate).toHaveBeenCalledTimes(1)
    expect(mockReplace).toHaveBeenCalledTimes(1)
    expect(mockReplace).toHaveBeenCalledWith('/accounts/transactions/create?accountId=42&from=onboarding')
  })

  it('finishes safely on a legacy server without a confirmed key, even with one apparent match', async () => {
    mockFindCreated.mockResolvedValue(17)
    const view = await review()
    await fireEvent.press(view.getByRole('button', { name: 'Save and add a transaction' }))
    expect(mockCompletionMutate).toHaveBeenCalledWith({ version: 3 })
    expect(mockReplace).toHaveBeenCalledWith('/')
  })

  it('opens the new account on its first transactions once the list shows which one it is', async () => {
    const before = [{ accountKey: 3 }]
    mockSnapshot.mockReturnValue(before)
    mockFindCreated.mockResolvedValue(42)
    mockCreateMutate.mockResolvedValue(undefined)
    mockCompletionMutate.mockResolvedValue(undefined)
    const view = await review()
    await fireEvent.press(view.getByRole('button', { name: 'Save account only' }))
    expect(mockFindCreated).toHaveBeenCalledWith(before)
    expect(mockCompletionMutate).toHaveBeenCalledWith({ version: 3 })
    expect(mockReplace).toHaveBeenCalledWith({ pathname: '/accounts/[accountId]', params: { accountId: '42' } })
  })

  it('opens the import on that account when the person came to import a statement', async () => {
    mockSearchParams = { version: '3', then: 'import' }
    mockFindCreated.mockResolvedValue(42)
    mockCreateMutate.mockResolvedValue(undefined)
    mockCompletionMutate.mockResolvedValue(undefined)
    const view = await review()
    await fireEvent.press(view.getByRole('button', { name: 'Create manual account' }))
    expect(view.queryByText('Save and add a transaction')).toBeNull()
    expect(mockReplace).toHaveBeenCalledWith({ pathname: '/accounts/transactions/import', params: { accountId: '42' } })
  })

  it('creates the account, completes onboarding with the version from params, and returns to the authenticated shell', async () => {
    mockCreateMutate.mockResolvedValue(undefined)
    mockCompletionMutate.mockResolvedValue(undefined)
    const view = await review()
    await fireEvent.press(view.getByRole('button', { name: 'Save account only' }))
    expect(mockCreateMutate).toHaveBeenCalledTimes(1)
    expect(mockCompletionMutate).toHaveBeenCalledWith({ version: 3 })
    expect(mockReplace).toHaveBeenCalledWith('/')
  })

  it('Back returns to the view the screen was opened from, not to the first step', async () => {
    mockSearchParams = { version: '3', from: 'no-bank' }
    const fromChoice = await renderRoute()
    await fireEvent.press(fromChoice.getByRole('button', { name: 'Close' }))
    expect(mockReplace).toHaveBeenLastCalledWith('/onboarding?resume=no-bank')
    fromChoice.unmount()

    mockSearchParams = { version: '3' }
    const unknown = await renderRoute()
    await fireEvent.press(unknown.getByRole('button', { name: 'Close' }))
    expect(mockReplace).toHaveBeenLastCalledWith('/onboarding')
  })

  it('opens the import on the new account when the person came to import a statement', async () => {
    mockSearchParams = { version: '3', then: 'import' }
    mockCreateMutate.mockResolvedValue(undefined)
    mockCompletionMutate.mockResolvedValue(undefined)
    const view = await review()
    await fireEvent.press(view.getByRole('button', { name: 'Create manual account' }))
    expect(view.queryByText('Save and add a transaction')).toBeNull()
    expect(mockCompletionMutate).toHaveBeenCalledWith({ version: 3 })
    expect(mockReplace).toHaveBeenCalledWith('/accounts/transactions/import')
  })

  it('still returns to the authenticated shell if completing onboarding fails after the account was created', async () => {
    mockCreateMutate.mockResolvedValue(undefined)
    mockCompletionMutate.mockRejectedValue(new Error('stale version'))
    const view = await review()
    await fireEvent.press(view.getByRole('button', { name: 'Save account only' }))
    expect(mockReplace).toHaveBeenCalledWith('/')
  })

  it('does not complete onboarding or navigate away when account creation itself fails', async () => {
    mockCreateMutate.mockRejectedValue(new Error('validation'))
    const view = await review()
    await fireEvent.press(view.getByRole('button', { name: 'Save account only' }))
    expect(mockCompletionMutate).not.toHaveBeenCalled()
    expect(mockReplace).not.toHaveBeenCalled()
  })

  it('checks authoritative account families and returns to the authenticated shell', async () => {
    mockReconcile.mockResolvedValue(undefined)
    mockCreateMutate.mockRejectedValue(new Error('uncertain'))
    const view = await review()
    await fireEvent.press(view.getByRole('button', { name: 'Save and add a transaction' }))
    expect(view.queryByText('Save and add a transaction')).toBeNull()
    await fireEvent.press(view.getByRole('button', { name: 'Check accounts' }))
    expect(mockCompletionMutate).not.toHaveBeenCalled()
    expect(mockCreateMutate).toHaveBeenCalledTimes(1)
    expect(mockReconcile).toHaveBeenCalledTimes(1)
    expect(mockReplace).toHaveBeenCalledWith('/')
  })

  it('leaves the filled-in form at once, and asks once something was typed in it', async () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined)
    const untouched = await renderRoute()
    await fireEvent.press(untouched.getByRole('button', { name: 'Close' }))
    expect(mockReplace).toHaveBeenCalledWith('/onboarding')
    expect(alert).not.toHaveBeenCalled()
    await untouched.unmount()
    mockReplace.mockReset()

    const view = await renderRoute()
    await fireEvent.changeText(view.getByLabelText('Opening/current balance'), '250')
    await fireEvent.press(view.getByRole('button', { name: 'Close' }))
    expect(alert).toHaveBeenCalledTimes(1)
    expect(mockReplace).not.toHaveBeenCalled()
    await act(async () => alert.mock.lastCall?.[2]?.[1]?.onPress?.())
    expect(mockReplace).toHaveBeenCalledWith('/onboarding')
    alert.mockRestore()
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
    const view = await review()
    await fireEvent.press(view.getByRole('button', { name: 'Save account only' }))
    expect(mockFindCreated).toHaveBeenCalledTimes(1)
    expect(mockUsePreventRemove.mock.lastCall?.[0]).toBe(true)
    await fireEvent.press(view.getByRole('button', { name: 'Save and add a transaction' }))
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
    expect(view.queryByRole('button', { name: 'Review account' })).toBeNull()
    fireEvent.press(view.getByLabelText('Back to onboarding'))
    expect(mockReplace).toHaveBeenCalledWith('/onboarding')
  })

  it('falls back to an invalid-version state when the version param is not a valid integer', async () => {
    mockSearchParams = { version: 'not-a-number' }
    const view = await renderRoute()
    expect(view.queryByRole('button', { name: 'Review account' })).toBeNull()
    expect(view.getByLabelText('Back to onboarding')).toBeTruthy()
  })

  it.each(['', ' ', '0x3', '3e0', '9007199254740992'])('rejects a malformed version parameter %p', async (version) => {
    mockSearchParams = { version }
    const view = await renderRoute()
    expect(view.queryByRole('button', { name: 'Review account' })).toBeNull()
    expect(view.getByLabelText('Back to onboarding')).toBeOnTheScreen()
  })
})
