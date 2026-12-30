import { firstAccountExposure, type FirstAccountOffer } from '@wondermoney/shared/analytics'
import { useEffect, useRef, useState } from 'react'
import { AppState, type LayoutChangeEvent, type NativeScrollEvent, type NativeSyntheticEvent } from 'react-native'

import { captureAnalyticsEvent } from '@/lib/telemetry/analytics'
import { themeTokens } from '@/theme/tokens'

/** ScrollView mounts offscreen children. Only crossing the viewport changes render state. */
export function useCardViewport(nested = false) {
  const offset = useRef<number | null>(nested ? null : 0)
  const [containerTopVisible, setContainerTopVisible] = useState(false)
  const [inView, setInView] = useState(false)
  const viewport = useRef({ y: 0, height: 0 })
  const card = useRef<{ y: number; height: number } | null>(null)

  function update() {
    if (offset.current === null) return
    const { y, height } = viewport.current
    const parent = themeTokens.layout.screenPadding + offset.current
    if (nested) setContainerTopVisible(parent >= y && parent < y + height)
    if (!card.current) return
    const top = parent + card.current.y
    setInView(height > 0 && card.current.height > 0 && top < y + height && top + card.current.height > y)
  }

  return {
    inView,
    containerTopVisible,
    onContainerLayout({ nativeEvent }: LayoutChangeEvent) {
      offset.current = nativeEvent.layout.y
      update()
    },
    onLayout({ nativeEvent }: LayoutChangeEvent) {
      viewport.current.height = nativeEvent.layout.height
      update()
    },
    onScroll({ nativeEvent }: NativeSyntheticEvent<NativeScrollEvent>) {
      viewport.current.y = nativeEvent.contentOffset.y
      update()
    },
    onCardLayout({ nativeEvent }: LayoutChangeEvent) {
      card.current = nativeEvent.layout
      update()
    },
  }
}

export function useFirstAccountChoices(offer: FirstAccountOffer, visible: boolean, ready: boolean, inView: boolean) {
  const [exposure] = useState(() => firstAccountExposure(captureAnalyticsEvent))
  useEffect(() => {
    if (!visible) exposure.leave()
    if (!visible || !ready || !inView) return
    const show = () => {
      if (AppState.currentState === 'active') exposure.show(offer)
    }
    show()
    const subscription = AppState.addEventListener('change', show)
    return () => subscription.remove()
  }, [exposure, visible, ready, inView, offer])

  return (action: string) => {
    if (visible && ready && AppState.currentState === 'active') exposure.select(offer, action)
  }
}
