import type { AnalyticsInAppNudge } from '@wondermoney/shared/analytics'
import { useEffect, useRef } from 'react'

import { captureAnalyticsEvent } from './analytics'

/**
 * Emits `in_app_nudge_interacted` with `action: 'shown'` at most once per mount once `visible`
 * becomes true, so re-renders never inflate impressions.
 */
export function useTrackNudgeShown(nudge: AnalyticsInAppNudge, visible = true): void {
  const shownRef = useRef(false)
  useEffect(() => {
    if (!visible || shownRef.current) return
    shownRef.current = true
    captureAnalyticsEvent('in_app_nudge_interacted', { action: 'shown', nudge })
  }, [nudge, visible])
}
