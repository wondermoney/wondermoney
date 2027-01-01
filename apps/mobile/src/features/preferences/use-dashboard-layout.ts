import {
  mergeDashboardLayout,
  type DashboardLayoutEntry,
} from '@wondermoney/shared/dashboard-layout'

import { useUpdateUserPreferences, useUserPreferences } from './use-user-preferences'

/**
 * The home's section order and visibility, from the per-user preferences
 * document. `layout` is what a screen renders; `storedLayout` is the raw list
 * (empty when nothing is arranged) so an editor can save its own draft.
 *
 * A failed first read falls back to the default order; after a failed refresh the home keeps the
 * arrangement it has. The editor saves the whole of it, and an older one would undo what another
 * device saved: it takes no change while it is being read, or after that failed, which it says.
 */
export function useDashboardLayout() {
  const query = useUserPreferences()
  const update = useUpdateUserPreferences()

  return {
    layout: mergeDashboardLayout(query.data?.dashboardLayout),
    previewFeatures: query.data?.previewFeatures,
    onboardingGoals: query.data?.onboardingGoals,
    storedLayout: query.data?.dashboardLayout,
    isLoading: query.isLoading,
    settled: query.isSuccess && !query.isFetching,
    isRefreshing: query.isFetching && query.data !== undefined,
    isLoadError: query.isError && query.data === undefined,
    isRefreshError: query.isError && query.data !== undefined,
    isSaving: update.isPending,
    saveError: update.isError,
    retryLoad: () => void query.refetch(),
    save: (layout: readonly DashboardLayoutEntry[]) => update.mutate({ dashboardLayout: layout }),
  }
}
