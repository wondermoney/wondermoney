import * as SecureStore from 'expo-secure-store'

/**
 * Two facts the signed-out screens need to pick where someone lands (#799).
 *
 * - The intro (`app/welcome.tsx`) was finished on this run of the app. The first-run journey
 *   after sign-up then opens on its account step instead of repeating welcome, goals and
 *   privacy. In memory only, as `sign-up-after-sign-out.ts`: an intro left behind by an app
 *   that was closed before signing up dies with it. It stays set for the rest of the run, so the
 *   journey keeps its shorter shape when it comes back from the manual-account screen.
 * - A person (not the demo) has signed in on this phone. Kept in SecureStore and read
 *   synchronously, so the welcome route can send them straight to sign-in without a flash of
 *   the intro.
 */

let introCompleted = false

export function markIntroCompleted(): void {
  introCompleted = true
}

/** Whether the intro was finished on this run; the first-run journey then skips what it covered. */
export function wasIntroCompleted(): boolean {
  return introCompleted
}

/** For tests: forget the intro. */
export function resetIntroCompleted(): void {
  introCompleted = false
}

const SIGNED_IN_BEFORE_KEY = 'wondermoney.auth.signedInBefore'

export function hasSignedInBefore(): boolean {
  try {
    return SecureStore.getItem(SIGNED_IN_BEFORE_KEY) === '1'
  } catch {
    return false
  }
}

export function rememberSignedIn(): void {
  if (hasSignedInBefore()) return
  try {
    void SecureStore.setItemAsync(SIGNED_IN_BEFORE_KEY, '1').catch(() => undefined)
  } catch {
    // No keychain (tests, a broken store): the intro shows again, which is harmless.
  }
}
