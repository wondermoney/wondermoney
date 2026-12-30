import { useEffect, useRef, useState } from 'react'
import { Animated, StyleSheet } from 'react-native'

import { LaunchScreen } from '@/features/bootstrap/launch-screen'

const SHOW_MS = 120
const HIDE_MS = 200

/** The launch screen over the navigator, faded so a change of screens under it never shows. */
export function LaunchCover({ label, visible }: { label: string; visible: boolean }) {
  // On the first mount it stands under the native splash, so the first screen fades in from it.
  const [opacity] = useState(() => new Animated.Value(1))
  const [mounted, setMounted] = useState(true)
  if (visible && !mounted) setMounted(true)
  const latest = useRef(visible)

  useEffect(() => {
    latest.current = visible
    const animation = Animated.timing(opacity, { duration: visible ? SHOW_MS : HIDE_MS, toValue: visible ? 1 : 0, useNativeDriver: true })
    animation.start(({ finished }) => { if (finished && !latest.current) setMounted(false) })
    return () => animation.stop()
  }, [opacity, visible])

  if (!mounted) return null
  return (
    <Animated.View
      accessibilityElementsHidden={!visible}
      importantForAccessibility={visible ? 'auto' : 'no-hide-descendants'}
      style={[StyleSheet.absoluteFill, { opacity, pointerEvents: visible ? 'auto' : 'none' }]}
    >
      <LaunchScreen label={label} />
    </Animated.View>
  )
}
