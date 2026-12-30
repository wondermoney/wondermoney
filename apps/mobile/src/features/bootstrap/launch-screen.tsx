import { useEffect, useState } from 'react'
import { ActivityIndicator, Image, Platform, StyleSheet, useColorScheme, View } from 'react-native'

import { themeTokens } from '@/theme/tokens'

import { hideNativeSplash } from './native-splash'

/** How long the start may take before it says that something is happening. */
export const LAUNCH_SPINNER_DELAY_MS = 2500

/**
 * The native splash, drawn by the app: the same logo at the same size on the same background
 * (`expo-splash-screen` in app.config.ts), so going from one to the other shows nothing. It stands
 * wherever the app waits before its first screen, on a cold start and after signing in. A wait
 * longer than usual uncovers it with a spinner.
 */
export function LaunchScreen({ label }: { label: string }) {
  const dark = useColorScheme() === 'dark'
  const palette = themeTokens.colors[dark ? 'dark' : 'light']
  const [slow, setSlow] = useState(false)

  useEffect(() => {
    const timer = setTimeout(() => {
      setSlow(true)
      hideNativeSplash()
    }, LAUNCH_SPINNER_DELAY_MS)
    return () => clearTimeout(timer)
  }, [])

  return (
    <View
      accessible
      accessibilityLabel={label}
      accessibilityRole="progressbar"
      style={[styles.screen, { backgroundColor: palette.background }]}
      testID="launch-screen"
    >
      <Image
        accessible={false}
        fadeDuration={0}
        resizeMode="contain"
        source={dark ? require('@/assets/images/wondermoney-logo-dark.png') : require('@/assets/images/wondermoney-logo.png')}
        style={styles.logo}
      />
      {slow ? <ActivityIndicator color={palette.mutedForeground} style={styles.spinner} /> : null}
    </View>
  )
}

// `imageWidth` in app.config.ts; the wordmark is 2884 by 1059.
const LOGO_WIDTH = Platform.OS === 'android' ? 170 : 240

const styles = StyleSheet.create({
  screen: { ...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center' },
  logo: { width: LOGO_WIDTH, height: LOGO_WIDTH * (1059 / 2884) },
  // Out of the flow, so its arrival doesn't move the logo.
  spinner: { position: 'absolute', bottom: '25%' },
})
