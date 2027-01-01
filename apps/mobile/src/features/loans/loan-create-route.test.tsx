import { act, fireEvent, render, waitFor } from '@testing-library/react-native'
import { Alert } from 'react-native'

import { ApiError } from '@/lib/api/errors'

import { LoanCreateRoute } from './loan-create-route'

const mockReplace = jest.fn()
let mockRemovalBlocked = false
const mockUseLoanCurrencies = jest.fn()
const mockUseManualAssets = jest.fn()
const mockMutation = { isPending: false, mutateAsync: jest.fn() }

jest.mock('@/features/accounts/use-accounts', () => ({ useAccounts: () => ({ data: { currencyCode: 'EUR' } }) }))
jest.mock('expo-router', () => ({ usePreventRemove: (prevent: boolean) => { mockRemovalBlocked = prevent; return () => { mockRemovalBlocked = false } }, useRouter: () => ({ replace: mockReplace }) }))
jest.mock('./use-loan-currencies', () => ({ useLoanCurrencies: () => mockUseLoanCurrencies() }))
jest.mock('@/features/manual-assets/use-manual-assets', () => ({ useManualAssets: () => mockUseManualAssets() }))
jest.mock('./use-create-loan', () => ({
  useCreateLoan: () => mockMutation,
  classifyLoanCreateFailure: (error: unknown) => (error as { code?: string } | undefined)?.code ?? 'general',
}))
jest.mock('./loan-create-screen', () => ({
  LoanCreateScreen: ({ currencies, loading, metadataError, outcome, onBack, onCreate, onDirtyChange, onRetryMetadata, securedAssets }: { onBack: () => void; onDirtyChange?: (dirty: boolean) => void; currencies: { code: string }[]; loading: boolean; metadataError: boolean; outcome: string | null; onCreate: (value: unknown) => Promise<void>; onRetryMetadata?: () => Promise<void>; securedAssets?: { key: number; name: string }[] }) => {
    const Native = jest.requireActual<typeof import('react-native')>('react-native')
    return <>
      <Native.Text>{`${loading}:${metadataError}:${currencies.map((c) => c.code).join(',')}:${outcome ?? '-'}`}</Native.Text>
      <Native.Text>{`assets:${(securedAssets ?? []).map((asset) => asset.name).join(',')}`}</Native.Text>
      <Native.Pressable accessibilityRole="button" accessibilityLabel="Change a value" onPress={() => onDirtyChange?.(true)} />
      <Native.Pressable accessibilityRole="button" accessibilityLabel="Close route" onPress={onBack} />
      <Native.Pressable accessibilityRole="button" accessibilityLabel="Create route" onPress={() => void onCreate({ name: 'Home loan' })} />
      {metadataError && onRetryMetadata ? <Native.Pressable accessibilityRole="button" accessibilityLabel="Retry currencies" onPress={() => void onRetryMetadata()} /> : null}
    </>
  },
}))

describe('loan create route', () => {
  beforeEach(() => {
    mockReplace.mockReset()
    mockMutation.mutateAsync.mockReset().mockResolvedValue(undefined)
    mockUseLoanCurrencies.mockReset().mockReturnValue({ data: { currencies: [{ currencyKey: 1, code: 'EUR', description: 'Euro' }] }, isLoading: false })
    mockUseManualAssets.mockReset().mockReturnValue({ data: undefined, isLoading: true })
  })

  it('offers the household\'s current assets to secure the loan against, without waiting for them', async () => {
    const view = await render(<LoanCreateRoute />)
    expect(view.getByText('false:false:EUR:-')).toBeOnTheScreen()
    expect(view.getByText('assets:')).toBeOnTheScreen()
    mockUseManualAssets.mockReturnValue({ data: { assets: [{ manualAssetKey: 9, name: 'Family home', archived: false }, { manualAssetKey: 5, name: 'Sold car', archived: true }] }, isLoading: false })
    await view.rerender(<LoanCreateRoute />)
    expect(view.getByText('assets:Family home')).toBeOnTheScreen()
  })

  it('passes the loaded currency list through to the screen', async () => {
    const view = await render(<LoanCreateRoute />)
    expect(view.getByText('false:false:EUR:-')).toBeOnTheScreen()
  })

  it('surfaces the loading state while currencies are still resolving', async () => {
    mockUseLoanCurrencies.mockReturnValue({ data: undefined, isLoading: true })
    const view = await render(<LoanCreateRoute />)
    expect(view.getByText('true:false::-')).toBeOnTheScreen()
  })

  it('surfaces a metadata error once loading finishes with no data', async () => {
    const refetch = jest.fn().mockResolvedValue({})
    mockUseLoanCurrencies.mockReturnValue({ data: undefined, isLoading: false, refetch })
    const view = await render(<LoanCreateRoute />)
    expect(view.getByText('false:true::-')).toBeOnTheScreen()
    await fireEvent.press(view.getByRole('button', { name: 'Retry currencies' }))
    expect(refetch).toHaveBeenCalledTimes(1)
  })

  it('asks before it closes a changed form, not an untouched or a saved one', async () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined)
    const view = await render(<LoanCreateRoute />)
    await fireEvent.press(view.getByRole('button', { name: 'Close route' }))
    expect(mockReplace).toHaveBeenCalledWith('/loans')
    await view.unmount()
    mockReplace.mockClear()

    const changed = await render(<LoanCreateRoute />)
    await fireEvent.press(changed.getByRole('button', { name: 'Change a value' }))
    expect(mockRemovalBlocked).toBe(true)
    expect(alert).not.toHaveBeenCalled()
    await fireEvent.press(changed.getByRole('button', { name: 'Close route' }))
    expect(alert).toHaveBeenCalledTimes(1)
    expect(mockReplace).not.toHaveBeenCalled()
    await act(async () => alert.mock.lastCall?.[2]?.[1]?.onPress?.())
    expect(mockReplace).toHaveBeenCalledWith('/loans')
    await changed.unmount()
    alert.mockClear()

    const saved = await render(<LoanCreateRoute />)
    await fireEvent.press(saved.getByRole('button', { name: 'Change a value' }))
    mockReplace.mockReset().mockImplementation(() => expect(mockRemovalBlocked).toBe(false))
    await fireEvent.press(saved.getByRole('button', { name: 'Create route' }))
    await waitFor(() => expect(mockReplace).toHaveBeenCalledWith('/loans'))
    expect(alert).not.toHaveBeenCalled()
    alert.mockRestore()
  })

  it('creates the loan then navigates back to the loans list', async () => {
    const view = await render(<LoanCreateRoute />)
    await fireEvent.press(view.getByRole('button', { name: 'Create route' }))
    await waitFor(() => expect(mockMutation.mutateAsync).toHaveBeenCalledWith({ name: 'Home loan' }))
    expect(mockReplace).toHaveBeenCalledWith('/loans')
  })

  it('surfaces a classified failure and does not navigate away on error', async () => {
    mockMutation.mutateAsync.mockRejectedValue(new ApiError('demo-forbidden'))
    const view = await render(<LoanCreateRoute />)
    await fireEvent.press(view.getByRole('button', { name: 'Create route' }))
    await waitFor(() => expect(view.getByText('false:false:EUR:demo-forbidden')).toBeOnTheScreen())
    expect(mockReplace).not.toHaveBeenCalled()
  })
})
