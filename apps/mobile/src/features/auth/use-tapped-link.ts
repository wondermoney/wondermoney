import * as Linking from 'expo-linking'
import { useEffect, useEffectEvent, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Alert, Platform } from 'react-native'

import { useServerSwitch } from '@/components/providers/server-switch-provider'
import { bindTokenToServer, isFirstRefusal, type LinkSighting, linkToken } from '@/lib/auth/link-server'
import { parseRecoveryDeepLink } from '@/lib/auth/parse-recovery-deep-link'
import { wasHeard } from '@/lib/navigation/early-link'
import { hostOf } from '@/lib/server/server-connection'

/** One tap on an invite or password-reset link. Tapping the same address again is a new object. */
export type TappedLink = Readonly<{ url: string }>

/**
 * The invite or password-reset link that started the app or was tapped last, once it is known to
 * belong to the server in use; null while that is checked, and for one of another server. Expo's
 * `useLinkingURL` holds the address as a string, so a second tap on the same link changes nothing
 * there and is never seen.
 *
 * On Android the link that started the app may be a replay (`lib/auth/link-server.ts`), and
 * JavaScript can't tell one from a fresh tap. After a server change it is left alone, and the
 * person is told to tap it again: while the app is open, that is a tap the app hears. iOS hands
 * the app a link only when one is opened and keeps it in memory, so there it is always a tap.
 */
export function useTappedLink(): TappedLink | null {
  const server = useServerSwitch()?.apiBaseUrl ?? null
  const [link, setLink] = useState<TappedLink | null>(null)
  const { t } = useTranslation()
  const sayElsewhere = useEffectEvent((host: string) => {
    Alert.alert(t('auth.linkElsewhere.title'), t('auth.linkElsewhere.body', { host }))
  })

  useEffect(() => {
    let latest: TappedLink | null = null
    const receive = async (url: string, sighting: LinkSighting) => {
      const received: TappedLink = { url }
      latest = received
      const token = linkToken(url)
      if (token === null || server === null) {
        setLink(parseRecoveryDeepLink(url).type === 'expired' ? received : null)
        return
      }
      const verdict = await bindTokenToServer(token, server, sighting)
      if (latest !== received) return
      setLink(verdict === 'usable' ? received : null)
      if (verdict === 'other-server' && await isFirstRefusal(token) && latest === received) sayElsewhere(hostOf(server))
    }
    const subscription = Linking.addEventListener('url', ({ url }) => { void receive(url, 'tapped') })
    const held = Linking.getLinkingURL()
    if (held) void receive(held, Platform.OS === 'ios' || wasHeard(held) ? 'tapped' : 'replayable')
    return () => {
      latest = null
      subscription.remove()
    }
  }, [server])

  return link
}
