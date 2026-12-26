import * as SecureStore from 'expo-secure-store'

/**
 * Where the bank alerts offer is, on the screen it opened on. The marker below is written as soon as
 * the card shows, so a phone sees the offer once whatever the person does with it.
 *
 * The phase is kept outside the component because the app lock replaces the screen whenever the app
 * leaves the foreground, and iOS counts its own permission prompt as leaving: the answer to the
 * prompt arrives with the card unmounted, and has to be there when it returns.
 */
export type PushOfferPhase = 'offered' | 'saving' | 'enabled' | 'denied' | 'unavailable' | 'error' | 'dismissed'

type PushOffer = Readonly<{ phase: PushOfferPhase; visit: string }>

let current: PushOffer | null = null
const listeners = new Set<() => void>()

export function subscribeToPushOffer(listener: () => void): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

/** The offer's phase on `visit` (the route's key), or null when it was not made there. */
export function pushOfferPhase(visit: string): PushOfferPhase | null {
  return current?.visit === visit ? current.phase : null
}

export function setPushOffer(visit: string, phase: PushOfferPhase): void {
  current = { phase, visit }
  listeners.forEach((listener) => listener())
}

export const PUSH_OFFER_MADE_KEY = 'wondermoney.push-offer.bank-alerts'

/** Whether this phone has shown the offer. An unreadable store counts as yes: "Not now" is a promise. */
export async function wasPushOfferMade(): Promise<boolean> {
  try {
    return (await SecureStore.getItemAsync(PUSH_OFFER_MADE_KEY)) !== null
  } catch {
    return true
  }
}

export async function rememberPushOfferMade(): Promise<void> {
  try {
    await SecureStore.setItemAsync(PUSH_OFFER_MADE_KEY, '1')
  } catch {
    // The offer may come back after another bank connection, which is harmless.
  }
}
