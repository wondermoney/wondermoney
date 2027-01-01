import { type Href, Redirect, useLocalSearchParams, useNavigation, useRouter } from 'expo-router'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { StyleSheet } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'

import { useAccounts } from '@/features/accounts/use-accounts'
import { viewerCurrencyCode } from '@/features/accounts/viewer-currency'
import { useCategories } from '@/features/categories/use-categories'
import { useFormWriteAccess } from '@/features/household/use-form-write-access'
import { useLoanCurrencies } from '@/features/loans/use-loan-currencies'
import { SettingsLoading } from '@/features/more/settings-ui'
import { mayHaveBeenSaved } from '@/lib/api/errors'
import { useSaveCheck } from '@/lib/api/use-save-check'
import { useDiscardGuard } from '@/lib/navigation/discard-guard'
import { themeTokens } from '@/theme/tokens'

import type { CreateGroupDraft } from './expense-groups-contract'
import { ExpenseGroupCreateScreen } from './expense-group-create-screen'
import { ExpenseGroupDetailScreen, type ExpenseGroupDetailState } from './expense-group-detail-screen'
import { ExpenseGroupsScreen, type ExpenseGroupsViewState } from './expense-groups-screen'
import { classifyGroupFailure, householdCandidates } from './expense-groups-view-model'
import { useGroupAccess } from './use-group-access'
import {
  useCreateExpenseGroup,
  useExpenseGroup,
  useExpenseGroups,
  useGroupBalances,
  useGroupExpenses,
  useGroupSettlements,
  useSavedInGroups,
} from './use-expense-groups'

/** `/groups`: the household's groups. */
export function ExpenseGroupsRoute() {
  const query = useExpenseGroups()
  const { canWrite, refetch: refetchAccess } = useGroupAccess()
  const router = useRouter()
  let state: ExpenseGroupsViewState
  if (query.isLoading) state = { status: 'loading' }
  else if (query.data) state = { status: query.isError ? 'refresh-error' : 'loaded', groups: query.data.groups, refreshing: query.isFetching && !query.isLoading }
  else state = { status: 'error' }
  return (
    <ExpenseGroupsScreen
      canWrite={canWrite}
      onCreateGroup={() => router.push('/groups/create' as Href)}
      onOpenGroup={(groupId) => router.push({ pathname: '/groups/[groupId]', params: { groupId: String(groupId) } } as Href)}
      onRefresh={async () => { await Promise.all([query.refetch(), refetchAccess()]) }}
      state={state}
    />
  )
}

/** `/groups/create`: a new group, then its page. Someone who can't create one goes back to the list. */
export function ExpenseGroupCreateRoute() {
  const { t } = useTranslation()
  const access = useFormWriteAccess()
  const { candidates } = useGroupAccess()
  if (access === 'checking') return <SafeAreaView style={styles.checking}><SettingsLoading label={t('expenseGroups.loading')} /></SafeAreaView>
  if (access === 'refused') return <Redirect href="/groups" />
  return <CreateGroup candidates={candidates} />
}

function CreateGroup({ candidates }: Readonly<{ candidates: ReturnType<typeof useGroupAccess>['candidates'] }>) {
  const { t } = useTranslation()
  const router = useRouter()
  const create = useCreateExpenseGroup()
  const saved = useSavedInGroups()
  const saveCheck = useSaveCheck()
  const currencies = useLoanCurrencies()
  const accounts = useAccounts()
  const guard = useDiscardGuard({ busy: create.isPending })
  const [error, setError] = useState<string | null>(null)
  const defaultCurrency = viewerCurrencyCode(accounts.data)
  const submit = (draft: CreateGroupDraft) => {
    setError(null)
    saveCheck.watch(() => create.mutateAsync(draft), () => saved.group(draft))
      .then(({ group }) => {
        guard.release()
        router.replace({ pathname: '/groups/[groupId]', params: { groupId: String(group.expenseGroupKey) } } as Href)
      })
      .catch((caught: unknown) => mayHaveBeenSaved(caught) || setError(t(`expenseGroups.errors.${classifyGroupFailure(caught)}`)))
  }
  return (
    <ExpenseGroupCreateScreen
      candidates={candidates}
      currencies={currencies.data?.currencies ?? []}
      defaultCurrency={defaultCurrency}
      error={error}
      onDirtyChange={guard.setDirty}
      onClose={() => void guard.leave(() => (router.canGoBack() ? router.back() : router.replace('/groups' as Href)))}
      onSubmit={submit}
      pending={create.isPending}
      saveCheck={saveCheck}
    />
  )
}

const firstParam = (value?: string | string[]) => (Array.isArray(value) ? value[0] : value)

export function parseGroupId(value?: string | string[]): number | null {
  const id = Number(firstParam(value))
  return Number.isSafeInteger(id) && id > 0 ? id : null
}

/** `/groups/[groupId]`: one group's people, balances, shared expenses and settlements. */
export function ExpenseGroupDetailRoute() {
  const params = useLocalSearchParams<{ groupId?: string | string[] }>()
  const groupId = parseGroupId(params.groupId)
  const router = useRouter()
  const navigation = useNavigation()
  const group = useExpenseGroup(groupId)
  const balances = useGroupBalances(groupId)
  const expenses = useGroupExpenses(groupId)
  const settlements = useGroupSettlements(groupId)
  const access = useGroupAccess()
  const currencies = useLoanCurrencies()
  const categoriesQuery = useCategories()
  const categories = new Map((categoriesQuery.data?.categories ?? []).flatMap((parent) => [parent, ...parent.childCategory]).map((category) => [category.categoryKey, category] as const))
  let state: ExpenseGroupDetailState
  if (groupId === null) state = { status: 'not-found' }
  else if (group.isLoading) state = { status: 'loading' }
  else if (group.data) {
    state = {
      status: 'loaded',
      group: group.data.group,
      balances: balances.data ?? null,
      balancesFailed: balances.isError && !balances.data,
      expenses: expenses.data?.expenses ?? null,
      expensesFailed: expenses.isError && !expenses.data,
      settlements: settlements.data?.settlements ?? null,
      settlementsFailed: settlements.isError && !settlements.data,
      refreshing: (group.isFetching || balances.isFetching || expenses.isFetching || settlements.isFetching) && !group.isLoading,
    }
  } else if (group.error && 'status' in group.error && group.error.status === 404) state = { status: 'not-found' }
  else state = { status: 'error' }
  return (
    <ExpenseGroupDetailScreen
      canWrite={access.canWrite}
      categories={categories}
      candidates={state.status === 'loaded' ? householdCandidates(access.household, state.group) : []}
      currencies={currencies.data?.currencies ?? []}
      onBack={() => router.replace('/groups' as Href)}
      onLeave={() => { if (navigation.isFocused()) router.replace('/groups' as Href) }}
      onRefresh={async () => { await Promise.all([group.refetch(), balances.refetch(), expenses.refetch(), settlements.refetch(), access.refetch()]) }}
      state={state}
    />
  )
}

const styles = StyleSheet.create({
  checking: { flex: 1, padding: themeTokens.layout.screenPadding },
})
