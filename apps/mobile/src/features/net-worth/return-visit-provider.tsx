import { ReturnVisit, type WeeklyReview } from '@wondermoney/shared/return-visit'
import { useGlobalSearchParams, usePathname } from 'expo-router'
import * as SecureStore from 'expo-secure-store'
import { createContext, type ReactNode, useContext, useEffect, useMemo, useRef, useSyncExternalStore } from 'react'
import { AppState } from 'react-native'

import { useOptionalProductRuntime } from '@/components/providers/product-runtime-provider'
import { useServerSwitch } from '@/components/providers/server-switch-provider'
import { useProfile } from '@/features/self/use-self-resource'
import { captureAnalyticsEvent } from '@/lib/telemetry/analytics'

const VisitContext = createContext<{ visit: ReturnVisit; weekly: WeeklyReview; promoted: boolean; offeredAt: number | null } | null>(null)
export const useReturnVisit = () => useContext(VisitContext)

/** Behind the lock and onboarding gates, including visits that never reach Home. */
export function ReturnVisitProvider({ children }: { children: ReactNode }) {
  const server = useServerSwitch()?.apiBaseUrl
  const joining = !!useOptionalProductRuntime()?.joinScope
  const profile = useProfile()
  const scope = profile.isSuccess && profile.data?.profile.demo === false ? profile.data.profile.reviewScope : undefined
  const pathname = usePathname()
  const params = useGlobalSearchParams()
  const home = pathname === '/' && Object.keys(params).length === 0
  const review = pathname === '/accounts/transactions' && params.filter === 'unreviewed'
  const redirected = useRef(false)
  const visit = useMemo(() => new ReturnVisit(SecureStore, server && scope ? `${server}/${scope}` : '', action =>
    captureAnalyticsEvent('in_app_nudge_interacted', { nudge: 'return_review', action }),
    action => captureAnalyticsEvent('in_app_nudge_interacted', { nudge: 'weekly_review', action })), [server, scope])
  const plainInbox = review && Object.keys(params).length === 1
  useEffect(() => {
    if (review && !plainInbox) visit.cancelWeekly()
  }, [visit, review, plainInbox])
  const weekly = useSyncExternalStore(visit.subscribe, visit.weeklySnapshot)
  const promoted = useSyncExternalStore(visit.subscribe, visit.promotedSnapshot)
  const offeredAt = useSyncExternalStore(visit.subscribe, visit.snapshot)

  useEffect(() => {
    const update = (state: typeof AppState.currentState) => {
      if (state !== 'active') {
        redirected.current = false
        visit.close()
        return
      }
      if (!home || joining) redirected.current = true
      visit.open(review && !joining ? 'review' : redirected.current ? 'other' : 'home')
    }
    update(AppState.currentState)
    const subscription = AppState.addEventListener('change', update)
    return () => subscription.remove()
  }, [visit, home, review, joining])

  return <VisitContext.Provider value={{ visit, offeredAt, weekly, promoted }}>{children}</VisitContext.Provider>
}
