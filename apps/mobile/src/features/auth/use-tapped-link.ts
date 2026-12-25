import * as Linking from 'expo-linking'
import { useEffect, useState } from 'react'

import { useServerSwitch } from '@/components/providers/server-switch-provider'
import { bindTokenToServer, type LinkSighting, linkToken } from '@/lib/auth/link-server'
import { parseRecoveryDeepLink } from '@/lib/auth/parse-recovery-deep-link'
import { wasHeard } from '@/lib/navigation/early-link'

/** One tap on an invite or password-reset link. Tapping the same address again is a new object. */
export type TappedLink = Readonly<{ url: string }>

/**
 * The invite or password-reset link that started the app or was tapped last, once it is known to
 * belong to the server in use; null while that is checked, and for one of another server. Expo's
 * `useLinkingURL` holds the address as a string, so a second tap on the same link changes nothing
 * there and is never seen.
 *
 * On Android the link that started the app may be a replay (`lib/auth/link-server.ts`), and
 * JavaScript can't tell one from a fresh tap. After a server change it is left alone: tapped
 * again while the app is open, it is a tap the app hears.
 */
export function useTappedLink(): TappedLink | null {
  const server = useServerSwitch()?.apiBaseUrl ?? null
  const [link, setLink] = useState<TappedLink | null>(null)

  useEffect(() => {
    let latest: TappedLink | null = null
    const receive = async (url: string, sighting: LinkSighting) => {
      const received: TappedLink = { url }
      latest = received
      const token = linkToken(url)
      const usable = token === null
        ? parseRecoveryDeepLink(url).type === 'expired'
        : server !== null && await bindTokenToServer(token, server, sighting)
      if (latest === received) setLink(usable ? received : null)
    }
    const subscription = Linking.addEventListener('url', ({ url }) => { void receive(url, 'tapped') })
    const held = Linking.getLinkingURL()
    if (held) void receive(held, wasHeard(held) ? 'tapped' : 'replayable')
    return () => {
      latest = null
      subscription.remove()
    }
  }, [server])

  return link
}
