import { useFocusEffect, useRouter } from 'expo-router'
import { useCallback, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { Alert } from 'react-native'

import { useHouseholdWriteAccess } from '@/features/household/use-write-access'
import { ApiError } from '@/lib/api/errors'

import { CategoriesScreen, type CategoriesViewState } from './categories-screen'
import { mapCategories } from './categories-view-model'
import { useCategories } from './use-categories'
import { useCategoryWrite, useCategoryWriteDemoLocked, useCategoryWriteReview } from './use-category-write'

export function CategoriesRoute() {
  const query = useCategories()
  const { paused, review } = useCategoryWriteReview()
  const isShown = useRef(false)
  // Every way to change a category starts here, so this page ends the pause after a save without an answer.
  useFocusEffect(useCallback(() => {
    isShown.current = true
    if (paused) void review(() => isShown.current)
    return () => { isShown.current = false }
    // Again whenever the list was read some other way, which ends a read of this page.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [paused, query.dataUpdatedAt]))
  const demoLocked = useCategoryWriteDemoLocked()
  const write = useCategoryWrite()
  const { access, refetch: refetchAccess } = useHouseholdWriteAccess()
  const router = useRouter()
  const { t, i18n } = useTranslation()
  let state: CategoriesViewState
  if (query.isAccessTransition) state = { status: 'access-transition' }
  else if (query.isLoading) state = { status: 'loading' }
  else if (query.data) state = { status: query.isRefreshFailure ? 'refresh-error' : 'loaded', categories: mapCategories(query.data, t, i18n.language), refreshing: query.isRefreshing }
  else if (query.error instanceof ApiError && query.error.code === 'invalid-response') state = { status: 'invalid-response' }
  else state = { status: 'error' }
  // A system category's switch sets "counts as spending" for this household only.
  const onToggleCountsAsSpending = (categoryId: number, countsAsSpending: boolean) => {
    write.mutate({ type: 'edit', categoryId, payload: { countsAsSpending } }, {
      onError: () => Alert.alert(t('categories.toggleFailedTitle'), t('categories.toggleFailedMessage')),
    })
  }
  return <CategoriesScreen state={state} createBlocked={paused || demoLocked} demoLocked={demoLocked} readOnly={access !== 'allowed'} togglePending={write.isPending} onToggleCountsAsSpending={onToggleCountsAsSpending} onBack={() => { if (router.canGoBack()) router.back(); else router.replace('/more') }} onRetry={async () => { await Promise.all([paused ? review(() => isShown.current) : query.refetch(), refetchAccess()]) }} onCreate={() => router.push('/settings/categories/create')} onEdit={(categoryId) => router.push({ pathname: '/settings/categories/[categoryId]/edit', params: { categoryId: String(categoryId) } })} />
}
