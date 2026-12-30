import { useIsFocused, useRoute } from 'expo-router'
import { useEffect, useSyncExternalStore } from 'react'

import { useProfileDemoFlag } from '@/features/navigation/demo-banner'
import { useOnboardingBootstrap } from '@/features/onboarding/use-onboarding-bootstrap'
import { expoPushDevice } from '@/lib/push/push-device'
import { useConfirmedFeature } from '@/lib/server/use-instance'
import { captureAnalyticsEvent } from '@/lib/telemetry/analytics'

import type { PushCategory } from './push-contract'
import { claimPushOffer, pushOfferPhase, setPushOffer, subscribeToPushOffer } from './push-offer-store'
import { usePushPreferences, useTogglePushCategory } from './use-push-notifications'

/** The caller supplies the milestone. Only an explicit tap may ask the OS for permission. */
export function usePushOffer(category: PushCategory, contextKey = '') {
  const visit = `${useRoute().key}:${contextKey}`
  const focused = useIsFocused()
  const phase = useSyncExternalStore(subscribeToPushOffer, () => pushOfferPhase(category, visit))
  const pushOn = useConfirmedFeature((features) => features.push)
  const ownAccount = useProfileDemoFlag() === false
  const onboarding = useOnboardingBootstrap().data?.onboarding
  const eligible = focused && pushOn && ownAccount && !!onboarding && (!onboarding.required || onboarding.completed)
  const { data: preferences, isError, isFetching } = usePushPreferences(eligible)
  const toggle = useTogglePushCategory()

  // Keep the original bank offer for phones starting from scratch. Budget and card offers
  // are independent, even when the person has already opted into another category.
  const alreadyOn = preferences && (category === 'bankSyncAlerts' ? Object.values(preferences).some(Boolean) : preferences[category])
  const undecided = eligible && !isError && !isFetching && alreadyOn === false && phase === null
  useEffect(() => {
    if (!undecided || !expoPushDevice.platform) return
    let active = true
    const check = async () => {
      const permission = await expoPushDevice.getPermission().catch(() => 'denied')
      if (!active || permission === 'denied') return
      if (!await claimPushOffer(category, () => active) || !active) return
      setPushOffer(category, visit, 'offered')
      captureAnalyticsEvent('push_offer_shown', { category })
    }
    void check()
    return () => { active = false }
  }, [category, undecided, visit])

  if (!eligible || phase === null || phase === 'dismissed') return null
  // The switch can also change in the notification settings the card links to.
  if (phase === 'enabled' ? !preferences?.[category] : phase !== 'saving' && alreadyOn !== false) return null

  return {
    phase,
    dismiss: () => setPushOffer(category, visit, 'dismissed'),
    turnOn: async () => {
      if (pushOfferPhase(category, visit) === 'saving') return
      setPushOffer(category, visit, 'saving')
      try {
        const result = await toggle.mutateAsync({ category, next: true })
        setPushOffer(category, visit, result.status === 'disabled' ? 'offered' : result.status)
      } catch {
        setPushOffer(category, visit, 'error')
      }
    },
  }
}
