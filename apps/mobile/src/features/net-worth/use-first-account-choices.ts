import { firstAccountExposure, type FirstAccountOffer } from '@wondermoney/shared/analytics'
import { useEffect, useState } from 'react'
import { AppState } from 'react-native'

import { captureAnalyticsEvent } from '@/lib/telemetry/analytics'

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
