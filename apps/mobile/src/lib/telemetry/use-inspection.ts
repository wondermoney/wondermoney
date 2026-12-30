import { inspectionExposure, type Inspection } from '@wondermoney/shared/analytics'
import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { AppState, type ScrollViewInstance, type ViewInstance } from 'react-native'

import { useOverlayOpen } from '@/components/ui/open-overlays'

import { captureAnalyticsEvent } from './analytics'
import { useInspectionScope } from './use-inspection-scope'

/** ScrollView also mounts offscreen children. Check the actual action row after layout or scroll. */
export function useInspectionViewport() {
  const ref = useRef<ScrollViewInstance>(null)
  const [viewport] = useState(() => {
    let check: (() => void) | undefined
    const update = () => check?.()
    return {
      scroll: { ref, onLayout: update, onContentSizeChange: update, onScroll: update, scrollEventThrottle: 100 },
      watch(action: ViewInstance, visible: () => void) {
        check = () => {
          const bounds = ref.current?.getBoundingClientRect?.()
          const row = action.getBoundingClientRect?.()
          if (AppState.currentState === 'active' && bounds && row && row.height > 0 && row.width > 0 && bounds.height > 0 && bounds.width > 0
            && row.bottom > bounds.top && row.top < bounds.bottom && row.right > bounds.left && row.left < bounds.right) {
            visible()
            check = undefined
          }
        }
        check()
        return () => { check = undefined }
      },
    }
  })
  return viewport
}

export type InspectionViewport = ReturnType<typeof useInspectionViewport>

export function useInspection(nudge: Inspection, viewport: InspectionViewport | undefined, eligible: boolean, expiresAt?: number) {
  const { focused, scope } = useInspectionScope()
  const covered = useOverlayOpen()
  const offer = useRef<ViewInstance>(null)
  const exposure = useMemo(() => scope !== null && eligible
    ? inspectionExposure(nudge, captureAnalyticsEvent, expiresAt) : null, [scope, eligible, nudge, expiresAt])
  const [inspect, setInspect] = useState<() => void>()

  useLayoutEffect(() => {
    if (!exposure || !focused) return
    const subscription = AppState.addEventListener('change', state => {
      if (state !== 'active') exposure.close()
      else viewport?.scroll.onLayout()
    })
    return () => {
      subscription.remove()
      exposure.close()
    }
  }, [exposure, focused, viewport])

  useLayoutEffect(() => {
    if (!offer.current || !exposure || !focused || covered || !viewport) return
    return viewport.watch(offer.current, exposure.show)
  }, [exposure, focused, covered, viewport])

  return {
    offer,
    request() {
      if (!focused || covered || AppState.currentState !== 'active') return
      const verify = exposure?.request()
      if (verify) setInspect(() => verify)
    },
    onShow() {
      if (focused && AppState.currentState === 'active') inspect?.()
    },
    close: () => exposure?.close(),
    dismiss() {
      if (focused && !covered && AppState.currentState === 'active') exposure?.dismiss()
    },
  }
}
