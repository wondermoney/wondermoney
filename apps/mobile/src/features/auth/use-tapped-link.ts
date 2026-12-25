import * as Linking from 'expo-linking'
import { useEffect, useState } from 'react'

/** One tap on a link. Tapping the same address again is a new object. */
export type TappedLink = Readonly<{ url: string }>

/**
 * The link that started the app or was tapped last. Expo's `useLinkingURL` holds the address as a
 * string, so a second tap on the same link changes nothing there and is never seen.
 */
export function useTappedLink(): TappedLink | null {
  const [link, setLink] = useState<TappedLink | null>(() => {
    const url = Linking.getLinkingURL()
    return url ? { url } : null
  })
  useEffect(() => {
    const subscription = Linking.addEventListener('url', ({ url }) => setLink({ url }))
    return () => subscription.remove()
  }, [])
  return link
}
