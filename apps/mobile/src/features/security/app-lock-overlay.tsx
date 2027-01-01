import { type ReactNode, useEffect, useState } from 'react'
import { AppState, BackHandler, Modal, Platform, StatusBar, StyleSheet, useColorScheme, View } from 'react-native'
import { RCTOverKeyboardView } from 'react-native-keyboard-controller'
import { FullWindowOverlay } from 'react-native-screens'

import { statusBarStyleFor } from '@/components/shell/app-status-bar'
import { useAlertOpen } from '@/lib/security/guard-alerts'
import { usePalette } from '@/theme/use-palette'

/**
 * Puts the lock screen above everything the app has open, the system's own sheets included.
 *
 * - iOS: a view on top of the app's window, above the sheets presented in it (ours, and the share
 *   sheet, the file picker and the browser). An alert has a window of its own, above that one, and
 *   gets a cover there.
 * - Android: a dialog, above every dialog that is open already (ours, an alert, the date picker).
 *   What the system opens as a screen of its own is on top of the app, and hides it, by itself.
 */
export function AppLockOverlay({ children }: { children: ReactNode }) {
  const alertOpen = useAlertOpen()
  if (Platform.OS === 'android') return <DialogCover alertOpen={alertOpen}>{children}</DialogCover>
  const screen = <FullWindowOverlay><View style={styles.fill}>{children}</View></FullWindowOverlay>
  return (
    <>
      {screen}
      {/* An overlay goes on the window its parent is in, and without one on the window in front, the
          alert's. What is inside an `RCTOverKeyboardView` that doesn't show is in no window. */}
      {alertOpen ? <RCTOverKeyboardView visible={false}>{screen}</RCTOverKeyboardView> : null}
    </>
  )
}

function DialogCover({ alertOpen, children }: { alertOpen: boolean; children: ReactNode }) {
  const palette = usePalette()
  const barStyle = statusBarStyleFor(useColorScheme() === 'dark' ? 'dark' : 'light')
  const [raised, setRaised] = useState(0)
  // An alert asked for just as the app went away comes up when it is back, above this dialog.
  useEffect(() => {
    if (!alertOpen) return
    const subscription = AppState.addEventListener('change', (state) => { if (state === 'active') setRaised((times) => times + 1) })
    return () => subscription.remove()
  }, [alertOpen])
  return (
    <Modal
      animationType="none"
      backdropColor={palette.background}
      key={raised}
      navigationBarTranslucent
      // Back leaves the app, as it does on its first screen, and never reaches the page.
      onRequestClose={() => BackHandler.exitApp()}
      // A new dialog has white icons, which don't show on the light background.
      onShow={() => StatusBar.setBarStyle(barStyle)}
      statusBarTranslucent
      visible
    >
      {children}
    </Modal>
  )
}

const styles = StyleSheet.create({ fill: { flex: 1 } })
