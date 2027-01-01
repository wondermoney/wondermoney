import { type QueryClient, useMutation, useQueryClient } from '@tanstack/react-query'

import { useProductRuntime } from '@/components/providers/product-runtime-provider'
import { netWorthHistoryReportRootKey } from '@/features/reports/query-keys'
import type { ApiClient } from '@/lib/api/client'
import { ApiError, isUnsentWrite, mayHaveBeenSaved } from '@/lib/api/errors'
import { useKeyedWrite } from '@/lib/api/keyed-write'
import { onDeviceCalendar } from '@/lib/dates/transaction-date'

import {
  createManualAssetDeleteEndpoint,
  createManualAssetUpdateEndpoint,
  createManualAssetValuationDeleteEndpoint,
  createManualAssetValuationEndpoint,
  createManualAssetValuationUpdateEndpoint,
  manualAssetCreateEndpoint,
  manualAssetCreateWriteSchema,
  manualAssetsEndpoint,
  manualAssetUpdateWriteSchema,
  manualAssetValuationWriteSchema,
  type ManualAssetCreateWrite,
  type ManualAssetDto,
  type ManualAssetUpdateWrite,
  type ManualAssetValuationWrite,
} from './manual-assets-contract'
import { manualAssetKey, manualAssetsKey } from './query-keys'

export type ManualAssetWriteFailure = 'demo' | 'read-only' | 'access' | 'mfa' | 'not-found' | 'invalid' | 'invalid-response' | 'network-ambiguous' | 'general'

export function classifyManualAssetWriteFailure(error: unknown): ManualAssetWriteFailure {
  if (!(error instanceof ApiError)) return error instanceof Error && error.name === 'ZodError' ? 'invalid' : 'general'
  if (error.code === 'demo-forbidden') return 'demo'
  if (error.code === 'household-read-only') return 'read-only'
  if (error.code === 'mfa-required') return 'mfa'
  if (error.code === 'auth-session' || (error.code === 'http' && error.status === 403)) return 'access'
  if (isUnsentWrite(error)) return 'general'
  if (error.code === 'network') return 'network-ambiguous'
  if (error.code === 'invalid-response') return 'invalid-response'
  if (error.code === 'http' && error.status === 404) return 'not-found'
  if (error.code === 'http' && error.status === 400) return 'invalid'
  return 'general'
}

/** Why correcting or removing a valuation failed: the asset's reasons, and three of its own. */
export type ValuationWriteFailure = ManualAssetWriteFailure | 'last-valuation' | 'date-taken' | 'valuation-gone'

export function classifyValuationWriteFailure(error: unknown): ValuationWriteFailure {
  if (error instanceof ApiError && error.code === 'http') {
    if (error.serverCode === 'manual_asset_last_valuation') return 'last-valuation'
    // The only plain conflict of these writes: the asset has another valuation on that date.
    if (error.status === 409 && error.serverCode === 'conflict') return 'date-taken'
    if (error.status === 404) return 'valuation-gone'
  }
  return classifyManualAssetWriteFailure(error)
}

/**
 * An asset's value is part of net worth, today and in its history, so a write refreshes the
 * assets and the whole ['net-worth', epoch] family (summary and history) with them.
 */
export function refreshAfterWrite(queryClient: QueryClient, epochId: number, assetId?: number) {
  void Promise.all([
    queryClient.invalidateQueries({ queryKey: manualAssetsKey(epochId) }),
    ...(assetId === undefined ? [] : [queryClient.invalidateQueries({ queryKey: manualAssetKey(epochId, assetId) })]),
    queryClient.invalidateQueries({ queryKey: ['net-worth', epochId] }),
    queryClient.invalidateQueries({ queryKey: netWorthHistoryReportRootKey(epochId) }),
  ])
}

/** Whether an asset of this name and kind (a wallet too) is there now, read from the server. */
export async function isManualAssetSaved(apiClient: ApiClient, { kind, name }: Readonly<{ kind: ManualAssetDto['kind']; name: string }>) {
  const { assets } = await apiClient.read(onDeviceCalendar(manualAssetsEndpoint))
  return assets.some((asset) => asset.name.trim() === name.trim() && asset.kind === kind)
}

export function useCreateManualAsset() {
  const { runtime, blockAccess } = useProductRuntime()
  if (!runtime) throw new Error('useCreateManualAsset requires an authenticated runtime')
  const queryClient = useQueryClient()
  const keyedWrite = useKeyedWrite()
  const mutation = useMutation({
    retry: false,
    networkMode: 'always',
    mutationFn: (value: ManualAssetCreateWrite) => {
      const body = manualAssetCreateWriteSchema.parse(value)
      return keyedWrite(runtime.apiClient, manualAssetCreateEndpoint, { body, commit: () => refreshAfterWrite(queryClient, runtime.epochId), lists: [manualAssetsKey(runtime.epochId)] })
    },
    onError: (error) => {
      if (error instanceof ApiError && error.code === 'mfa-required') blockAccess('mfa-required')
      if (mayHaveBeenSaved(error)) refreshAfterWrite(queryClient, runtime.epochId)
    },
  })
  return {
    ...mutation,
    isSaved: async (value: ManualAssetCreateWrite) => {
      const saved = await isManualAssetSaved(runtime.apiClient, value)
      if (saved) refreshAfterWrite(queryClient, runtime.epochId)
      return saved
    },
  }
}

/** "Update value": records a valuation. It never creates a transaction. */
export function useRecordValuation() {
  const { runtime, blockAccess } = useProductRuntime()
  if (!runtime) throw new Error('useRecordValuation requires an authenticated runtime')
  const queryClient = useQueryClient()
  return useMutation({
    retry: false,
    networkMode: 'always',
    mutationFn: ({ assetId, value }: { assetId: number; value: ManualAssetValuationWrite }) => {
      const body = manualAssetValuationWriteSchema.parse(value)
      return runtime.apiClient.write(createManualAssetValuationEndpoint(assetId), {
        body,
        commit: () => refreshAssetAndLoans(queryClient, runtime.epochId, assetId),
      })
    },
    onError: (error) => {
      if (error instanceof ApiError && error.code === 'mfa-required') blockAccess('mfa-required')
    },
  })
}

/** Corrects a past valuation: its value, its date and its note. */
export function useCorrectValuation() {
  const { runtime, blockAccess } = useProductRuntime()
  if (!runtime) throw new Error('useCorrectValuation requires an authenticated runtime')
  const queryClient = useQueryClient()
  return useMutation({
    retry: false,
    networkMode: 'always',
    mutationFn: ({ assetId, valuationId, value }: { assetId: number; valuationId: number; value: ManualAssetValuationWrite }) => {
      const body = manualAssetValuationWriteSchema.parse(value)
      return runtime.apiClient.write(createManualAssetValuationUpdateEndpoint(assetId, valuationId), {
        body,
        commit: () => refreshAssetAndLoans(queryClient, runtime.epochId, assetId),
      })
    },
    onError: (error, { assetId }) => {
      if (error instanceof ApiError && error.code === 'mfa-required') blockAccess('mfa-required')
      refreshAfterConflict(queryClient, runtime.epochId, assetId, error)
    },
  })
}

/** Removes a past valuation. The API keeps an asset's last one. */
export function useRemoveValuation() {
  const { runtime, blockAccess } = useProductRuntime()
  if (!runtime) throw new Error('useRemoveValuation requires an authenticated runtime')
  const queryClient = useQueryClient()
  return useMutation({
    retry: false,
    networkMode: 'always',
    mutationFn: ({ assetId, valuationId }: { assetId: number; valuationId: number }) => runtime.apiClient.write(createManualAssetValuationDeleteEndpoint(assetId, valuationId), {
      commit: () => refreshAssetAndLoans(queryClient, runtime.epochId, assetId),
    }),
    onError: (error, { assetId }) => {
      if (error instanceof ApiError && error.code === 'mfa-required') blockAccess('mfa-required')
      refreshAfterConflict(queryClient, runtime.epochId, assetId, error)
    },
  })
}

/** A 404 or 409 means someone else changed the asset's valuations: the page reads them again. */
function refreshAfterConflict(queryClient: QueryClient, epochId: number, assetId: number, error: unknown) {
  if (error instanceof ApiError && error.code === 'http' && (error.status === 404 || error.status === 409)) refreshAssetAndLoans(queryClient, epochId, assetId)
}

/**
 * Every loan query (list, overview, details) of one epoch. A loan shows the asset it is secured
 * against, by name and value, so renaming, archiving or deleting the asset changes the loans too;
 * a delete also clears their link to it.
 */
export const isLoanQueryOfEpoch = (epochId: number) => (query: { queryKey: readonly unknown[] }) =>
  query.queryKey[0] === 'loans' && query.queryKey[2] === epochId

function refreshAssetAndLoans(queryClient: QueryClient, epochId: number, assetId?: number) {
  refreshAfterWrite(queryClient, epochId, assetId)
  void queryClient.invalidateQueries({ predicate: isLoanQueryOfEpoch(epochId) })
}

/**
 * Edit asset, and Archive or Bring back (`{ archived }`). The asset, the list, net worth and the
 * loans secured against it refresh once the write commits.
 */
export function useUpdateManualAsset() {
  const { runtime, blockAccess } = useProductRuntime()
  if (!runtime) throw new Error('useUpdateManualAsset requires an authenticated runtime')
  const queryClient = useQueryClient()
  return useMutation({
    retry: false,
    networkMode: 'always',
    mutationFn: ({ assetId, value }: { assetId: number; value: ManualAssetUpdateWrite }) => {
      const body = manualAssetUpdateWriteSchema.parse(value)
      return runtime.apiClient.write(createManualAssetUpdateEndpoint(assetId), {
        body,
        commit: () => refreshAssetAndLoans(queryClient, runtime.epochId, assetId),
      })
    },
    onError: (error) => {
      if (error instanceof ApiError && error.code === 'mfa-required') blockAccess('mfa-required')
    },
  })
}

/**
 * Delete asset: it goes with its valuations, and any loan secured against it loses the link (the
 * loan itself stays). The list, net worth and the loans refresh; the asset's own page is not
 * refetched, since it would only answer 404 now (as for a wallet, and on the web).
 */
export function useDeleteManualAsset() {
  const { runtime, blockAccess } = useProductRuntime()
  if (!runtime) throw new Error('useDeleteManualAsset requires an authenticated runtime')
  const queryClient = useQueryClient()
  return useMutation({
    retry: false,
    networkMode: 'always',
    mutationFn: ({ assetId }: { assetId: number }) => runtime.apiClient.write(createManualAssetDeleteEndpoint(assetId), {
      commit: () => refreshAssetAndLoans(queryClient, runtime.epochId),
    }),
    onError: (error) => {
      if (error instanceof ApiError && error.code === 'mfa-required') blockAccess('mfa-required')
    },
  })
}
