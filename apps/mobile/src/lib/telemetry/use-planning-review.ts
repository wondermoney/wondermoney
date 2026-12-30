import { type PlanningNudge, planningReview } from '@wondermoney/shared/analytics'
import { useIsFocused } from 'expo-router'
import { createContext, useContext, useLayoutEffect, useState } from 'react'
import { AppState, type LayoutChangeEvent, type NativeScrollEvent, type NativeSyntheticEvent } from 'react-native'

import { themeTokens } from '@/theme/tokens'
import { captureAnalyticsEvent } from './analytics'

// Both cards are in the first column of padded scroll content. Keep scroll updates
// out of React state. Only the card's intersection with the viewport matters.
export function planningViewport() {
  let top = 0
  let height = 0
  let check: (() => void) | undefined
  return {
    onLayout({ nativeEvent }: LayoutChangeEvent) {
      height = nativeEvent.layout.height
      check?.()
    },
    onScroll({ nativeEvent }: NativeSyntheticEvent<NativeScrollEvent>) {
      top = nativeEvent.contentOffset.y
      height = nativeEvent.layoutMeasurement.height
      check?.()
    },
    observe(y: number, size: number, show: () => void) {
      const start = y + themeTokens.layout.screenPadding
      check = () => {
        if (height > 0 && size > 0 && start < top + height && start + size > top) show()
      }
      check()
      return () => { check = undefined }
    },
  }
}

export const PlanningViewport = createContext<ReturnType<typeof planningViewport> | null>(null)

export function usePlanningReview(nudge: PlanningNudge, eligible: boolean, editing: boolean) {
  const viewport = useContext(PlanningViewport)
  const focused = useIsFocused()
  const [review] = useState(() => planningReview(nudge, captureAnalyticsEvent))
  const [layout, setLayout] = useState<{ y: number; height: number } | null>(null)
  const [foreground, setForeground] = useState(AppState.currentState === 'active')
  useLayoutEffect(() => {
    const subscription = AppState.addEventListener('change', state => {
      setForeground(state === 'active')
      if (state === 'background') review.cancel()
    })
    return () => subscription.remove()
  }, [review])
  useLayoutEffect(() => {
    if (!eligible || !focused) return
    return review.attach()
  }, [eligible, focused, review])
  useLayoutEffect(() => {
    if (!eligible || !focused || !foreground || editing || !layout) return
    return viewport?.observe(layout.y, layout.height, review.show)
  }, [editing, eligible, focused, foreground, layout, review, viewport])

  return { review, onLayout: (event: LayoutChangeEvent) => setLayout(event.nativeEvent.layout) }
}
