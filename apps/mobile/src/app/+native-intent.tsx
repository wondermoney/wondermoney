import { isBankConnectionReturnUrl, parseBankConnectionReturnUrl } from '@/features/banking/bank-connection-return'
import { parsePairingUrl } from '@/lib/auth/pairing'
import { parseInviteDeepLink } from '@/lib/auth/parse-invite-deep-link'
import { parseRecoveryDeepLink } from '@/lib/auth/parse-recovery-deep-link'
import { isNavigatorMounted, setEarlyLink, setStartLink } from '@/lib/navigation/early-link'

/**
 * Rewrites links the OS hands the app before Expo Router routes them. Every link
 * except the bank connection return, a pairing QR and a household invite passes through unchanged.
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
 * starts on sign-in instead, the signed-out screen that never redirects by itself.
 *
 * A link tapped while the app is still loading has no navigator to open it. It is kept, routed as
 * one that starts the app, and followed once the app is ready (`lib/navigation/early-link.ts`).
 */
export function redirectSystemPath({ path, initial }: { path: string; initial: boolean }): string | null {
  if (!initial && !isNavigatorMounted()) {
    setEarlyLink(earlyPath(path))
    return null
  }
  if (initial) setStartLink(path)
  return route(path, initial)
}

/** The app path of a link that came before the navigator; null when its own hook follows it. */
export function earlyPath(path: string): string | null {
  if (parseInviteDeepLink(path).type !== 'none' || parseRecoveryDeepLink(path).type !== 'none') return null
  // One leading slash, so no link can turn into another site's address (`//example.com`).
  return (route(path, true) ?? '').replace(/^[a-z][a-z0-9+.-]*:/i, '').replace(/^\/*/, '/')
}

function route(path: string, initial: boolean): string | null {
  if (isPairingUrl(path)) {
    const pairing = parsePairingUrl(path)
    if (!pairing) return '/sign-in'
    const query = new URLSearchParams({ pairCode: pairing.code, pairServer: pairing.server })
    return `/sign-in?${query.toString()}`
  }
  if (parseInviteDeepLink(path).type === 'invite') return initial ? '/sign-in' : null
  if (!isBankConnectionReturnUrl(path)) return path
  if (!initial) return null
  const connection = parseBankConnectionReturnUrl(path)
  return connection ? `/more/banking?justStarted=1&connection=${connection}` : '/more/banking?justStarted=1'
}

function isPairingUrl(path: string): boolean {
  try {
    return new URL(path).hostname === 'pair'
  } catch {
    return false
  }
}
