import * as SecureStore from 'expo-secure-store'

import type { PushCategory } from './push-contract'

/**
 * The app lock replaces the screen when iOS asks for permission. Keep the answer for that
 * visit even if the screen is unmounted, independently for each category.
 */
export type PushOfferPhase = 'offered' | 'saving' | 'enabled' | 'denied' | 'unavailable' | 'error' | 'dismissed'

type PushOffer = Readonly<{ phase: PushOfferPhase; visit: string }>

const current = new Map<PushCategory, PushOffer>()
const listeners = new Set<() => void>()

export function subscribeToPushOffer(listener: () => void): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

export function pushOfferPhase(category: PushCategory, visit: string): PushOfferPhase | null {
  const offer = current.get(category)
  return offer?.visit === visit ? offer.phase : null
}

export function setPushOffer(category: PushCategory, visit: string, phase: PushOfferPhase): void {
  current.set(category, { phase, visit })
  listeners.forEach((listener) => listener())
}

export const PUSH_OFFER_KEYS: Record<PushCategory, string> = {
  bankSyncAlerts: 'wondermoney.push-offer.bank-alerts',
  budgetAlerts: 'wondermoney.push-offer.budget-alerts',
  creditCardDueReminders: 'wondermoney.push-offer.card-reminders',
}

const claiming = new Set<PushCategory>()

/** Only show a card we can remember. Two screens can reach the same milestone together. */
export async function claimPushOffer(category: PushCategory, active: () => boolean): Promise<boolean> {
  if (claiming.has(category)) return false
  claiming.add(category)
  try {
    const key = PUSH_OFFER_KEYS[category]
    if (await SecureStore.getItemAsync(key) !== null || !active()) return false
    await SecureStore.setItemAsync(key, '1')
    return active()
  } catch {
    return false
  } finally {
    claiming.delete(category)
  }
}
