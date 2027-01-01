import { type Href, useLocalSearchParams, useRouter } from 'expo-router'
import { useTranslation } from 'react-i18next'
import { AccessibilityInfo } from 'react-native'

import { ApiError } from '@/lib/api/errors'
import { useDiscardGuard } from '@/lib/navigation/discard-guard'

import { BudgetEditScreen, type BudgetEditViewState } from './budget-edit-screen'
import { parseBudgetId } from './budgets-contract'
import { useBudgetDeleteMutation } from './use-budget-delete-mutation'
import { useBudgetDetail } from './use-budget-detail'
import { useBudgetMetadataMutation } from './use-budget-metadata-mutation'

export function BudgetEditRoute() {
  const { t } = useTranslation()
  const params = useLocalSearchParams<{ budgetId?: string | string[] }>()
  const budgetId = parseBudgetId(params.budgetId)
  const detail = useBudgetDetail(budgetId)
  const mutation = useBudgetMetadataMutation()
  const deleteMutation = useBudgetDeleteMutation()
  const router = useRouter()
  const guard = useDiscardGuard({ busy: mutation.isPending || deleteMutation.isPending, copy: 'budgetEdit' })
  let state: BudgetEditViewState

  if (detail.isInvalidRoute) state = { status: 'invalid-route' }
  else if (detail.isAccessTransition) state = { status: 'access-transition' }
  else if (detail.isLoading) state = { status: 'loading' }
  else if (detail.data) {
    state = {
      status: detail.isRefreshFailure ? 'refresh-error' : 'loaded',
      model: {
        id: detail.data.budget.budgetKey,
        name: detail.data.budget.name,
        description: detail.data.budget.description ?? null,
        rolloverCarriesOverspend: detail.data.budget.rolloverCarriesOverspend ?? null,
        periodStartDay: detail.data.budget.periodStartDay ?? null,
        countsGoals: detail.data.budget.visibility === 'personal' || detail.data.budget.countsGoalsAutomatically ? null : detail.data.budget.countsGoals ?? null,
      },
      refreshing: detail.isRefreshing,
    }
  } else if (detail.isNotFound) state = { status: 'not-found' }
  else if (detail.error instanceof ApiError && detail.error.code === 'invalid-response') state = { status: 'invalid-response' }
  else state = { status: 'error' }

  return <BudgetEditScreen
    state={state}
    onDirtyChange={guard.setDirty}
    onBack={() => void guard.leave(() => router.replace('/budgets' as Href))}
    onRetry={async () => { await detail.refetch() }}
    pending={mutation.isPending}
    onSaveMetadata={async (value) => {
      if (budgetId === null) return
      await mutation.mutateAsync({ budgetId, value })
      guard.release()
      // The form closes on a save. Queued, so that the page it closes to doesn't cut it off.
      AccessibilityInfo.announceForAccessibilityWithOptions(t('budgetEdit.saved'), { queue: true })
      router.replace('/budgets' as Href)
    }}
    deletePending={deleteMutation.isPending}
    onDeleteBudget={async () => { if (budgetId === null) return; await deleteMutation.mutateAsync(budgetId); guard.release(); router.replace('/budgets' as Href) }}
  />
}
