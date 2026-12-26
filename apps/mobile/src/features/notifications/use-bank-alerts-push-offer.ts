import { useRoute } from 'expo-router'
import { useEffect, useSyncExternalStore } from 'react'

import { useProfileDemoFlag } from '@/features/navigation/demo-banner'
import { expoPushDevice, type PushDevicePort } from '@/lib/push/push-device'
import { useConfirmedFeature } from '@/lib/server/use-instance'

import { pushOfferPhase, rememberPushOfferMade, setPushOffer, subscribeToPushOffer, wasPushOfferMade, type PushOfferPhase } from './bank-alerts-push-offer-store'
import { usePushPreferences, useTogglePushCategory } from './use-push-notifications'

/** Whether to make the offer on this phone: never made here, and permission not refused. Never prompts. */
async function canOffer(device: Pick<PushDevicePort, 'getPermission' | 'platform'>): Promise<boolean> {
  if (!device.platform || await wasPushOfferMade()) return false
  try {
    return (await device.getPermission()) !== 'denied'
  } catch {
    return false
  }
}

export type BankAlertsPushOffer = Readonly<{
  phase: Exclude<PushOfferPhase, 'dismissed'>
  turnOn: () => Promise<void>
  dismiss: () => void
}>

/**
 * The one-time offer of bank connection alerts as push, for the screen a new connection lands on.
 * Null while there is nothing to show: a server without push, the demo account, any push category
 * already on (turning this phone on would bring those along too), permission refused, or the offer
 * already made on this phone. A failed read shows nothing either; the settings have the same switch.
 */
export function useBankAlertsPushOffer(): BankAlertsPushOffer | null {
  const visit = useRoute().key
  const phase = useSyncExternalStore(subscribeToPushOffer, () => pushOfferPhase(visit))
  const pushOn = useConfirmedFeature((features) => features.push)
  const ownAccount = useProfileDemoFlag() === false
  const { data: preferences } = usePushPreferences(pushOn && ownAccount)
  const toggle = useTogglePushCategory()

  const anyOn = preferences !== undefined && Object.values(preferences).some(Boolean)
  const undecided = pushOn && ownAccount && preferences !== undefined && !anyOn && phase === null
  useEffect(() => {
    if (!undecided) return
    let active = true
    void canOffer(expoPushDevice).then((offer) => {
      if (!active || !offer) return
      setPushOffer(visit, 'offered')
      void rememberPushOfferMade()
    })
    return () => { active = false }
  }, [undecided, visit])

  if (phase === null || phase === 'dismissed') return null
  // The switch can also change in the notification settings the card links to.
  if (phase === 'enabled' ? preferences?.bankSyncAlerts !== true : phase !== 'saving' && anyOn) return null

  return {
    phase,
    dismiss: () => setPushOffer(visit, 'dismissed'),
    turnOn: async () => {
      if (pushOfferPhase(visit) === 'saving') return
      setPushOffer(visit, 'saving')
      try {
        const result = await toggle.mutateAsync({ category: 'bankSyncAlerts', next: true })
        setPushOffer(visit, result.status === 'disabled' ? 'offered' : result.status)
      } catch {
        setPushOffer(visit, 'error')
      }
    },
  }
}
