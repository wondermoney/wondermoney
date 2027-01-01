import { useLocalSearchParams, useRouter } from 'expo-router'
import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { BackControl } from '@/components/ui/back-control'
import { parseAccountId } from '@/features/accounts/accounts-contract'
import { FailureState, LoadingState } from '@/features/accounts/screen-states'
import { useAccount } from '@/features/accounts/use-account'
import { mayHaveBeenSaved } from '@/lib/api/errors'
import { useSaveCheck } from '@/lib/api/use-save-check'
import { useDiscardGuard } from '@/lib/navigation/discard-guard'

import { InstallmentPlanCreateScreen, type InstallmentPlanDraft } from './installment-plan-create-screen'
import { suggestionLinks, type InstallmentPlanCreate } from './installments-contract'
import { classifyInstallmentWriteFailure, useCreateInstallmentPlan, type InstallmentWriteFailure } from './use-installment-plan-mutations'
import { useInstallmentSuggestions } from './use-installment-plans'

const firstParam = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value)

/**
 * Create an installment plan on a card. With `?suggestion=<key>` the form opens filled from that
 * detected suggestion and the plan is sent with its links; it is never created without ✓.
 */
export function InstallmentPlanCreateRoute() {
  const params = useLocalSearchParams<{ accountId?: string | string[]; suggestion?: string | string[] }>()
  const accountId = parseAccountId(params.accountId)
  const suggestionKey = firstParam(params.suggestion) ?? null
  const account = useAccount(accountId)
  const suggestions = useInstallmentSuggestions(accountId, suggestionKey !== null)
  const mutation = useCreateInstallmentPlan()
  const saveCheck = useSaveCheck()
  const router = useRouter()
  const { t } = useTranslation()
  const submitting = useRef(false)
  const [failure, setFailure] = useState<InstallmentWriteFailure | null>(null)
  const guard = useDiscardGuard({ busy: mutation.isPending })

  const suggestion = suggestionKey === null
    ? null
    : suggestions.data?.suggestions.find((item) => item.key === suggestionKey) ?? null
  const draft: InstallmentPlanDraft | null = suggestion
    ? {
        description: suggestion.description,
        purchaseDate: suggestion.purchaseDate,
        totalAmount: suggestion.totalAmount,
        installmentCount: suggestion.installmentCount,
        links: suggestionLinks(suggestion),
      }
    : null
  const currency = suggestion?.currency ?? account.data?.account.currencyKey.code ?? null

  const close = () => {
    if (router.canGoBack()) router.back()
    else router.replace(accountId === null ? '/accounts' : `/accounts/${accountId}`)
  }

  if (account.isAccessTransition || (suggestionKey !== null && suggestions.isAccessTransition)) return null
  const header = <BackControl fallback="/accounts" onPress={close} />
  if (accountId === null || account.isNotFound) {
    const reason = accountId === null ? 'invalidId' : 'notFound'
    return <FailureState title={t(`accountDetail.${reason}.title`)} message={t(`accountDetail.${reason}.message`)} header={header} />
  }
  // The form keeps its initial values. Wait for the account and for a confirmed suggestion result.
  if (account.isLoading || (suggestionKey !== null && suggestions.isLoading)) {
    return <LoadingState label={t('installments.create.loading')} header={header} />
  }
  if (!account.data) {
    return <FailureState title={t('accountDetail.error.title')} message={t('accountDetail.error.message')} header={header} onRetry={async () => { await account.refetch() }} />
  }
  if (suggestionKey !== null && !suggestions.data) {
    return <FailureState title={t('installments.suggestions.title')} message={t('accountDetail.error.message')} header={header} onRetry={async () => { await suggestions.refetch() }} />
  }

  const submit = async (payload: InstallmentPlanCreate) => {
    if (submitting.current) return
    submitting.current = true
    setFailure(null)
    try {
      const created = await saveCheck.watch(() => mutation.mutateAsync(payload), () => mutation.isSaved(payload))
      guard.release()
      router.replace({
        pathname: '/accounts/[accountId]/installments/[planId]',
        params: { accountId: String(created.installmentPlan.accountKey), planId: String(created.installmentPlan.installmentPlanKey) },
      })
    } catch (error) {
      if (!mayHaveBeenSaved(error)) setFailure(classifyInstallmentWriteFailure(error))
    } finally {
      submitting.current = false
    }
  }

  return (
    <InstallmentPlanCreateScreen
      accountId={accountId}
      currency={currency}
      draft={draft}
      suggestionUnavailable={suggestionKey !== null && !suggestion}
      failure={failure}
      key={draft ? `suggestion-${suggestion?.key}` : 'manual'}
      onClose={() => void guard.leave(close)}
      onDirtyChange={guard.setDirty}
      onSubmit={submit}
      pending={mutation.isPending}
      saveCheck={saveCheck}
    />
  )
}
