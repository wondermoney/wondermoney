import { needsRecurringReview } from '@wondermoney/shared/recurring-review'
import { useLocalSearchParams, useRouter } from 'expo-router'
import { useState } from 'react'

import { useProductRuntime } from '@/components/providers/product-runtime-provider'
import { readOnlyAccountKeys } from '@/features/accounts/account-access'
import { useAccounts } from '@/features/accounts/use-accounts'
import { useCategories } from '@/features/categories/use-categories'
import { useHouseholdWriteAccess } from '@/features/household/use-write-access'
import { ApiError, isUnsentWrite } from '@/lib/api/errors'
import { useDiscardGuard } from '@/lib/navigation/discard-guard'
import { captureAnalyticsEvent } from '@/lib/telemetry/analytics'

import { RecurringScreen, type RecurringActionResult, type RecurringScanResult, type RecurringViewState } from './recurring-screen'
import type { RecurringDetectionResult } from './recurring-contract'
import { calendarRange, groupAgenda, monthKey } from './recurring-calendar'
import { mapRecurringItems, mapRecurringOccurrences, mapRecurringSummary } from './recurring-view-model'
import { useRecurringItems } from './use-recurring-items'
import { useRecurringMutations, type RecurringMutation } from './use-recurring-mutations'
import { useRecurringOccurrences } from './use-recurring-occurrences'
import { useRecurringSummary } from './use-recurring-summary'

export function RecurringRoute() {
  const { review } = useLocalSearchParams<{ review?: string }>()
  const accounts = useAccounts()
  const items = useRecurringItems({ includeChargeChanges: true, refreshOnMount: true })
  const summary = useRecurringSummary()
  const categories = useCategories()
  const mutation = useRecurringMutations()
  const { access, refetch: refetchAccess } = useHouseholdWriteAccess()
  const { blockAccess } = useProductRuntime()
  const [demoReadOnly, setDemoReadOnly] = useState(false)
  const [scanNeedsRefresh, setScanNeedsRefresh] = useState(false)
  const [agendaMonth, setAgendaMonth] = useState(() => monthKey(new Date()))
  const agendaRange = calendarRange(agendaMonth)
  const occurrences = useRecurringOccurrences(agendaRange.from, agendaRange.to)
  const router = useRouter()
  const guard = useDiscardGuard({ busy: mutation.isPending && mutation.variables?.kind === 'update' })
  let state: RecurringViewState
  const invalid = [accounts.error, items.error, summary.error].some((error) => error instanceof ApiError && error.code === 'invalid-response')

  if (accounts.isAccessTransition || items.isAccessTransition || summary.isAccessTransition || occurrences.isAccessTransition || categories.isAccessTransition) state = { status: 'access-transition' }
  else if (accounts.data && accounts.data.accounts.length === 0) state = { status: 'no-account' }
  else if (items.data || summary.data) {
    const agenda = occurrences.data ? mapRecurringOccurrences(occurrences.data) : []
    state = {
      status: accounts.error || items.isRefreshFailure || summary.isRefreshFailure || occurrences.isRefreshFailure ? 'refresh-error' : 'loaded',
       reviewAccounts: items.isFetchedAfterMount && !items.isFetching && !items.isError && !accounts.isFetching && !accounts.isError
         ? accounts.data?.accounts : undefined,
       rows: items.data ? mapRecurringItems(items.data) : [],
       summary: summary.data ? mapRecurringSummary(summary.data) : null,
       refreshing: accounts.isRefreshing || items.isRefreshing || summary.isRefreshing || occurrences.isRefreshing,
       itemsLoading: items.isLoading,
       itemsUnavailable: !items.data && !items.isLoading,
       summaryLoading: summary.isLoading,
       summaryUnavailable: !summary.data && !summary.isLoading,
       agenda: groupAgenda(agenda),
       agendaMonth,
       agendaLoading: occurrences.isLoading,
       agendaUnavailable: occurrences.isInitialFailure,
    }
  } else if (accounts.isLoading || items.isLoading || summary.isLoading) state = { status: 'loading' }
  else state = { status: invalid ? 'invalid-response' : 'error' }

  const classify = (error: unknown, input: RecurringMutation): RecurringActionResult => {
    if (!(error instanceof ApiError)) return 'error'
    if (error.code === 'demo-forbidden') { setDemoReadOnly(true); return 'demo' }
    if (error.code === 'household-read-only') return 'read-only'
    if (error.code === 'account-read-only') return 'account-read-only'
    if (error.code === 'cancelled') return 'cancelled'
    if (isUnsentWrite(error)) return 'error'
    if (error.code === 'network') return 'network'
    if (error.code === 'invalid-response') return 'invalid'
    if (error.code === 'mfa-required') { blockAccess('mfa-required'); return 'mfa' }
    if (error.code === 'http' && error.status === 403) return 'access'
    if (input.kind === 'update' && error.code === 'http' && error.status === 404) return 'category'
    return 'error'
  }
  const mutate = async (input: Exclude<RecurringMutation, { kind: 'detect' }>): Promise<RecurringActionResult> => {
    if (demoReadOnly) return 'demo'
    if (scanNeedsRefresh) return 'unknown'
    try {
      await mutation.mutateAsync(input)
      if (review === 'budget' && (input.kind === 'confirm' || input.kind === 'dismiss')
        && items.data?.items.some((item) => item.recurringSeriesKey === input.id && needsRecurringReview(item))) {
        captureAnalyticsEvent('in_app_nudge_interacted', { nudge: 'recurring_review', action: 'completed' })
      }
      return 'success'
    } catch (error) {
      return classify(error, input)
    }
  }
  const scan = async (): Promise<RecurringScanResult> => {
    if (demoReadOnly) return 'demo'
    if (scanNeedsRefresh) return 'unknown'
    try {
      const counts = await mutation.mutateAsync({ kind: 'detect' }) as RecurringDetectionResult
      return { status: 'success', counts }
    } catch (error) {
      const outcome = classify(error, { kind: 'detect' })
      if (outcome === 'network' || outcome === 'invalid') { setScanNeedsRefresh(true); return 'unknown' }
      return outcome
    }
  }

  const categoryOptions = (categories.data?.categories ?? [])
    .flatMap((parent) => [parent, ...parent.childCategory])
    .map((category) => ({ id: category.categoryKey, isSystemCategory: category.isSystemCategory, name: category.name }))

  return <RecurringScreen
    state={state}
    openReview={review === 'budget'}
    onEditorDirtyChange={guard.setDirty}
    onBack={() => void guard.leave(() => router.replace('/accounts'))}
    onAddAccount={() => router.push('/accounts/create')}
    onRefresh={async () => {
      const [, itemResult, summaryResult, occurrenceResult] = await Promise.all([accounts.refetch(), items.refetch(), summary.refetch(), occurrences.refetch(), categories.refetch(), refetchAccess()])
      if (!itemResult.isError && !summaryResult.isError && !occurrenceResult.isError) setScanNeedsRefresh(false)
    }}
    categories={categoryOptions}
    categoriesUnavailable={categories.isError && !categories.data}
    demoReadOnly={demoReadOnly}
    readOnly={access !== 'allowed'}
    readOnlyAccounts={readOnlyAccountKeys(accounts.data?.accounts)}
    pending={mutation.isPending ? mutation.variables ?? null : null}
    scanNeedsRefresh={scanNeedsRefresh}
    onScan={scan}
    onConfirm={(id) => mutate({ kind: 'confirm', id })}
    onDismiss={(id) => mutate({ kind: 'dismiss', id })}
    onRestore={(id) => mutate({ kind: 'restore', id })}
    onUpdate={(id, metadata) => mutate({ kind: 'update', id, metadata })}
    onAgendaMonthChange={setAgendaMonth}
  />
}
