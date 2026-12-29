import { useQueryClient } from '@tanstack/react-query'
import { type Href, useIsFocused, useLocalSearchParams, usePreventRemove, useRouter } from 'expo-router'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { BackHandler } from 'react-native'

import { useProductRuntime } from '@/components/providers/product-runtime-provider'
import { parseAccountId } from '@/features/accounts/accounts-contract'
import { canWriteAccount } from '@/features/accounts/account-access'
import { mapAccounts } from '@/features/accounts/accounts-view-model'
import { useAccounts } from '@/features/accounts/use-accounts'
import { mapCategories } from '@/features/categories/categories-view-model'
import { useCategories } from '@/features/categories/use-categories'
import { toTagsState, useCreateTagForPicker, useTags } from '@/features/tags/use-tags'
import { ApiError } from '@/lib/api/errors'
import { captureAnalyticsEvent } from '@/lib/telemetry/analytics'

import type { FrozenManualTransaction } from './manual-transaction-contract'
import { ManualTransactionScreen } from './manual-transaction-screen'
import { refreshAfterTransactionChange } from './transaction-changes'
import { classifyManualTransactionFailure, type ManualTransactionFailure, useCreateManualTransaction } from './use-create-manual-transaction'
import { useManualTransactionMetadata } from './use-manual-transaction-metadata'

export const resolveMerchantSearchStatus = ({ isError, isFetching, isPending }: { isError: boolean; isFetching: boolean; isPending: boolean }): 'loading' | 'error' | 'loaded' => (
  isError ? 'error' : isFetching || isPending ? 'loading' : 'loaded'
)

export function ManualTransactionRoute() {
  const params = useLocalSearchParams<{ accountId?: string | string[]; from?: string }>()
  const initialAccountId = parseAccountId(params.accountId)
  const fromOnboarding = params.from === 'onboarding'
  const focused = useIsFocused()
  const accounts = useAccounts()
  const categories = useCategories()
  const tagsQuery = useTags()
  const createTag = useCreateTagForPicker()
  const [merchantSearch, setMerchantSearch] = useState('')
  const metadata = useManualTransactionMetadata(merchantSearch)
  const mutation = useCreateManualTransaction(fromOnboarding ? 'onboarding' : undefined)
  const { runtime, blockAccess } = useProductRuntime()
  const queryClient = useQueryClient()
  const [outcome, setOutcome] = useState<ManualTransactionFailure | null>(null)
  const [navigationUnlocked, setNavigationUnlocked] = useState(false)
  const router = useRouter()
  const { t, i18n } = useTranslation()

  const disablePrevention = usePreventRemove(mutation.isPending && !navigationUnlocked)

  useEffect(() => {
    const errors = [metadata.types.error, metadata.currencies.error, metadata.merchants.error]
    if (errors.some((error) => error instanceof ApiError && error.code === 'mfa-required')) blockAccess('mfa-required')
  }, [blockAccess, metadata.currencies.error, metadata.merchants.error, metadata.types.error])

  const inspect = (frozen: FrozenManualTransaction, refresh: boolean) => {
    if (refresh && runtime) refreshAfterTransactionChange(queryClient, runtime.epochId, 'added')
    router.replace({
      pathname: '/accounts/[accountId]/transactions',
      params: { accountId: String(frozen.accountId) },
    } as Href)
  }

  // The account can arrive after the write. A stale list, a closed account or lost
  // access must never silently select another account or allow a stale submission.
  const writable = accounts.data ? mapAccounts(accounts.data).filter(canWriteAccount) : []
  const choices = fromOnboarding
    ? writable.filter((account) => account.accountId === initialAccountId && account.isOwnedByViewer && !account.closed && account.source === 'manual')
    : writable
  const awaitingAccount = fromOnboarding && choices.length === 0
  const requiredReads = [accounts, categories, metadata.types, metadata.currencies]
  const failedReads = requiredReads.filter((query) =>
    (query.isError && !query.data) || (query === accounts && awaitingAccount && !accounts.isFetching))
  const metadataError = failedReads.length > 0
  const loading = !metadataError && (awaitingAccount || requiredReads.some((query) => query.isLoading))
  const locale = i18n.resolvedLanguage ?? i18n.language ?? 'en'

  const shown = useRef(false)
  useEffect(() => {
    if (!fromOnboarding || !focused || loading || metadataError || shown.current) return
    shown.current = true
    captureAnalyticsEvent('onboarding_step_viewed', { step: 'first_transaction' })
  }, [focused, fromOnboarding, loading, metadataError])

  // Setup was replaced when the account was saved. Android Back and Close both
  // leave the account intact and its first-entry options available.
  const accountPath = initialAccountId ? `/accounts/${initialAccountId}` : '/accounts'
  const returnTo = (fromOnboarding ? accountPath : `${accountPath}/transactions`) as Href
  useEffect(() => {
    if (!fromOnboarding || !focused) return
    const back = BackHandler.addEventListener('hardwareBackPress', () => {
      if (!mutation.isPending) router.replace(returnTo)
      return true
    })
    return () => back.remove()
  }, [focused, fromOnboarding, mutation.isPending, returnTo, router])

  return <ManualTransactionScreen
    // A transaction is added to an account the caller can edit, never one they can only view (#95).
    accounts={choices}
    categories={categories.data ? mapCategories(categories.data, t, locale) : []}
    tags={toTagsState(tagsQuery)}
    onCreateTag={createTag}
    types={metadata.types.data?.transactionTypes ?? []}
    currencies={metadata.currencies.data?.currencies ?? []}
    merchants={metadata.merchants.data?.transactionMerchants ?? []}
    merchantSearchStatus={resolveMerchantSearchStatus(metadata.merchants)}
    initialAccountId={initialAccountId}
    loading={loading}
    metadataError={metadataError}
    retryingMetadata={failedReads.some((query) => query.isFetching)}
    pending={mutation.isPending}
    outcome={outcome}
    onMerchantSearch={setMerchantSearch}
    onEdit={() => setOutcome(null)}
    onBack={() => router.replace(returnTo)}
    onInspect={(frozen) => inspect(frozen, true)}
    onRetryMetadata={async () => { await Promise.all(failedReads.map((query) => query.refetch())) }}
    onSubmit={async (frozen) => {
      setOutcome(null)
      try {
        await mutation.mutateAsync(frozen)
      } catch (error) {
        setOutcome(classifyManualTransactionFailure(error))
        return
      }
      setNavigationUnlocked(true)
      disablePrevention()
      inspect(frozen, false)
    }}
  />
}
