import { isBankConnectionReturnUrl, parseBankConnectionReturnUrl } from '@/features/banking/bank-connection-return'
import { parsePairingUrl } from '@/lib/auth/pairing'
import { parseInviteDeepLink } from '@/lib/auth/parse-invite-deep-link'
import { parseRecoveryDeepLink } from '@/lib/auth/parse-recovery-deep-link'
import { holdLink, isNavigatorMounted, isSignedOut, setEarlyLink, setHeardLink, setStartLink, SIGNED_OUT_SCREENS } from '@/lib/navigation/early-link'
import { isAppCovered } from '@/lib/security/app-cover'

/**
 * Rewrites links the OS hands the app before Expo Router routes them. Every link
 * except the bank connection return, the end of a single sign-on, a pairing QR, a household invite
 * and a password reset passes through unchanged.
 *
 * The bank connection return (`wondermoney://more/banking?enableBankingConnection=…`)
 * normally ends the auth session that opened bank consent, and that session's
 * handler navigates. On Android the same link also arrives here while the app is
 * running, so it is dropped to avoid a second navigation. When it starts the app
 * (the process was gone by the time consent finished), there is no session, so
 * it opens the connections list with the outcome.
 *
 * A pairing QR (`wondermoney://pair?server=…&code=…`) opens the sign-in screen with the
 * code, which exchanges it there. A malformed pair link still lands on sign-in rather than
 * an unmatched route, so the person sees the sign-in form instead of a dead end.
 *
 * A household invite (`wondermoney://join?token=…`) has no page of its own: `useInviteDeepLink`
 * reads the link and opens sign-up or the join screen. Routing it here as well showed "Unmatched
 * Route", which stands outside the app's layout, so on a cold start that hook never ran. The app
 * starts on sign-in instead, a signed-out screen that stays put until the hook moves on. A
 * password reset has a page, but `useRecoveryDeepLink` opens it the same way, once it knows the
 * link belongs to the server in use; routed here its token would be in the navigation state.
 *
 * A single sign-on ends on `wondermoney:///auth/complete?cookie=…`, which the browser session it
 * started reads. Android announces it here too: routed, it left "Page not found" under the sign-in
 * and put the session in the navigation state. It is no page, so it never reaches the router.
 *
 * A link tapped while the app is still loading has no navigator to open it. It is kept, routed as
 * one that starts the app, and followed once the app is ready (`lib/navigation/early-link.ts`).
 *
 * A page link tapped while someone is on the signed-out screens is dropped. The guards refuse the
 * page anyway, and routing it replaced the screens, a half-filled sign-up form included.
 *
 * A page link tapped while the app is locked is kept until the unlock: routed, its page would open
 * and load under the lock screen (`features/root/use-early-link.ts`).
 */
export function redirectSystemPath({ path, initial }: { path: string; initial: boolean }): string | null {
  if (isSsoEnd(path)) return initial ? '/sign-in' : null
  if (!initial) setHeardLink(path)
  if (!initial && !isNavigatorMounted()) {
    setEarlyLink(earlyPath(path))
    return null
  }
  if (initial) setStartLink(path)
  const target = route(path, initial)
  if (!initial && isSignedOut() && target !== null && !isSignedOutScreen(target)) return null
  if (!initial && isAppCovered()) {
    holdLink(target === null ? null : appPath(target))
    return null
  }
  return target
}

function isSignedOutScreen(target: string): boolean {
  return SIGNED_OUT_SCREENS.includes(appPath(target).split(/[/?#]/)[1])
}

/** The app path of a link that came before the navigator; null when it is no page or its own hook follows it. */
export function earlyPath(path: string): string | null {
  if (isSsoEnd(path)) return null
  if (parseInviteDeepLink(path).type !== 'none' || parseRecoveryDeepLink(path).type !== 'none') return null
  return appPath(route(path, true) ?? '')
}

/** One leading slash, so no link can turn into another site's address (`//example.com`). */
function appPath(target: string): string {
  return target.replace(/^[a-z][a-z0-9+.-]*:/i, '').replace(/^\/*/, '/')
}

function route(path: string, initial: boolean): string | null {
  if (isPairingUrl(path)) {
    const pairing = parsePairingUrl(path)
    if (!pairing) return '/sign-in'
    const query = new URLSearchParams({ pairCode: pairing.code, pairServer: pairing.server })
    return `/sign-in?${query.toString()}`
  }
  if (parseInviteDeepLink(path).type !== 'none' || parseRecoveryDeepLink(path).type !== 'none') return initial ? '/sign-in' : null
  if (!isBankConnectionReturnUrl(path)) return path
  if (!initial) return null
  const connection = parseBankConnectionReturnUrl(path)
  return connection ? `/more/banking?justStarted=1&connection=${connection}` : '/more/banking?justStarted=1'
}

/** Expo writes the address with an empty host (`wondermoney:///auth/complete`), so both forms count. */
function isSsoEnd(path: string): boolean {
  return /^(?:[a-z][a-z0-9+.-]*:)?\/*auth\/complete(?:[/?#]|$)/i.test(path)
}

function isPairingUrl(path: string): boolean {
  try {
    return new URL(path).hostname === 'pair'
  } catch {
    return false
  }
}
