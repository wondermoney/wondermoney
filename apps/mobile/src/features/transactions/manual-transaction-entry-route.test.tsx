import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render, waitFor } from '@testing-library/react-native'
import { I18nextProvider } from 'react-i18next'
import { Alert, BackHandler } from 'react-native'

import { initMobileI18n } from '@/lib/i18n'

import { ManualTransactionRoute } from './manual-transaction-route'

const mockCapture = jest.fn()
const mockRefetchAccounts = jest.fn()
const account = {
  accountKey: 7, accountName: 'Cash', currencyKey: { code: 'EUR' }, accountOwnerAppuserKey: { currencyKey: { code: 'EUR' } },
  source: 'manual', isOwnedByViewer: true, myAccess: 'owner', closed: false,
}
let mockAccounts: (typeof account)[]
let mockFromSetup = false
const mockNavigate = jest.fn()
const mockSave = jest.fn()
const mockRefetchTypes = jest.fn()
let mockTypesFailed = false
let mockSaving = false
let mockRemovalBlocked = false

jest.mock('expo-router', () => ({
  useIsFocused: () => true,
  useLocalSearchParams: () => ({ accountId: '7', from: mockFromSetup ? 'onboarding' : undefined }),
  usePreventRemove: (active: boolean) => {
    mockRemovalBlocked = active
    return () => { mockRemovalBlocked = false }
  },
  useRouter: () => ({
    replace: (target: unknown) => { if (!mockRemovalBlocked) mockNavigate(target) },
  }),
}))
jest.mock('@/components/providers/product-runtime-provider', () => ({
  useProductRuntime: () => ({ runtime: null, blockAccess: jest.fn() }),
}))
jest.mock('@/lib/telemetry/analytics', () => ({ captureAnalyticsEvent: (...args: unknown[]) => mockCapture(...args) }))
jest.mock('@/features/accounts/use-accounts', () => ({ useAccounts: () => ({ data: { accounts: mockAccounts }, refetch: mockRefetchAccounts }) }))
jest.mock('@/features/categories/use-categories', () => ({ useCategories: () => ({}) }))
jest.mock('@/features/tags/use-tags', () => ({
  useTags: () => ({}), toTagsState: () => ({ status: 'loading' }), useCreateTagForPicker: () => jest.fn(),
}))
jest.mock('./use-manual-transaction-metadata', () => ({
  useManualTransactionMetadata: () => ({
    types: { data: mockTypesFailed ? undefined : { transactionTypes: [{ transactionTypeKey: 3, name: 'payment' }] }, isError: mockTypesFailed, refetch: mockRefetchTypes },
    currencies: { data: { currencies: [{ currencyKey: 151, code: 'EUR', description: 'Euro' }] } },
    merchants: { data: { transactionMerchants: [] } },
  }),
}))
jest.mock('./use-create-manual-transaction', () => ({
  useCreateManualTransaction: () => ({ mutateAsync: mockSave, isPending: mockSaving }),
}))
jest.mock('@/components/ui/date-field', () => jest.requireActual('./test-date-field'))
async function renderRoute() {
  const i18n = await initMobileI18n('en')
  const queryClient = new QueryClient()
  const screen = () => (
    <QueryClientProvider client={queryClient}>
      <I18nextProvider i18n={i18n}><ManualTransactionRoute /></I18nextProvider>
    </QueryClientProvider>
  )
  const view = await render(screen())
  return { view, refreshView: () => view.rerender(screen()) }
}

beforeEach(() => {
  mockFromSetup = false
  mockAccounts = [account]
  mockCapture.mockClear()
  mockRefetchAccounts.mockClear()
  mockNavigate.mockClear()
  mockSave.mockReset()
  mockRefetchTypes.mockReset().mockResolvedValue(undefined)
  mockTypesFailed = false
  mockSaving = false
  mockRemovalBlocked = false
})

it('retries the failed transaction type query from the editor', async () => {
  mockTypesFailed = true
  const { view } = await renderRoute()
  await fireEvent.press(view.getByRole('button', { name: 'Retry' }))
  expect(mockRefetchTypes).toHaveBeenCalledTimes(1)
})

it.each([true, false])('opens the saved ledger once after confirmation (setup %s)', async (setup) => {
  mockFromSetup = setup
  let finish = () => {}
  mockSave.mockReturnValue(new Promise<void>((resolve) => { finish = resolve }))
  const { view, refreshView } = await renderRoute()
  await fireEvent.changeText(view.getByLabelText('Settlement amount'), '12.50')
  await fireEvent.changeText(view.getByLabelText('Merchant name or search'), 'Cafe')
  await fireEvent.press(view.getByRole('button', { name: 'Review transaction' }))
  expect(mockSave).not.toHaveBeenCalled()
  await fireEvent.press(view.getByRole('button', { name: 'Confirm and record' }))
  expect(mockSave).toHaveBeenCalledWith(expect.objectContaining({ accountId: 7 }))
  expect(mockNavigate).not.toHaveBeenCalled()

  mockSaving = true
  await refreshView()
  expect(mockRemovalBlocked).toBe(true)
  await act(async () => finish())
  await waitFor(() => {
    expect(mockNavigate).toHaveBeenCalledTimes(1)
    expect(mockNavigate).toHaveBeenCalledWith({ pathname: '/accounts/[accountId]/transactions', params: { accountId: '7' } })
  })
})

it('waits for the saved manual account, retries only reads and keeps the account on cancellation', async () => {
  mockFromSetup = true
  mockAccounts = [{ ...account, accountKey: 4, accountName: 'Other' }]
  const { view, refreshView } = await renderRoute()
  expect(mockCapture).not.toHaveBeenCalled()
  await fireEvent.press(view.getByRole('button', { name: 'Retry' }))
  expect(mockRefetchAccounts).toHaveBeenCalledTimes(1)
  mockAccounts = [...mockAccounts, account]
  await refreshView()
  expect(view.getByRole('button', { name: 'Account, Cash' })).toBeOnTheScreen()
  await refreshView()
  expect(mockCapture.mock.calls).toEqual([['onboarding_step_viewed', { step: 'first_transaction' }]])
  await fireEvent.press(view.getByRole('button', { name: 'Close' }))
  expect(mockNavigate).toHaveBeenCalledWith('/accounts/7')
  expect(mockSave).not.toHaveBeenCalled()
})

it.each([{ closed: true }, { myAccess: 'read' }, { isOwnedByViewer: false }])('keeps an unavailable account out of the setup form (%j)', async (change) => {
  mockFromSetup = true
  mockAccounts = [{ ...account, ...change }]
  const { view } = await renderRoute()
  expect(view.getByRole('alert')).toBeOnTheScreen()
  expect(view.queryByRole('button', { name: 'Review transaction' })).toBeNull()
  expect(mockCapture).not.toHaveBeenCalled()
})

it('returns to the saved account on Android Back without submitting', async () => {
  mockFromSetup = true
  const back = jest.spyOn(BackHandler, 'addEventListener')
  try {
    await renderRoute()
    const handleBack = back.mock.calls.find(([event]) => event === 'hardwareBackPress')?.[1]
    expect(handleBack?.({ type: 'hardwareBackPress', timeStamp: 1 })).toBe(true)
    expect(mockNavigate).toHaveBeenCalledWith('/accounts/7')
    expect(mockSave).not.toHaveBeenCalled()
  } finally {
    back.mockRestore()
  }
})

it.each([true, false])('asks before it throws away a typed payment, on Close and on Android Back (setup %s)', async (setup) => {
  mockFromSetup = setup
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined)
  const back = jest.spyOn(BackHandler, 'addEventListener')
  try {
    const { view } = await renderRoute()
    await fireEvent.changeText(view.getByLabelText('Settlement amount'), '60')
    await fireEvent.press(view.getByRole('button', { name: 'Close' }))
    expect(alert).toHaveBeenCalledTimes(1)
    await act(async () => alert.mock.lastCall?.[2]?.[0]?.onPress?.())
    expect(view.getByLabelText('Settlement amount').props.value).toBe('60')
    // The router holds every other way out; the form opened from setup handles Android Back itself.
    expect(mockRemovalBlocked).toBe(true)
    if (setup) {
      const handleBack = back.mock.calls.filter(([event]) => event === 'hardwareBackPress').at(-1)?.[1]
      await act(async () => { expect(handleBack?.({ type: 'hardwareBackPress', timeStamp: 1 })).toBe(true) })
    } else await fireEvent.press(view.getByRole('button', { name: 'Close' }))
    expect(alert).toHaveBeenCalledTimes(2)
    expect(mockNavigate).not.toHaveBeenCalled()
    await act(async () => alert.mock.lastCall?.[2]?.[1]?.onPress?.())
    expect(mockNavigate).toHaveBeenCalledWith(setup ? '/accounts/7' : '/accounts/7/transactions')
    expect(mockSave).not.toHaveBeenCalled()
  } finally {
    alert.mockRestore()
    back.mockRestore()
  }
})
