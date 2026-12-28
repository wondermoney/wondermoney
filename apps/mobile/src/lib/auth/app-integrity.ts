import { requireOptionalNativeModule } from 'expo'
import { Platform } from 'react-native'

/**
 * Platform attestation for sign-up, through Expo's `@expo/app-integrity`
 * (https://docs.expo.dev/versions/v58.0.0/sdk/app-integrity/): Apple App Attest on iOS, Google
 * Play Integrity standard requests on Android. The API checks what it produces
 * (`services/auth/signup-guard.ts` there) in place of the reCAPTCHA a browser runs.
 *
 * The module is loaded on first use, not on import: a build without it (Expo Go, an older dev
 * client, the web) then reports attestation as unavailable and signs up without it, which the
 * server accepts until it requires attestation. The native half is looked up first, because Metro
 * reports an error thrown while a module loads as fatal, past any `catch` here.
 */

export type AppIntegrityPort =
  | Readonly<{
      platform: 'ios'
      isSupported: () => boolean
      generateKey: () => Promise<string>
      /** The attestation object for `SHA-256(clientData)`, base64; the module hashes the string itself. */
      attestKey: (keyId: string, clientData: string) => Promise<string>
    }>
  | Readonly<{
      platform: 'android'
      prepareProvider: (cloudProjectNumber: string) => Promise<void>
      /** A Play Integrity token over `requestHash`. */
      requestToken: (requestHash: string) => Promise<string>
    }>

type AppIntegrityModule = Readonly<{
  isSupported?: boolean
  generateKeyAsync: () => Promise<string>
  attestKeyAsync: (keyId: string, challenge: string) => Promise<string>
  prepareIntegrityTokenProviderAsync: (cloudProjectNumber: string) => Promise<void>
  requestIntegrityCheckAsync: (requestHash: string) => Promise<string>
}>

let loaded: AppIntegrityModule | null | undefined

function integrityModule(): AppIntegrityModule | null {
  if (loaded !== undefined) return loaded
  try {
    loaded = requireOptionalNativeModule('ExpoAppIntegrity')
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      ? require('@expo/app-integrity') as AppIntegrityModule
      : null
  } catch {
    loaded = null
  }
  return loaded
}

function requireModule(): AppIntegrityModule {
  const module = integrityModule()
  if (!module) throw new Error('AppIntegrityUnavailable')
  return module
}

/** This device's attestation, or null on a platform or build without it. */
export function nativeAppIntegrity(): AppIntegrityPort | null {
  if (Platform.OS === 'ios') {
    return {
      platform: 'ios',
      isSupported: () => {
        try {
          return integrityModule()?.isSupported === true
        } catch {
          return false
        }
      },
      generateKey: () => requireModule().generateKeyAsync(),
      attestKey: (keyId, clientData) => requireModule().attestKeyAsync(keyId, clientData),
    }
  }
  if (Platform.OS === 'android') {
    return {
      platform: 'android',
      prepareProvider: (cloudProjectNumber) => requireModule().prepareIntegrityTokenProviderAsync(cloudProjectNumber),
      requestToken: (requestHash) => requireModule().requestIntegrityCheckAsync(requestHash),
    }
  }
  return null
}
