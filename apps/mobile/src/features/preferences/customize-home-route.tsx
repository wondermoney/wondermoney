import { type Href, useRouter } from 'expo-router'
import { useRef, useState } from 'react'

import {
  mergeDashboardLayout,
  moveDashboardSection,
  setDashboardSectionHidden,
  type DashboardLayoutEntry,
  type DashboardSectionMove,
} from '@wondermoney/shared/dashboard-layout'

import { CustomizeHomeScreen } from './customize-home-screen'
import { useDashboardLayout } from './use-dashboard-layout'

/**
 * The editor's draft is local so two quick presses compose; each change is
 * still saved as the whole layout, and the response replaces the shared
 * preferences cache that the home reads.
 */
export function CustomizeHomeRoute() {
  const router = useRouter()
  const { storedLayout, isLoading, isLoadError, isRefreshError, isRefreshing, isSaving, saveError, retryLoad, save } = useDashboardLayout()
  const [draft, setDraft] = useState<DashboardLayoutEntry[] | null>(null)
  const latestDraft = useRef<DashboardLayoutEntry[] | null>(null)
  const layout = mergeDashboardLayout(draft ?? storedLayout)

  const commit = (next: DashboardLayoutEntry[]) => {
    latestDraft.current = next
    setDraft(next)
    save(next)
  }

  const onMove = (id: string, direction: DashboardSectionMove) => {
    commit(moveDashboardSection(mergeDashboardLayout(latestDraft.current ?? storedLayout), id, direction))
  }

  const onToggle = (id: string, visible: boolean) => {
    commit(setDashboardSectionHidden(mergeDashboardLayout(latestDraft.current ?? storedLayout), id, !visible))
  }

  return (
    <CustomizeHomeScreen
      isLoadError={isLoadError}
      isLoading={isLoading}
      isRefreshError={isRefreshError}
      isRefreshing={isRefreshing}
      isSaving={isSaving}
      layout={layout}
      onBack={() => (router.canGoBack() ? router.back() : router.replace('/' as Href))}
      onMove={onMove}
      onReset={() => commit([])}
      onRetryLoad={retryLoad}
      onRetrySave={() => { if (latestDraft.current !== null) save(latestDraft.current) }}
      onToggle={onToggle}
      saveError={saveError}
    />
  )
}
