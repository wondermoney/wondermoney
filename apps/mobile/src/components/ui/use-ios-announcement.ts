import { useEffect } from 'react'
import { AccessibilityInfo, Platform } from 'react-native'

/**
 * Reads `message` out with VoiceOver, once each time it changes to something.
 * iOS has no live regions; on Android `accessibilityLiveRegion` on the text itself does this.
 */
export function useIosAnnouncement(message: string | null) {
  useEffect(() => {
    if (message && Platform.OS === 'ios') AccessibilityInfo.announceForAccessibility(message)
  }, [message])
}
