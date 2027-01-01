import { roundToCurrency } from '@wondermoney/shared/budget-recurrence'
import { type Href, useLocalSearchParams, useRouter } from 'expo-router'
import { useState } from 'react'

import { useHouseholdWriteAccess } from '@/features/household/use-write-access'
import { WritersOnly } from '@/features/household/writers-only'
import { useLoanCurrencies } from '@/features/loans/use-loan-currencies'
import { ApiError, mayHaveBeenSaved } from '@/lib/api/errors'
import { useSaveCheck } from '@/lib/api/use-save-check'
import { useDiscardGuard } from '@/lib/navigation/discard-guard'
import { useCryptoWalletChains } from '@/lib/server/use-instance'

import { AssetCreateScreen } from './asset-create-screen'
import { AssetDetailScreen, type AssetDetailViewState, type ManualAssetManageActions, type ValuationActions } from './asset-detail-screen'
import { AssetEditScreen, type AssetEditViewState } from './asset-edit-screen'
import { AssetsScreen, type AssetsViewState } from './assets-screen'
import { CryptoWalletCreateScreen } from './crypto-wallet-create-screen'
import type { CryptoWalletActions } from './crypto-wallet-section'
import { type ManualAssetResponse, parseManualAssetId } from './manual-assets-contract'
import {
  classifyCryptoWalletWriteFailure,
  useAddCryptoWalletAddress,
  useCreateCryptoWallet,
  useDeleteCryptoWallet,
  useRemoveCryptoWalletAddress,
  useSetCryptoWalletAddressLabel,
  useSetCryptoWalletTokenTracked,
  useSyncCryptoWallet,
  useUpdateCryptoWallet,
} from './use-crypto-wallet-writes'
import {
  classifyManualAssetWriteFailure,
  classifyValuationWriteFailure,
  type ManualAssetWriteFailure,
  type ValuationWriteFailure,
  useCorrectValuation,
  useCreateManualAsset,
  useDeleteManualAsset,
  useRecordValuation,
  useRemoveValuation,
  useUpdateManualAsset,
} from './use-manual-asset-writes'
import { isEstimated } from './manual-assets-view-model'
import { useManualAsset, useManualAssets } from './use-manual-assets'
import { ValuationScreen, type ValuationStart } from './valuation-screen'

const detailHref = (assetId: number) => ({ pathname: '/assets/[assetId]', params: { assetId: String(assetId) } }) as Href

export function AssetsRoute() {
  const query = useManualAssets()
  const router = useRouter()
  const walletChains = useCryptoWalletChains()
  const { access, refetch: refetchAccess } = useHouseholdWriteAccess()
  const canWrite = access === 'allowed'
  let state: AssetsViewState
  if (query.isAccessTransition) state = { status: 'access-transition' }
  else if (query.isLoading) state = { status: 'loading' }
  else if (query.data) state = { status: query.isRefreshFailure ? 'refresh-error' : 'loaded', data: query.data, refreshing: query.isRefreshing }
  else if (query.error instanceof ApiError && query.error.code === 'invalid-response') state = { status: 'invalid-response' }
  else state = { status: 'error' }
  return <AssetsScreen
    state={state}
    onRefresh={async () => { await Promise.all([query.refetch(), refetchAccess()]) }}
    onOpenAsset={(assetId) => router.push(detailHref(assetId))}
    onCreateAsset={canWrite ? () => router.push('/assets/create' as Href) : undefined}
    // Only on a server that reads at least one chain.
    onCreateWallet={canWrite && walletChains.length > 0 ? () => router.push('/assets/crypto-wallet' as Href) : undefined}
  />
}

export function AssetDetailRoute() {
  const params = useLocalSearchParams<{ assetId?: string | string[] }>()
  const assetId = parseManualAssetId(params.assetId)
  const query = useManualAsset(assetId)
  const router = useRouter()
  const { access, refetch: refetchAccess } = useHouseholdWriteAccess()
  const canWrite = access === 'allowed'
  const openValue = (params: Record<string, string>) => router.push({ pathname: '/assets/[assetId]/value', params } as Href)
  const valuationActions = useValuationActions(assetId, (id, valuationId) => openValue({ assetId: String(id), valuationId: String(valuationId) }))
  const wallet = useCryptoWalletActions(assetId, () => router.replace('/assets' as Href))
  const manage = useManualAssetManageActions(assetId, {
    onEdit: (id) => router.push({ pathname: '/assets/[assetId]/edit', params: { assetId: String(id) } } as Href),
    onDeleted: () => router.replace('/assets' as Href),
  })
  let state: AssetDetailViewState
  if (query.isInvalidId) state = { status: 'invalid-id' }
  else if (query.isAccessTransition) state = { status: 'access-transition' }
  else if (query.isLoading) state = { status: 'loading' }
  else if (query.data) state = { status: query.isRefreshFailure ? 'refresh-error' : 'loaded', data: query.data, refreshing: query.isRefreshing }
  // The other member's private asset is a 404 too: it does not exist for this viewer.
  else if (query.isNotFound) state = { status: 'not-found' }
  else if (query.error instanceof ApiError && query.error.code === 'invalid-response') state = { status: 'invalid-response' }
  else state = { status: 'error' }
  return <AssetDetailScreen
    state={state}
    onBack={() => router.replace('/assets' as Href)}
    onRefresh={async () => { await Promise.all([query.refetch(), refetchAccess()]) }}
    // A household viewer and the demo are offered nothing the API refuses.
    onUpdateValue={canWrite && assetId !== null ? () => openValue({ assetId: String(assetId) }) : undefined}
    readOnly={!canWrite}
    wallet={wallet}
    manage={canWrite ? manage : undefined}
    valuationActions={canWrite ? valuationActions : undefined}
  />
}

/**
 * A hand-valued asset's Edit, Archive / Bring back and Delete. Each write answers with why it
 * failed (or null); the demo's read-only answer comes back as 'demo' and nothing changes.
 */
function useManualAssetManageActions(assetId: number | null, { onEdit, onDeleted }: { onEdit: (assetId: number) => void; onDeleted: () => void }): ManualAssetManageActions | undefined {
  const update = useUpdateManualAsset()
  const remove = useDeleteManualAsset()
  if (assetId === null) return undefined
  const attempt = async (write: () => Promise<unknown>) => {
    try {
      await write()
      return null
    } catch (error) {
      return classifyManualAssetWriteFailure(error)
    }
  }
  return {
    pending: update.isPending || remove.isPending,
    onEdit: () => onEdit(assetId),
    onSetArchived: (archived) => attempt(() => update.mutateAsync({ assetId, value: { archived } })),
    onDelete: async () => {
      const outcome = await attempt(() => remove.mutateAsync({ assetId }))
      if (outcome === null) onDeleted()
      return outcome
    },
  }
}

/** Correcting and removing a past valuation, the second answering with why it failed (or null). */
function useValuationActions(assetId: number | null, onEdit: (assetId: number, valuationId: number) => void): ValuationActions | undefined {
  const remove = useRemoveValuation()
  if (assetId === null) return undefined
  return {
    pending: remove.isPending,
    onEdit: (valuationId) => onEdit(assetId, valuationId),
    onRemove: async (valuationId) => {
      try {
        await remove.mutateAsync({ assetId, valuationId })
        return null
      } catch (error) {
        return classifyValuationWriteFailure(error)
      }
    },
  }
}

/** A wallet page's writes, each answering with why it failed (or null). */
function useCryptoWalletActions(assetId: number | null, onDeleted: () => void): CryptoWalletActions | undefined {
  const chains = useCryptoWalletChains()
  const toggle = useSetCryptoWalletTokenTracked()
  const add = useAddCryptoWalletAddress()
  const label = useSetCryptoWalletAddressLabel()
  const remove = useRemoveCryptoWalletAddress()
  const sync = useSyncCryptoWallet()
  const update = useUpdateCryptoWallet()
  const removeWallet = useDeleteCryptoWallet()
  if (assetId === null) return undefined
  const attempt = async (write: () => Promise<unknown>) => {
    try {
      await write()
      return null
    } catch (error) {
      return classifyCryptoWalletWriteFailure(error)
    }
  }
  return {
    chains,
    pending: toggle.isPending || add.isPending || label.isPending || remove.isPending || sync.isPending || update.isPending || removeWallet.isPending,
    onToggleToken: (tokenId, tracked) => attempt(() => toggle.mutateAsync({ assetId, tokenId, tracked })),
    onAddAddress: (value) => attempt(() => add.mutateAsync({ assetId, value })),
    onSetLabel: (addressId, next) => attempt(() => label.mutateAsync({ assetId, addressId, label: next })),
    onRemoveAddress: (addressId) => attempt(() => remove.mutateAsync({ assetId, addressId })),
    onSyncNow: () => attempt(() => sync.mutateAsync({ assetId })),
    onUpdateWallet: (value) => attempt(() => update.mutateAsync({ assetId, value })),
    onSetArchived: (archived) => attempt(() => update.mutateAsync({ assetId, value: { archived } })),
    onDeleteWallet: async () => {
      const outcome = await attempt(() => removeWallet.mutateAsync({ assetId }))
      if (outcome === null) onDeleted()
      return outcome
    },
  }
}

const useAssetHref = () => {
  const assetId = parseManualAssetId(useLocalSearchParams<{ assetId?: string | string[] }>().assetId)
  return assetId === null ? '/assets' as Href : detailHref(assetId)
}

export const CryptoWalletCreateRoute = () => <WritersOnly elsewhere={'/assets' as Href}><CryptoWalletCreateForm /></WritersOnly>
export const AssetCreateRoute = () => <WritersOnly elsewhere={'/assets' as Href}><AssetCreateForm /></WritersOnly>
export const ValuationRoute = () => <WritersOnly elsewhere={useAssetHref()}><ValuationForm /></WritersOnly>
export const AssetEditRoute = () => <WritersOnly elsewhere={useAssetHref()}><AssetEditForm /></WritersOnly>

/** Add crypto wallet. On a server that reads no chain, the screen says so (the entry is hidden then). */
function CryptoWalletCreateForm() {
  const router = useRouter()
  const chains = useCryptoWalletChains()
  const mutation = useCreateCryptoWallet()
  const saveCheck = useSaveCheck()
  const guard = useDiscardGuard({ busy: mutation.isPending })
  return <CryptoWalletCreateScreen
    chains={chains}
    pending={mutation.isPending}
    saveCheck={saveCheck}
    onDirtyChange={guard.setDirty}
    onBack={() => void guard.leave(() => router.replace('/assets' as Href))}
    onCreate={async (value) => {
      try {
        const { asset } = await saveCheck.watch(() => mutation.mutateAsync(value), () => mutation.isSaved(value))
        guard.release()
        router.replace(detailHref(asset.manualAssetKey))
        return null
      } catch (error) {
        return mayHaveBeenSaved(error) ? null : classifyCryptoWalletWriteFailure(error)
      }
    }}
  />
}

function AssetCreateForm() {
  const router = useRouter()
  const currencies = useLoanCurrencies()
  const assets = useManualAssets()
  const mutation = useCreateManualAsset()
  const saveCheck = useSaveCheck()
  const guard = useDiscardGuard({ busy: mutation.isPending })
  const [outcome, setOutcome] = useState<ManualAssetWriteFailure | null>(null)
  return <AssetCreateScreen
    currencies={currencies.data?.currencies ?? []}
    userCurrency={assets.data?.summary.currencyCode ?? null}
    loading={currencies.isLoading}
    metadataError={!currencies.isLoading && !currencies.data}
    pending={mutation.isPending}
    outcome={outcome}
    saveCheck={saveCheck}
    onDirtyChange={guard.setDirty}
    onBack={() => void guard.leave(() => router.replace('/assets' as Href))}
    onRetryMetadata={() => { void currencies.refetch() }}
    onCreate={async (value) => {
      setOutcome(null)
      try {
        const { asset } = await saveCheck.watch(() => mutation.mutateAsync(value), () => mutation.isSaved(value))
        guard.release()
        router.replace(detailHref(asset.manualAssetKey))
      } catch (error) {
        if (!mayHaveBeenSaved(error)) setOutcome(classifyManualAssetWriteFailure(error))
      }
    }}
  />
}

/** Update value; with a `valuationId`, Edit valuation. Either goes back to the asset once saved. */
function ValuationForm() {
  const params = useLocalSearchParams<{ assetId?: string | string[]; valuationId?: string | string[] }>()
  const assetId = parseManualAssetId(params.assetId)
  const correcting = params.valuationId !== undefined
  const valuationId = parseManualAssetId(params.valuationId)
  const query = useManualAsset(assetId)
  const router = useRouter()
  const record = useRecordValuation()
  const correct = useCorrectValuation()
  const guard = useDiscardGuard({ busy: record.isPending || correct.isPending })
  const [outcome, setOutcome] = useState<ValuationWriteFailure | null>(null)
  const back = () => (assetId === null ? router.replace('/assets' as Href) : router.replace(detailHref(assetId)))
  if (query.isAccessTransition) return null
  const loadFailed = Boolean(query.error) && !query.data && !query.isLoading && !query.isNotFound && assetId !== null
  const start = query.data ? valuationStart(query.data, correcting ? valuationId : undefined) : null
  const missing = assetId === null || query.isNotFound ? 'not-found' : query.data && start === null ? 'valuation-gone' : null
  return <ValuationScreen
    assetName={query.data?.asset.name ?? null}
    correcting={correcting}
    currency={query.data?.asset.currency ?? null}
    start={start}
    pending={record.isPending || correct.isPending}
    outcome={missing ?? outcome}
    onRetryLoad={loadFailed ? () => { void query.refetch() } : undefined}
    onDirtyChange={guard.setDirty}
    onBack={() => void guard.leave(back)}
    onSave={async (value) => {
      if (assetId === null) return
      setOutcome(null)
      try {
        if (!correcting) await record.mutateAsync({ assetId, value })
        else if (valuationId !== null) await correct.mutateAsync({ assetId, valuationId, value })
        guard.release()
        back()
      } catch (error) {
        setOutcome(correcting ? classifyValuationWriteFailure(error) : classifyManualAssetWriteFailure(error))
      }
    }}
  />
}

/** A new valuation starts from the asset's value today, in amounts its currency has; a correction from the valuation, null when it is gone. */
function valuationStart({ asset, valuations }: ManualAssetResponse, valuationId: number | null | undefined): ValuationStart | null {
  if (valuationId === undefined) {
    const value = asset.value === null ? null : roundToCurrency(asset.value, asset.currency)
    return { kind: 'new', value, valuedOn: asset.lastValuation?.date ?? null, estimated: isEstimated(asset) }
  }
  const valuation = valuations.find(({ manualAssetValuationKey }) => manualAssetValuationKey === valuationId)
  return valuation ? { kind: 'correction', value: valuation.value, date: valuation.date.slice(0, 10), note: valuation.note } : null
}

/** Edit asset: back to the asset once saved, or the reason it was not. */
function AssetEditForm() {
  const params = useLocalSearchParams<{ assetId?: string | string[] }>()
  const assetId = parseManualAssetId(params.assetId)
  const query = useManualAsset(assetId)
  const router = useRouter()
  const mutation = useUpdateManualAsset()
  const guard = useDiscardGuard({ busy: mutation.isPending })
  const [outcome, setOutcome] = useState<ManualAssetWriteFailure | null>(null)
  let state: AssetEditViewState
  if (query.isInvalidId) state = { status: 'invalid-id' }
  else if (query.isAccessTransition) state = { status: 'access-transition' }
  else if (query.isLoading) state = { status: 'loading' }
  else if (query.data) state = { status: 'loaded', asset: query.data.asset }
  else if (query.isNotFound) state = { status: 'not-found' }
  else if (query.error instanceof ApiError && query.error.code === 'invalid-response') state = { status: 'invalid-response' }
  else state = { status: 'error' }
  const back = () => (assetId === null ? router.replace('/assets' as Href) : router.replace(detailHref(assetId)))
  return <AssetEditScreen
    state={state}
    pending={mutation.isPending}
    outcome={outcome}
    onDirtyChange={guard.setDirty}
    onBack={() => void guard.leave(back)}
    onRetry={() => void query.refetch()}
    onSave={async (value) => {
      if (assetId === null) return
      setOutcome(null)
      try {
        await mutation.mutateAsync({ assetId, value })
        guard.release()
        back()
      } catch (error) {
        setOutcome(classifyManualAssetWriteFailure(error))
      }
    }}
  />
}
