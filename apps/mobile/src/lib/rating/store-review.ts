import { Platform } from 'react-native'

/**
 * The system's own rating prompt, through `expo-store-review` (StoreKit on iOS, Play In-App Review
 * on Android).
 *
 * The module is loaded on first use, not on import: a build without it (an older dev client, the
 * web) then has no prompt instead of failing to start. `request` is only ever called after
 * `isAvailable`, because without the native prompt the package opens the store's page instead.
 */
export type StoreReviewPort = Readonly<{
  /** False in a TestFlight build, on a phone without the Play Store, and in a build without the module. */
  isAvailable: () => Promise<boolean>
  /** Asks the system for the prompt. It decides whether to show it, and nobody is told. */
  request: () => Promise<void>
}>

type StoreReviewModule = Readonly<{
  isAvailableAsync: () => Promise<boolean>
  requestReview: () => Promise<void>
}>

let loaded: StoreReviewModule | null | undefined

function storeReviewModule(): StoreReviewModule | null {
  if (Platform.OS !== 'ios' && Platform.OS !== 'android') return null
  if (loaded !== undefined) return loaded
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    loaded = require('expo-store-review') as StoreReviewModule
  } catch {
    loaded = null
  }
  return loaded
}

export const nativeStoreReview: StoreReviewPort = {
  isAvailable: async () => {
    try {
      return (await storeReviewModule()?.isAvailableAsync()) === true
    } catch {
      return false
    }
  },
  request: async () => {
    try {
      await storeReviewModule()?.requestReview()
    } catch {
      // The store could not take the request. There is nothing to tell the person, who did not ask.
    }
  },
}
