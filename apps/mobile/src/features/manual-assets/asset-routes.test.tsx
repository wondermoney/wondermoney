import { act, fireEvent, render, waitFor } from '@testing-library/react-native'
import { Alert } from 'react-native'

import { ApiError } from '@/lib/api/errors'

import { AssetCreateRoute, AssetDetailRoute, AssetEditRoute, AssetsRoute, CryptoWalletCreateRoute, ValuationRoute } from './asset-routes'
import { assetDetailFixture, assetFixture, assetsFixture, walletAssetFixture, walletDetailFixture } from './test-fixtures'

const mockPush = jest.fn()
const mockReplace = jest.fn()
let mockRemovalBlocked = false
let mockParams: { assetId?: string | string[]; valuationId?: string } = {}
let mockCanWrite = true
jest.mock('@/features/household/use-write-access', () => ({ useHouseholdWriteAccess: () => ({ access: mockCanWrite ? 'allowed' : 'refused', refetch: jest.fn() }) }))
const mockCorrect = jest.fn()
const mockRemoveValuation = jest.fn()
const mockUseAssets = jest.fn()
const mockUseAsset = jest.fn()
const mockCreate = jest.fn()
const mockRecord = jest.fn()
const mockCreateWallet = jest.fn()
const mockToggle = jest.fn()
const mockDeleteWallet = jest.fn()
const mockUpdateWallet = jest.fn()
const mockUpdate = jest.fn()
const mockDelete = jest.fn()
let mockChains: string[] = []
jest.mock('@/lib/server/use-instance', () => ({ useCryptoWalletChains: () => mockChains }))
jest.mock('./use-crypto-wallet-writes', () => {
  const idle = () => ({ mutateAsync: jest.fn(), isPending: false })
  return {
    ...jest.requireActual('./use-crypto-wallet-writes'),
    useCreateCryptoWallet: () => ({ mutateAsync: mockCreateWallet, isPending: false }),
    useSetCryptoWalletTokenTracked: () => ({ mutateAsync: mockToggle, isPending: false }),
    useAddCryptoWalletAddress: idle,
    useSetCryptoWalletAddressLabel: idle,
    useRemoveCryptoWalletAddress: idle,
    useSyncCryptoWallet: idle,
    useUpdateCryptoWallet: () => ({ mutateAsync: mockUpdateWallet, isPending: false }),
    useDeleteCryptoWallet: () => ({ mutateAsync: mockDeleteWallet, isPending: false }),
  }
})
const mockRedirect = jest.fn()
jest.mock('expo-router', () => ({ Redirect: ({ href }: { href: unknown }) => { mockRedirect(href); return null }, usePreventRemove: (prevent: boolean) => { mockRemovalBlocked = prevent; return () => { mockRemovalBlocked = false } }, useRouter: () => ({ push: mockPush, replace: mockReplace }), useLocalSearchParams: () => mockParams }))
jest.mock('./use-manual-assets', () => ({ useManualAssets: () => mockUseAssets(), useManualAsset: (id: number | null) => mockUseAsset(id) }))
jest.mock('@/features/loans/use-loan-currencies', () => ({ useLoanCurrencies: () => ({ isLoading: false, data: { currencies: [{ currencyKey: 1, code: 'EUR', description: 'Euro' }] } }) }))
jest.mock('./use-manual-asset-writes', () => ({
  ...jest.requireActual('./use-manual-asset-writes'),
  useCreateManualAsset: () => ({ mutateAsync: mockCreate, isPending: false }),
  useRecordValuation: () => ({ mutateAsync: mockRecord, isPending: false }),
  useCorrectValuation: () => ({ mutateAsync: mockCorrect, isPending: false }),
  useRemoveValuation: () => ({ mutateAsync: mockRemoveValuation, isPending: false }),
  useUpdateManualAsset: () => ({ mutateAsync: mockUpdate, isPending: false }),
  useDeleteManualAsset: () => ({ mutateAsync: mockDelete, isPending: false }),
}))
const pressable = (label: string, onPress: () => void) => {
  const Native = jest.requireActual<typeof import('react-native')>('react-native')
  return <Native.Pressable key={label} accessibilityRole="button" accessibilityLabel={label} onPress={onPress}><Native.Text>{label}</Native.Text></Native.Pressable>
}
jest.mock('./assets-screen', () => ({ AssetsScreen: ({ state, onOpenAsset, onCreateAsset, onCreateWallet }: { state: { status: string }; onOpenAsset: (id: number) => void; onCreateAsset?: () => void; onCreateWallet?: () => void }) => { const Native = jest.requireActual<typeof import('react-native')>('react-native'); return <><Native.Text>{state.status}</Native.Text>{pressable('Asset row', () => onOpenAsset(7))}{onCreateAsset ? pressable('Add', onCreateAsset) : null}{onCreateWallet ? pressable('Add wallet', onCreateWallet) : null}</> } }))
type MockManage = { onEdit: () => void; onSetArchived: (archived: boolean) => Promise<string | null>; onDelete: () => Promise<string | null> }
jest.mock('./asset-detail-screen', () => ({ AssetDetailScreen: ({ state, onBack, onUpdateValue, readOnly, wallet, manage, valuationActions }: { state: { status: string }; onBack: () => void; onUpdateValue?: () => void; readOnly?: boolean; valuationActions?: { onEdit: (id: number) => void; onRemove: (id: number) => Promise<string | null> }; wallet?: { onToggleToken: (id: number, tracked: boolean) => Promise<unknown>; onDeleteWallet: () => Promise<unknown>; onSetArchived: (archived: boolean) => Promise<unknown>; onUpdateWallet: (value: unknown) => Promise<unknown> }; manage?: MockManage }) => {
  const Native = jest.requireActual<typeof import('react-native')>('react-native')
  const [result, setResult] = jest.requireActual<typeof import('react')>('react').useState('none')
  return <><Native.Text>{state.status}</Native.Text><Native.Text>{`result:${result}`}</Native.Text><Native.Text>{readOnly ? 'view only' : 'may change'}</Native.Text>{pressable('Back', onBack)}{onUpdateValue ? pressable('Update value', onUpdateValue) : null}{valuationActions ? pressable('Edit valuation', () => valuationActions.onEdit(100)) : null}{valuationActions ? pressable('Remove valuation', () => void valuationActions.onRemove(100).then((outcome) => setResult(String(outcome)))) : null}{wallet ? pressable('Tick XYZ', () => void wallet.onToggleToken(44, true)) : null}{wallet ? pressable('Remove wallet', () => void wallet.onDeleteWallet()) : null}{wallet ? pressable('Archive wallet', () => void wallet.onSetArchived(true).then((outcome) => setResult(JSON.stringify(outcome)))) : null}{wallet ? pressable('Bring back wallet', () => void wallet.onSetArchived(false).then((outcome) => setResult(JSON.stringify(outcome)))) : null}{wallet ? pressable('Save wallet notes', () => void wallet.onUpdateWallet({ notes: 'Kept in the safe' }).then((outcome) => setResult(JSON.stringify(outcome)))) : null}{manage ? <>{pressable('Edit', manage.onEdit)}{pressable('Archive', () => void manage.onSetArchived(true).then((outcome) => setResult(String(outcome))))}{pressable('Delete', () => void manage.onDelete().then((outcome) => setResult(String(outcome))))}</> : null}</>
} }))
jest.mock('./asset-edit-screen', () => ({ AssetEditScreen: ({ state, outcome, onSave, onBack }: { state: { status: string; asset?: { name: string } }; outcome: string | null; onSave: (value: unknown) => Promise<void>; onBack: () => void }) => { const Native = jest.requireActual<typeof import('react-native')>('react-native'); return <><Native.Text>{`${state.status}:${state.asset?.name ?? ''}`}</Native.Text><Native.Text>{`outcome:${outcome}`}</Native.Text>{pressable('Save', () => void onSave({ name: 'Beach house' }))}{pressable('Close', onBack)}</> } }))
jest.mock('./crypto-wallet-create-screen', () => ({ CryptoWalletCreateScreen: ({ chains, onBack, onCreate, onDirtyChange }: { onBack: () => void; onDirtyChange?: (dirty: boolean) => void; chains: string[]; onCreate: (value: unknown) => Promise<unknown> }) => { const Native = jest.requireActual<typeof import('react-native')>('react-native'); const [result, setResult] = jest.requireActual<typeof import('react')>('react').useState('none'); return <><Native.Text>{`chains:${chains.join(',')}`}</Native.Text><Native.Text>{`result:${result}`}</Native.Text>{pressable('Change a value', () => onDirtyChange?.(true))}{pressable('Close form', onBack)}{pressable('Create wallet', () => void onCreate({ name: 'Cold storage' }).then((outcome) => setResult(JSON.stringify(outcome))))}</> } }))
jest.mock('./asset-create-screen', () => ({ AssetCreateScreen: ({ userCurrency, outcome, onBack, onCreate, onDirtyChange }: { onBack: () => void; onDirtyChange?: (dirty: boolean) => void; userCurrency: string | null; outcome: string | null; onCreate: (value: unknown) => Promise<void> }) => { const Native = jest.requireActual<typeof import('react-native')>('react-native'); return <><Native.Text>{`currency:${userCurrency}`}</Native.Text><Native.Text>{`outcome:${outcome}`}</Native.Text>{pressable('Change a value', () => onDirtyChange?.(true))}{pressable('Close form', onBack)}{pressable('Create', () => void onCreate({ name: 'Car' }))}</> } }))
jest.mock('./valuation-screen', () => ({ ValuationScreen: ({ assetName, correcting, start, outcome, onBack, onDirtyChange, onSave, onRetryLoad }: { onBack: () => void; onDirtyChange?: (dirty: boolean) => void; assetName: string | null; correcting?: boolean; start: unknown; outcome: string | null; onSave: (value: unknown) => Promise<void>; onRetryLoad?: () => void }) => { const Native = jest.requireActual<typeof import('react-native')>('react-native'); return <><Native.Text>{`asset:${assetName}`}</Native.Text><Native.Text>{`${correcting ? 'correcting' : 'new'}:${JSON.stringify(start)}`}</Native.Text><Native.Text>{`outcome:${outcome}`}</Native.Text>{onRetryLoad ? pressable('Retry loading asset', onRetryLoad) : null}{pressable('Change a value', () => onDirtyChange?.(true))}{pressable('Close form', onBack)}{pressable('Save', () => void onSave({ value: 1, date: '2026-11-10' }))}</> } }))

const loaded = (data: unknown) => ({ isInvalidId: false, isAccessTransition: false, isLoading: false, isNotFound: false, data, isRefreshFailure: false, isRefreshing: false, refetch: jest.fn() })

describe('asset routes', () => {
  beforeEach(() => { mockPush.mockReset(); mockReplace.mockReset(); mockUseAssets.mockReset(); mockUseAsset.mockReset(); mockCreate.mockReset(); mockRecord.mockReset(); mockCreateWallet.mockReset(); mockToggle.mockReset(); mockDeleteWallet.mockReset(); mockUpdateWallet.mockReset(); mockUpdate.mockReset(); mockDelete.mockReset(); mockCorrect.mockReset(); mockRemoveValuation.mockReset(); mockChains = []; mockParams = {}; mockCanWrite = true })

  it('opens an asset and the add form from the list', async () => {
    mockUseAssets.mockReturnValue(loaded(assetsFixture()))
    const view = await render(<AssetsRoute />)
    expect(view.getByText('loaded')).toBeOnTheScreen()
    await fireEvent.press(view.getByRole('button', { name: 'Asset row' }))
    expect(mockPush).toHaveBeenCalledWith({ pathname: '/assets/[assetId]', params: { assetId: '7' } })
    await fireEvent.press(view.getByRole('button', { name: 'Add' }))
    expect(mockPush).toHaveBeenCalledWith('/assets/create')
  })

  it('treats a 404, such as the other member\'s private asset, as not found', async () => {
    mockParams = { assetId: '7' }
    mockUseAsset.mockReturnValue({ ...loaded(undefined), isNotFound: true, error: new ApiError('http', 404) })
    const view = await render(<AssetDetailRoute />)
    expect(view.getByText('not-found')).toBeOnTheScreen()
  })

  it('passes a malformed id as null, and goes to Update value and back to Assets', async () => {
    mockParams = { assetId: ['7'] }
    mockUseAsset.mockReturnValue({ isInvalidId: true, refetch: jest.fn() })
    const invalid = await render(<AssetDetailRoute />)
    expect(mockUseAsset).toHaveBeenCalledWith(null)
    expect(invalid.getByText('invalid-id')).toBeOnTheScreen()
    await invalid.unmount()
    mockParams = { assetId: '7' }
    mockUseAsset.mockReturnValue(loaded(assetDetailFixture()))
    const view = await render(<AssetDetailRoute />)
    await fireEvent.press(view.getByRole('button', { name: 'Update value' }))
    expect(mockPush).toHaveBeenCalledWith({ pathname: '/assets/[assetId]/value', params: { assetId: '7' } })
    await fireEvent.press(view.getByRole('button', { name: 'Back' }))
    expect(mockReplace).toHaveBeenCalledWith('/assets')
  })

  it("starts a new asset in the viewer's currency and opens it once created", async () => {
    mockUseAssets.mockReturnValue(loaded(assetsFixture([], { currencyCode: 'GBP' })))
    mockCreate.mockResolvedValue({ asset: { ...assetFixture, manualAssetKey: 12 } })
    const view = await render(<AssetCreateRoute />)
    expect(view.getByText('currency:GBP')).toBeOnTheScreen()
    await fireEvent.press(view.getByRole('button', { name: 'Create' }))
    await waitFor(() => expect(mockReplace).toHaveBeenCalledWith({ pathname: '/assets/[assetId]', params: { assetId: '12' } }))
  })

  it('records a valuation and returns to the asset, or shows why it failed', async () => {
    mockParams = { assetId: '7' }
    mockUseAsset.mockReturnValue(loaded(assetDetailFixture()))
    mockRecord.mockResolvedValueOnce({})
    const view = await render(<ValuationRoute />)
    expect(view.getByText('asset:Family home')).toBeOnTheScreen()
    await fireEvent.press(view.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(mockRecord).toHaveBeenCalledWith({ assetId: 7, value: { value: 1, date: '2026-11-10' } }))
    expect(mockReplace).toHaveBeenCalledWith({ pathname: '/assets/[assetId]', params: { assetId: '7' } })
    mockRecord.mockRejectedValueOnce(new ApiError('demo-forbidden'))
    await fireEvent.press(view.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(view.getByText('outcome:demo')).toBeOnTheScreen())
  })

  it.each([['EUR', 192_135.28], ['JPY', 192_135], ['KWD', 192_135.284]])("starts a new valuation in %s from today's estimate in the currency's own decimals, and a correction from what is stored", async (currency, rounded) => {
    const data = assetDetailFixture({ currency, value: 192_135.2842 })
    const stored = { ...data.valuations[0]!, value: 184_000.1234 }
    mockUseAsset.mockReturnValue(loaded({ ...data, valuations: [stored] }))
    mockParams = { assetId: '7' }
    const added = await render(<ValuationRoute />)
    expect(added.getByText(/^new:/)).toHaveTextContent(new RegExp(`"value":${rounded},`))
    await added.unmount()
    mockParams = { assetId: '7', valuationId: String(stored.manualAssetValuationKey) }
    const corrected = await render(<ValuationRoute />)
    expect(corrected.getByText(/^correcting:/)).toHaveTextContent(/"value":184000\.1234,/)
  })

  it('starts a new valuation from the value today, with the day it was valued', async () => {
    mockParams = { assetId: '7' }
    mockUseAsset.mockReturnValue(loaded(assetDetailFixture({ value: 262_500, growthRule: { annualRatePercent: 5, startDate: null } })))
    const view = await render(<ValuationRoute />)
    expect(view.getByText('new:{"kind":"new","value":262500,"valuedOn":"2026-06-01","estimated":true}')).toBeOnTheScreen()
  })

  it('opens a past valuation to correct it, saves it on that valuation and returns to the asset', async () => {
    mockParams = { assetId: '7' }
    mockUseAsset.mockReturnValue(loaded(assetDetailFixture()))
    const page = await render(<AssetDetailRoute />)
    await fireEvent.press(page.getByRole('button', { name: 'Edit valuation' }))
    expect(mockPush).toHaveBeenCalledWith({ pathname: '/assets/[assetId]/value', params: { assetId: '7', valuationId: '100' } })
    await page.unmount()
    mockParams = { assetId: '7', valuationId: '100' }
    mockCorrect.mockRejectedValueOnce(new ApiError('http', 409, { serverCode: 'conflict' })).mockResolvedValueOnce({})
    const view = await render(<ValuationRoute />)
    expect(view.getByText('correcting:{"kind":"correction","value":200000,"date":"2025-01-10","note":null}')).toBeOnTheScreen()
    await fireEvent.press(view.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(view.getByText('outcome:date-taken')).toBeOnTheScreen())
    await fireEvent.press(view.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(mockReplace).toHaveBeenCalledWith({ pathname: '/assets/[assetId]', params: { assetId: '7' } }))
    expect(mockCorrect).toHaveBeenLastCalledWith({ assetId: 7, valuationId: 100, value: { value: 1, date: '2026-11-10' } })
    expect(mockRecord).not.toHaveBeenCalled()
  })

  it.each(['999', 'abc'])('never records a new value for a valuation that is not there (%s)', async (valuationId) => {
    mockParams = { assetId: '7', valuationId }
    mockUseAsset.mockReturnValue(loaded(assetDetailFixture()))
    const view = await render(<ValuationRoute />)
    expect(view.getByText('correcting:null')).toBeOnTheScreen()
    expect(view.getByText('outcome:valuation-gone')).toBeOnTheScreen()
  })

  it.each([
    ['a new asset', <AssetCreateRoute key="asset" />, 'Create', '/assets', { pathname: '/assets/[assetId]', params: { assetId: '3' } }],
    ['a new wallet', <CryptoWalletCreateRoute key="wallet" />, 'Create wallet', '/assets', { pathname: '/assets/[assetId]', params: { assetId: '3' } }],
    ['a new value', <ValuationRoute key="value" />, 'Save', { pathname: '/assets/[assetId]', params: { assetId: '3' } }, { pathname: '/assets/[assetId]', params: { assetId: '3' } }],
  ])('asks before it closes %s with changes, not an untouched or a saved one', async (_form, route, save, closedTo, savedTo) => {
    mockParams = { assetId: '3' }
    mockChains = ['bitcoin']
    mockUseAssets.mockReturnValue(loaded(assetsFixture()))
    mockUseAsset.mockReturnValue(loaded(assetDetailFixture()))
    for (const write of [mockCreate, mockCreateWallet]) write.mockResolvedValue({ asset: { manualAssetKey: 3 } })
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined)
    const untouched = await render(route)
    await fireEvent.press(untouched.getByRole('button', { name: 'Close form' }))
    expect(mockReplace).toHaveBeenCalledWith(closedTo)
    await untouched.unmount()
    mockReplace.mockClear()

    const changed = await render(route)
    await fireEvent.press(changed.getByRole('button', { name: 'Change a value' }))
    expect(mockRemovalBlocked).toBe(true)
    expect(alert).not.toHaveBeenCalled()
    await fireEvent.press(changed.getByRole('button', { name: 'Close form' }))
    expect(alert).toHaveBeenCalledTimes(1)
    expect(mockReplace).not.toHaveBeenCalled()
    await act(async () => alert.mock.lastCall?.[2]?.[1]?.onPress?.())
    expect(mockReplace).toHaveBeenCalledWith(closedTo)
    await changed.unmount()
    alert.mockClear()

    const saved = await render(route)
    await fireEvent.press(saved.getByRole('button', { name: 'Change a value' }))
    mockReplace.mockReset().mockImplementation(() => expect(mockRemovalBlocked).toBe(false))
    await fireEvent.press(saved.getByRole('button', { name: save }))
    await waitFor(() => expect(mockReplace).toHaveBeenCalledWith(savedTo))
    expect(alert).not.toHaveBeenCalled()
    alert.mockRestore()
  })

  it('removes a past valuation, or answers with why it stays', async () => {
    mockParams = { assetId: '7' }
    mockUseAsset.mockReturnValue(loaded(assetDetailFixture()))
    mockRemoveValuation.mockResolvedValueOnce(undefined).mockRejectedValueOnce(new ApiError('http', 409, { serverCode: 'manual_asset_last_valuation' }))
    const view = await render(<AssetDetailRoute />)
    await fireEvent.press(view.getByRole('button', { name: 'Remove valuation' }))
    await waitFor(() => expect(view.getByText('result:null')).toBeOnTheScreen())
    expect(mockRemoveValuation).toHaveBeenCalledWith({ assetId: 7, valuationId: 100 })
    await fireEvent.press(view.getByRole('button', { name: 'Remove valuation' }))
    await waitFor(() => expect(view.getByText('result:last-valuation')).toBeOnTheScreen())
  })

  it('offers a household viewer and the demo nothing the API refuses', async () => {
    mockCanWrite = false
    mockChains = ['ethereum']
    mockUseAssets.mockReturnValue(loaded(assetsFixture()))
    const list = await render(<AssetsRoute />)
    expect(list.getAllByRole('button').map((button) => button.props.accessibilityLabel)).toEqual(['Asset row'])
    await list.unmount()
    for (const [assetId, data] of [['7', assetDetailFixture()], ['21', walletDetailFixture()]] as const) {
      mockParams = { assetId }
      mockUseAsset.mockReturnValue(loaded(data))
      const page = await render(<AssetDetailRoute />)
      // The wallet keeps its actions for a form that is already open, and is told to offer none.
      expect(page.getByText('view only')).toBeOnTheScreen()
      expect(page.queryAllByRole('button', { name: /^(Update|Edit|Remove) v|^Edit$|^Archive$|^Delete$/ })).toEqual([])
      await page.unmount()
    }
  })

  it.each([
    ['adding an asset', AssetCreateRoute, undefined, '/assets'],
    ['adding a wallet', CryptoWalletCreateRoute, undefined, '/assets'],
    ['editing an asset', AssetEditRoute, '7', { pathname: '/assets/[assetId]', params: { assetId: '7' } }],
    ['a valuation', ValuationRoute, '7', { pathname: '/assets/[assetId]', params: { assetId: '7' } }],
  ])('sends a viewer who opens the form for %s by its link to what they can see', async (_form, Route, assetId, elsewhere) => {
    mockCanWrite = false
    mockParams = { assetId }
    const view = await render(<Route />)
    expect(mockRedirect).toHaveBeenLastCalledWith(elsewhere)
    expect(view.queryAllByRole('button')).toEqual([])
  })

  it('lets the valuation screen reload the asset after its initial request fails', async () => {
    mockParams = { assetId: '7' }
    const refetch = jest.fn(async () => undefined)
    mockUseAsset.mockReturnValue({ ...loaded(undefined), error: new ApiError('network'), refetch })
    const view = await render(<ValuationRoute />)
    await fireEvent.press(view.getByRole('button', { name: 'Retry loading asset' }))
    expect(refetch).toHaveBeenCalledTimes(1)
    expect(mockRecord).not.toHaveBeenCalled()
  })

  it('offers Add crypto wallet only when the server reads a chain, and opens its form', async () => {
    mockUseAssets.mockReturnValue(loaded(assetsFixture()))
    const off = await render(<AssetsRoute />)
    expect(off.queryByRole('button', { name: 'Add wallet' })).not.toBeOnTheScreen()
    await off.unmount()
    mockChains = ['ethereum']
    const on = await render(<AssetsRoute />)
    await fireEvent.press(on.getByRole('button', { name: 'Add wallet' }))
    expect(mockPush).toHaveBeenCalledWith('/assets/crypto-wallet')
  })

  it('creates a wallet and opens it, or answers with why it failed', async () => {
    mockChains = ['bitcoin', 'ethereum']
    mockCreateWallet.mockResolvedValueOnce({ asset: walletAssetFixture, wallet: walletDetailFixture().wallet })
    const view = await render(<CryptoWalletCreateRoute />)
    expect(view.getByText('chains:bitcoin,ethereum')).toBeOnTheScreen()
    await fireEvent.press(view.getByRole('button', { name: 'Create wallet' }))
    await waitFor(() => expect(mockReplace).toHaveBeenCalledWith({ pathname: '/assets/[assetId]', params: { assetId: '21' } }))
    mockCreateWallet.mockRejectedValueOnce(new ApiError('http', 400, { serverCode: 'crypto_wallet_address_invalid', addressIndex: 0 }))
    await fireEvent.press(view.getByRole('button', { name: 'Create wallet' }))
    await waitFor(() => expect(view.getByText('result:{"kind":"address-invalid","addressIndex":0}')).toBeOnTheScreen())
  })

  it("ticks a wallet's token through the PATCH write", async () => {
    mockParams = { assetId: '21' }
    mockUseAsset.mockReturnValue(loaded(walletDetailFixture()))
    mockToggle.mockResolvedValue({})
    const view = await render(<AssetDetailRoute />)
    await fireEvent.press(view.getByRole('button', { name: 'Tick XYZ' }))
    await waitFor(() => expect(mockToggle).toHaveBeenCalledWith({ assetId: 21, tokenId: 44, tracked: true }))
  })

  it('goes back to Assets once the wallet is removed, and stays when that fails', async () => {
    mockParams = { assetId: '21' }
    mockUseAsset.mockReturnValue(loaded(walletDetailFixture()))
    mockDeleteWallet.mockRejectedValueOnce(new ApiError('network')).mockResolvedValueOnce(undefined)
    const view = await render(<AssetDetailRoute />)
    await fireEvent.press(view.getByRole('button', { name: 'Remove wallet' }))
    await waitFor(() => expect(mockDeleteWallet).toHaveBeenCalledWith({ assetId: 21 }))
    expect(mockReplace).not.toHaveBeenCalled()
    await fireEvent.press(view.getByRole('button', { name: 'Remove wallet' }))
    await waitFor(() => expect(mockReplace).toHaveBeenCalledWith('/assets'))
  })

  it("archives, brings back and edits a wallet's notes through the asset PATCH, and answers the demo with its own reason", async () => {
    mockParams = { assetId: '21' }
    mockUseAsset.mockReturnValue(loaded(walletDetailFixture()))
    mockUpdateWallet.mockResolvedValueOnce({ asset: walletAssetFixture }).mockRejectedValueOnce(new ApiError('demo-forbidden')).mockResolvedValue({ asset: walletAssetFixture })
    const view = await render(<AssetDetailRoute />)
    await fireEvent.press(view.getByRole('button', { name: 'Archive wallet' }))
    await waitFor(() => expect(mockUpdateWallet).toHaveBeenCalledWith({ assetId: 21, value: { archived: true } }))
    await waitFor(() => expect(view.getByText('result:null')).toBeOnTheScreen())
    await fireEvent.press(view.getByRole('button', { name: 'Archive wallet' }))
    await waitFor(() => expect(view.getByText('result:{"kind":"demo","addressIndex":null}')).toBeOnTheScreen())
    await fireEvent.press(view.getByRole('button', { name: 'Bring back wallet' }))
    await waitFor(() => expect(mockUpdateWallet).toHaveBeenLastCalledWith({ assetId: 21, value: { archived: false } }))
    await fireEvent.press(view.getByRole('button', { name: 'Save wallet notes' }))
    await waitFor(() => expect(mockUpdateWallet).toHaveBeenLastCalledWith({ assetId: 21, value: { notes: 'Kept in the safe' } }))
    expect(mockReplace).not.toHaveBeenCalled()
  })

  it('opens Edit asset from the asset page', async () => {
    mockParams = { assetId: '7' }
    mockUseAsset.mockReturnValue(loaded(assetDetailFixture()))
    const view = await render(<AssetDetailRoute />)
    await fireEvent.press(view.getByRole('button', { name: 'Edit' }))
    expect(mockPush).toHaveBeenCalledWith({ pathname: '/assets/[assetId]/edit', params: { assetId: '7' } })
  })

  it('archives through the PATCH, and answers the demo with its own reason', async () => {
    mockParams = { assetId: '7' }
    mockUseAsset.mockReturnValue(loaded(assetDetailFixture()))
    mockUpdate.mockResolvedValueOnce({ asset: assetFixture }).mockRejectedValueOnce(new ApiError('demo-forbidden'))
    const view = await render(<AssetDetailRoute />)
    await fireEvent.press(view.getByRole('button', { name: 'Archive' }))
    await waitFor(() => expect(mockUpdate).toHaveBeenCalledWith({ assetId: 7, value: { archived: true } }))
    await waitFor(() => expect(view.getByText('result:null')).toBeOnTheScreen())
    await fireEvent.press(view.getByRole('button', { name: 'Archive' }))
    await waitFor(() => expect(view.getByText('result:demo')).toBeOnTheScreen())
    expect(mockReplace).not.toHaveBeenCalled()
  })

  it('goes back to Assets once the asset is deleted, and stays when the demo refuses it', async () => {
    mockParams = { assetId: '7' }
    mockUseAsset.mockReturnValue(loaded(assetDetailFixture()))
    mockDelete.mockRejectedValueOnce(new ApiError('demo-forbidden')).mockResolvedValueOnce(undefined)
    const view = await render(<AssetDetailRoute />)
    await fireEvent.press(view.getByRole('button', { name: 'Delete' }))
    await waitFor(() => expect(view.getByText('result:demo')).toBeOnTheScreen())
    expect(mockDelete).toHaveBeenCalledWith({ assetId: 7 })
    expect(mockReplace).not.toHaveBeenCalled()
    await fireEvent.press(view.getByRole('button', { name: 'Delete' }))
    await waitFor(() => expect(mockReplace).toHaveBeenCalledWith('/assets'))
  })

  it('edits the asset and returns to it, or shows why the save failed', async () => {
    mockParams = { assetId: '7' }
    mockUseAsset.mockReturnValue(loaded(assetDetailFixture()))
    mockUpdate.mockRejectedValueOnce(new ApiError('demo-forbidden')).mockResolvedValueOnce({ asset: assetFixture })
    const view = await render(<AssetEditRoute />)
    expect(view.getByText('loaded:Family home')).toBeOnTheScreen()
    await fireEvent.press(view.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(view.getByText('outcome:demo')).toBeOnTheScreen())
    expect(mockReplace).not.toHaveBeenCalled()
    await fireEvent.press(view.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(mockUpdate).toHaveBeenLastCalledWith({ assetId: 7, value: { name: 'Beach house' } }))
    await waitFor(() => expect(mockReplace).toHaveBeenCalledWith({ pathname: '/assets/[assetId]', params: { assetId: '7' } }))
  })

  it('treats a missing or malformed asset on Edit asset as not found', async () => {
    mockParams = { assetId: '7' }
    mockUseAsset.mockReturnValue({ ...loaded(undefined), isNotFound: true, error: new ApiError('http', 404) })
    const gone = await render(<AssetEditRoute />)
    expect(gone.getByText('not-found:')).toBeOnTheScreen()
    await gone.unmount()
    mockParams = { assetId: 'abc' }
    mockUseAsset.mockReturnValue({ isInvalidId: true, refetch: jest.fn() })
    const invalid = await render(<AssetEditRoute />)
    expect(invalid.getByText('invalid-id:')).toBeOnTheScreen()
    await fireEvent.press(invalid.getByRole('button', { name: 'Close' }))
    expect(mockReplace).toHaveBeenCalledWith('/assets')
  })
})
