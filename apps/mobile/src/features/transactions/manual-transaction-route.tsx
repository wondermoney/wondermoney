import { useQueryClient } from '@tanstack/react-query'
import { type Href, useLocalSearchParams, usePreventRemove, useRouter } from 'expo-router'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { useProductRuntime } from '@/components/providers/product-runtime-provider'
import { parseAccountId } from '@/features/accounts/accounts-contract'
import { canWriteAccount } from '@/features/accounts/account-access'
import { mapAccounts } from '@/features/accounts/accounts-view-model'
import { useAccounts } from '@/features/accounts/use-accounts'
import { mapCategories } from '@/features/categories/categories-view-model'
import { useCategories } from '@/features/categories/use-categories'
import { toTagsState, useCreateTagForPicker, useTags } from '@/features/tags/use-tags'
import { useCreateTransactionTemplate, useDeleteTransactionTemplate, useTransactionTemplates, useUpdateTransactionTemplate } from '@/features/transaction-templates/use-templates'
import { ApiError } from '@/lib/api/errors'

import type { FrozenManualTransaction } from './manual-transaction-contract'
import { ManualTransactionScreen } from './manual-transaction-screen'
import { classifyManualTransactionFailure, isManualTransactionAffectedQuery, type ManualTransactionFailure, useCreateManualTransaction } from './use-create-manual-transaction'
import { useManualTransactionMetadata } from './use-manual-transaction-metadata'

export const resolveMerchantSearchStatus = ({ isError, isFetching, isPending }: { isError: boolean; isFetching: boolean; isPending: boolean }): 'loading' | 'error' | 'loaded' => (
  isError ? 'error' : isFetching || isPending ? 'loading' : 'loaded'
)

export function ManualTransactionRoute() {
  const params = useLocalSearchParams<{ accountId?: string | string[] }>()
  const initialAccountId = parseAccountId(params.accountId)
  const accounts = useAccounts()
  const categories = useCategories()
  const tagsQuery = useTags()
  const createTag = useCreateTagForPicker()
  const templatesQuery = useTransactionTemplates()
  const createTemplate = useCreateTransactionTemplate()
  const updateTemplate = useUpdateTransactionTemplate()
  const deleteTemplate = useDeleteTransactionTemplate()
  const [merchantSearch, setMerchantSearch] = useState('')
  const metadata = useManualTransactionMetadata(merchantSearch)
  const mutation = useCreateManualTransaction()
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
    if (refresh && runtime) void queryClient.invalidateQueries({ predicate: (query) => isManualTransactionAffectedQuery(query.queryKey, runtime.epochId) })
    router.replace({
      pathname: '/accounts/[accountId]/transactions',
      params: { accountId: String(frozen.accountId) },
    } as Href)
  }

  const requiredReads = [accounts, categories, metadata.types, metadata.currencies]
  const failedReads = requiredReads.filter((query) => query.isError && !query.data)
  const metadataError = failedReads.length > 0
  const loading = !metadataError && requiredReads.some((query) => query.isLoading)
  const locale = i18n.resolvedLanguage ?? i18n.language ?? 'en'

  return <ManualTransactionScreen
    // A transaction is added to an account the caller can edit, never one they can only view (#95).
    accounts={accounts.data ? mapAccounts(accounts.data).filter(canWriteAccount) : []}
    categories={categories.data ? mapCategories(categories.data, t, locale) : []}
    tags={toTagsState(tagsQuery)}
    onCreateTag={createTag}
    templates={templatesQuery.data?.templates ?? []}
    templatesStatus={templatesQuery.data ? 'loaded' : templatesQuery.isLoading ? 'loading' : 'error'}
    templatesPending={createTemplate.isPending || updateTemplate.isPending || deleteTemplate.isPending}
    onCreateTemplate={(input) => createTemplate.mutateAsync(input)}
    onUpdateTemplate={(transactionTemplateId, input) => updateTemplate.mutateAsync({ transactionTemplateId, input })}
    onDeleteTemplate={(transactionTemplateId) => deleteTemplate.mutateAsync(transactionTemplateId)}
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
    onBack={() => initialAccountId ? router.replace(`/accounts/${initialAccountId}/transactions` as Href) : router.replace('/accounts/transactions')}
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
