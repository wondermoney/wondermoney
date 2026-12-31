import { useQueryClient } from '@tanstack/react-query'
import { Redirect, useLocalSearchParams, usePreventRemove, useRouter } from 'expo-router'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Alert, StyleSheet } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'

import { useProductRuntime } from '@/components/providers/product-runtime-provider'
import { useHouseholdWriteAccess } from '@/features/household/use-write-access'
import { SettingsLoading } from '@/features/more/settings-ui'
import { ApiError } from '@/lib/api/errors'
import { themeTokens } from '@/theme/tokens'

import { categoriesEndpoint, categoryIconSchema, isIncomeCategory, parseCategoryId, type CategoryCreateWrite, type CategoryEditWrite } from './categories-contract'
import { CategoryManageScreen, type CategoryManageReconciliation } from './category-manage-screen'
import { duplicateWarnings, findVisibleCategory, reconcileCategoryWrite } from './category-management-model'
import { displayCategoryName, parseSafeCategoryColor } from './categories-view-model'
import { categoriesKey, useCategories } from './use-categories'
import { categoryWriteUnknownKey, classifyCategoryWriteFailure, useCategoryWrite, type CategoryWriteFailure, type CategoryWriteGate } from './use-category-write'

function useManagementRoute(mode: 'create' | 'edit', categoryId: number | null) {
  const { runtime } = useProductRuntime()
  if (!runtime) throw new Error('Category management requires an authenticated runtime')
  const query = useCategories()
  const mutation = useCategoryWrite()
  const queryClient = useQueryClient()
  const router = useRouter()
  const { t } = useTranslation()
  const submissionGate = useRef(false)
  const reconciliationFlight = useRef(false)
  const attemptedGate = useRef<CategoryWriteGate | null>(null)
  const demoLock = useRef({ epochId: runtime.epochId, locked: mutation.demoLocked })
  const writePending = useRef(mutation.isPending)
  const departurePrompt = useRef(false)
  const [dirty, setDirty] = useState(false)
  const [departureAllowed, setDepartureAllowed] = useState(false)
  const [failure, setFailure] = useState<CategoryWriteFailure | null>(null)
  const [localDemoLock, setDemoLock] = useState<Readonly<{ epochId: number; locked: boolean }>>({ epochId: runtime.epochId, locked: false })
  const [submitting, setSubmitting] = useState(false)
  const [forcedUnavailable, setForcedUnavailable] = useState<false | 'not-found' | 'refresh-error'>(false)
  const [resetReviewToken, setResetReviewToken] = useState(0)
  const [refreshedCurrent, setRefreshedCurrent] = useState<ReturnType<typeof findVisibleCategory>>(null)
  const [reconciliation, setReconciliation] = useState<CategoryManageReconciliation | null>(mutation.unknownGate ? 'checking' : null)

  const current = refreshedCurrent ?? (categoryId !== null && query.data ? findVisibleCategory(query.data, categoryId) : null)
  const relevantUnknown = mutation.unknownGate && (
    (mode === 'create' && mutation.unknownGate.type === 'create')
    || (mode === 'edit' && mutation.unknownGate.type === 'edit' && mutation.unknownGate.categoryId === categoryId)
  ) ? mutation.unknownGate : null
  const demoLocked = mutation.demoLocked || (localDemoLock.epochId === runtime.epochId && localDemoLock.locked)
  const pending = mutation.isPending || submitting

  // A write in flight blocks departure outright; unsaved edits ask before discarding them.
  const disablePrevention = usePreventRemove(!departureAllowed && (pending || dirty), ({ repeat }) => {
    if (writePending.current || departurePrompt.current) return
    departurePrompt.current = true
    Alert.alert(t('categoryManage.discardTitle'), t('categoryManage.discardMessage'), [
      { text: t('common.cancel'), style: 'cancel', onPress: () => { departurePrompt.current = false } },
      { text: t('categoryManage.discard'), style: 'destructive', onPress: () => { departurePrompt.current = false; setDepartureAllowed(true); repeat() } },
    ])
  })
  const allowDeparture = () => { setDepartureAllowed(true); disablePrevention() }

  const confirmDeparture = (depart: () => void) => {
    if (writePending.current || departurePrompt.current) return
    if (!dirty) { allowDeparture(); depart(); return }
    departurePrompt.current = true
    Alert.alert(t('categoryManage.discardTitle'), t('categoryManage.discardMessage'), [
      { text: t('common.cancel'), style: 'cancel', onPress: () => { departurePrompt.current = false } },
      { text: t('categoryManage.discard'), style: 'destructive', onPress: () => { departurePrompt.current = false; allowDeparture(); depart() } },
    ])
  }

  useEffect(() => {
    demoLock.current = { epochId: runtime.epochId, locked: mutation.demoLocked || (localDemoLock.epochId === runtime.epochId && localDemoLock.locked) }
    writePending.current = pending
  }, [localDemoLock, mutation.demoLocked, pending, runtime.epochId])

  const reconcile = async (gate: CategoryWriteGate) => {
    if (reconciliationFlight.current) return
    reconciliationFlight.current = true
    setReconciliation('checking')
    try {
      const response = await queryClient.fetchQuery({
        queryKey: categoriesKey(runtime.epochId),
        queryFn: () => runtime.apiClient.read(categoriesEndpoint),
        retry: false,
        staleTime: 0,
      })
      const result = reconcileCategoryWrite(response, gate)
      setReconciliation(result)
      if (result !== 'create-neutral') queryClient.setQueryData(categoryWriteUnknownKey(runtime.epochId), null)
    } catch {
      setReconciliation('refresh-failed')
    } finally {
      reconciliationFlight.current = false
    }
  }

  const refreshEditAfterNotFound = async (editCategoryId: number) => {
    try {
      const response = await queryClient.fetchQuery({
        queryKey: categoriesKey(runtime.epochId),
        queryFn: () => runtime.apiClient.read(categoriesEndpoint),
        retry: false,
        staleTime: 0,
      })
      const refreshed = findVisibleCategory(response, editCategoryId)
      if (!refreshed || refreshed.isSystemCategory) {
        setForcedUnavailable('not-found')
        return
      }
      setRefreshedCurrent(refreshed)
      setForcedUnavailable(false)
      setFailure(null)
      submissionGate.current = false
      setResetReviewToken((value) => value + 1)
    } catch {
      setForcedUnavailable('refresh-error')
    }
  }

  useEffect(() => {
    if (!relevantUnknown || attemptedGate.current === relevantUnknown) return
    attemptedGate.current = relevantUnknown
    void reconcile(relevantUnknown)
  })

  const submit = async (payload: CategoryCreateWrite | CategoryEditWrite) => {
    if (submissionGate.current || writePending.current || mutation.unknownGate || (demoLock.current.epochId === runtime.epochId && demoLock.current.locked)) return
    if (mode === 'edit' && (categoryId === null || !current || current.isSystemCategory || forcedUnavailable)) return
    submissionGate.current = true
    writePending.current = true
    setSubmitting(true)
    setFailure(null)
    const input = mode === 'create'
      ? { type: 'create' as const, payload: payload as CategoryCreateWrite }
      : { type: 'edit' as const, categoryId: categoryId!, payload: payload as CategoryEditWrite }
    try {
      await mutation.mutateAsync(input)
      allowDeparture()
      router.replace('/settings/categories')
    } catch (error) {
      const kind = classifyCategoryWriteFailure(error)
      setFailure(kind)
      if (kind === 'unknown') {
        setReconciliation('checking')
        await reconcile(Object.freeze(input))
      } else if (kind === 'demo') {
        demoLock.current = { epochId: runtime.epochId, locked: true }
        setDemoLock({ epochId: runtime.epochId, locked: true })
      } else if (kind === 'not-found' && mode === 'edit' && categoryId !== null) {
        await refreshEditAfterNotFound(categoryId)
      } else submissionGate.current = false
    } finally {
      writePending.current = false
      setSubmitting(false)
    }
  }

  let unavailable: Parameters<typeof CategoryManageScreen>[0]['unavailable']
  if (query.isAccessTransition) unavailable = 'access-transition'
  else if (query.isLoading) unavailable = 'loading'
  else if (!query.data && query.error instanceof ApiError && query.error.code === 'invalid-response') unavailable = 'invalid-response'
  else if (!query.data) unavailable = 'error'
  else if (mode === 'edit' && categoryId === null) unavailable = 'not-found'
  else if (mode === 'edit' && forcedUnavailable === 'refresh-error') unavailable = 'error'
  else if (mode === 'edit' && (forcedUnavailable === 'not-found' || !current)) unavailable = 'not-found'
  else if (current?.isSystemCategory) unavailable = 'system'

  const parents = query.data?.categories.map((category) => ({ id: category.categoryKey, name: displayCategoryName(category, t), countsAsSpending: category.countsAsSpending !== false, income: isIncomeCategory(category) })) ?? []
  const warning = (name: string, color: string) => query.data ? duplicateWarnings(query.data, { name, color }, categoryId ?? undefined) : { name: false, color: false }
  const initialIcon = current && categoryIconSchema.safeParse(current.icon).success ? current.icon! : 'folder'
  const initial = current ? { name: current.name, color: parseSafeCategoryColor(current.bgColor) ?? '#2563EB', icon: initialIcon, countsAsSpending: current.countsAsSpending !== false } : undefined

  return {
    mode,
    initial,
    parentCountsAsSpending: current?.parentCountsAsSpending ?? true,
    alwaysCounts: current?.alwaysCounts ?? false,
    initialReview: relevantUnknown?.payload,
    parents,
    duplicateName: (name: string) => warning(name, '#000000').name,
    duplicateColor: (color: string) => warning('', color).color,
    pending,
    demoLocked,
    failure,
    reconciliation: relevantUnknown || reconciliation ? reconciliation : null,
    resetReviewToken,
    unavailable,
    onBack: () => confirmDeparture(() => router.replace('/settings/categories')),
    onDirtyChange: setDirty,
    onRefresh: async () => {
      if (relevantUnknown) await reconcile(relevantUnknown)
      else if (mode === 'edit' && categoryId !== null && forcedUnavailable === 'refresh-error') await refreshEditAfterNotFound(categoryId)
      else await query.refetch()
    },
    onSubmit: submit,
  }
}

/** A saved link can reach a form the API would refuse to save: it leads to the list instead. */
function CategoryWriteGuard({ children }: { children: ReactNode }) {
  const { t } = useTranslation()
  const { access } = useHouseholdWriteAccess()
  if (access === 'checking') return <SafeAreaView style={styles.checking}><SettingsLoading label={t('categoryManage.states.loading')} /></SafeAreaView>
  return access === 'refused' ? <Redirect href="/settings/categories" /> : children
}

export function CategoryCreateRoute() {
  return <CategoryWriteGuard><CategoryForm mode="create" categoryId={null} /></CategoryWriteGuard>
}

export function CategoryEditRoute() {
  const params = useLocalSearchParams<{ categoryId?: string | string[] }>()
  const raw = Array.isArray(params.categoryId) ? null : params.categoryId
  return <CategoryWriteGuard><CategoryForm mode="edit" categoryId={parseCategoryId(raw)} /></CategoryWriteGuard>
}

function CategoryForm({ mode, categoryId }: { mode: 'create' | 'edit'; categoryId: number | null }) {
  return <CategoryManageScreen {...useManagementRoute(mode, categoryId)} />
}

const styles = StyleSheet.create({
  checking: { flex: 1, padding: themeTokens.layout.screenPadding },
})
