import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render, waitFor } from '@testing-library/react-native'
import { I18nextProvider } from 'react-i18next'

import { initMobileI18n } from '@/lib/i18n'

import type { FrozenManualTransaction } from './manual-transaction-contract'
import { ManualTransactionRoute } from './manual-transaction-route'
import type { ManualTransactionScreenProps } from './manual-transaction-screen'

const mockNavigate = jest.fn()
const mockSave = jest.fn()
const mockRefetchTypes = jest.fn()
let mockTypesFailed = false
let mockSaving = false
let mockRemovalBlocked = false

const frozen: FrozenManualTransaction = {
  accountId: 7,
  payload: { transactionDate: '2026-03-05', transactionTypeId: '2', settlementAmount: '12.50', settlementCurrencyId: '1' },
}

jest.mock('expo-router', () => ({
  useLocalSearchParams: () => ({ accountId: '7' }),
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
jest.mock('@/features/accounts/use-accounts', () => ({ useAccounts: () => ({}) }))
jest.mock('@/features/categories/use-categories', () => ({ useCategories: () => ({}) }))
jest.mock('@/features/tags/use-tags', () => ({
  useTags: () => ({}), toTagsState: () => ({ status: 'loading' }), useCreateTagForPicker: () => jest.fn(),
}))
jest.mock('@/features/transaction-templates/use-templates', () => ({
  useTransactionTemplates: () => ({}),
  useCreateTransactionTemplate: () => ({}),
  useUpdateTransactionTemplate: () => ({}),
  useDeleteTransactionTemplate: () => ({}),
}))
jest.mock('./use-manual-transaction-metadata', () => ({
  useManualTransactionMetadata: () => ({
    types: { isError: mockTypesFailed, refetch: mockRefetchTypes },
    currencies: {},
    merchants: {},
  }),
}))
jest.mock('./use-create-manual-transaction', () => ({
  useCreateManualTransaction: () => ({ mutateAsync: mockSave, isPending: mockSaving }),
}))
jest.mock('./manual-transaction-screen', () => ({
  ManualTransactionScreen: (props: ManualTransactionScreenProps) => {
    const { Pressable } = jest.requireActual<typeof import('react-native')>('react-native')
    return props.metadataError
      ? props.onRetryMetadata ? <Pressable accessibilityRole="button" accessibilityLabel="Retry details" onPress={props.onRetryMetadata} /> : null
      : <Pressable accessibilityRole="button" accessibilityLabel="Record transaction" onPress={() => void props.onSubmit(frozen)} />
  },
}))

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
  await fireEvent.press(view.getByRole('button', { name: 'Retry details' }))
  expect(mockRefetchTypes).toHaveBeenCalledTimes(1)
})

it('unlocks navigation after a successful write even before the pending state clears', async () => {
  let finish = () => {}
  mockSave.mockReturnValue(new Promise<void>((resolve) => { finish = resolve }))
  const { view, refreshView } = await renderRoute()
  await fireEvent.press(view.getByRole('button', { name: 'Record transaction' }))

  mockSaving = true
  await refreshView()
  expect(mockRemovalBlocked).toBe(true)
  await act(async () => finish())
  await waitFor(() => {
    expect(mockNavigate).toHaveBeenCalledWith({ pathname: '/accounts/[accountId]/transactions', params: { accountId: '7' } })
  })
})
