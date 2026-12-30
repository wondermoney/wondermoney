import { useEffect, useMemo, useRef, useState } from 'react'
import { AppState, type LayoutChangeEvent, type NativeScrollEvent, type NativeSyntheticEvent } from 'react-native'

import { themeTokens } from '@/theme/tokens'

import { captureAnalyticsEvent } from './analytics'

/** ScrollView mounts offscreen children. Only crossing the viewport changes render state. */
export function useCardViewport(display: unknown = true) {
  // Switching away and back still requires a new layout, even with the same account.
  const token = useMemo(() => ({ display }), [display])
  const [visible, setVisible] = useState<typeof token | null>(null)
  const viewport = useRef({ y: 0, height: 0 })
  const card = useRef<{ y: number; height: number; token: typeof token } | null>(null)

  function update() {
    if (!card.current) return
    const { y, height } = viewport.current
    const top = themeTokens.layout.screenPadding + card.current.y
    setVisible(height > 0 && card.current.height > 0 && top < y + height && top + card.current.height > y ? card.current.token : null)
  }

  return {
    inView: display != null && visible === token,
    onLayout({ nativeEvent }: LayoutChangeEvent) {
      viewport.current.height = nativeEvent.layout.height
      update()
    },
    onScroll({ nativeEvent }: NativeSyntheticEvent<NativeScrollEvent>) {
      viewport.current.y = nativeEvent.contentOffset.y
      update()
    },
    onCardLayout({ nativeEvent }: LayoutChangeEvent) {
      card.current = { ...nativeEvent.layout, token }
      update()
    },
  }
}

/** Display tokens distinguish successive notices without sending or storing their contents. */
export function useSetupImpression(
  nudge: 'waiting_bank_key_card' | 'empty_account_actions' | 'bank_setup_help',
  display: unknown,
  visible: boolean,
  recovery?: { current: boolean },
) {
  const seen = useRef<unknown>(null)
  useEffect(() => {
    if (!display || !visible || display === seen.current) return
    const show = () => {
      if (AppState.currentState !== 'active' || display === seen.current) return
      seen.current = display
      if (recovery) recovery.current = true
      captureAnalyticsEvent('in_app_nudge_interacted', { action: 'shown', nudge })
    }
    show()
    const subscription = AppState.addEventListener('change', show)
    return () => subscription.remove()
  }, [display, nudge, recovery, visible])
}
