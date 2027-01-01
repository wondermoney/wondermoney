import { type ReactNode, useEffect, useState } from 'react'
import { AppState, BackHandler, Modal, Platform, StatusBar, StyleSheet, useColorScheme, View } from 'react-native'
import { RCTOverKeyboardView } from 'react-native-keyboard-controller'
import { FullWindowOverlay } from 'react-native-screens'

import { statusBarStyleFor } from '@/components/shell/app-status-bar'
import { useOpenAlerts } from '@/lib/security/guard-alerts'
import { usePalette } from '@/theme/use-palette'

/**
 * Puts the lock screen (`children`, null while the app is open) above everything the app has open,
 * the system's own sheets included.
 *
 * - iOS: a view on top of the app's window, above the sheets presented in it (ours, and the share
 *   sheet, the file picker and the browser). An alert has a window of its own, above that one, and
 *   gets a cover there.
 * - Android: a dialog, above every dialog that is open already (ours, an alert, the date picker).
 *   What the system opens as a screen of its own is on top of the app, and hides it, by itself.
 */
export function AppLockOverlay({ children }: { children: ReactNode }) {
  const alerts = useOpenAlerts()
  if (Platform.OS !== 'android') return <WindowCover alerts={alerts}>{children}</WindowCover>
  return children === null ? null : <DialogCover alertOpen={alerts > 0}>{children}</DialogCover>
}

/** Counts the times the app came back to the foreground while `when` holds. */
function useTimesBack(when: boolean): number {
  const [times, setTimes] = useState(0)
  useEffect(() => {
    if (!when) return
    const subscription = AppState.addEventListener('change', (state) => { if (state === 'active') setTimes((current) => current + 1) })
    return () => subscription.remove()
  }, [when])
  return times
}

/**
 * An overlay goes on the window its parent is in, and without one on the window in front, the
 * alert's. What is inside an `RCTOverKeyboardView` that doesn't show is in no window.
 *
 * There is no window in front once the app is in the background, which may come before the cover is
 * drawn. So an alert gets an overlay as it opens, empty until the app locks. That one may have come up
 * before the alert's window did, so a second goes up as the app locks. All of them go up again when
 * the app is back, above whatever came up since.
 *
 * VoiceOver is held in one of them only: the last over an alert, or else the one on the app's window.
 */
function WindowCover({ alerts, children }: { alerts: number; children: ReactNode }) {
  const locked = children !== null
  const back = useTimesBack(locked)
  const overlay = (name: string, readable: boolean) => (
    <FullWindowOverlay key={`${name}-${back}`} unstable_accessibilityContainerViewIsModal={locked && readable}>
      {locked ? <View accessibilityElementsHidden={!readable} style={styles.fill}>{children}</View> : null}
    </FullWindowOverlay>
  )
  return (
    <>
      {locked ? overlay('app', alerts === 0) : null}
      {alerts > 0 ? (
        <RCTOverKeyboardView key={`alerts-${alerts}`} visible={false}>
          {overlay('ready', false)}
          {locked ? overlay('locked', true) : null}
        </RCTOverKeyboardView>
      ) : null}
    </>
  )
}

function DialogCover({ alertOpen, children }: { alertOpen: boolean; children: ReactNode }) {
  const palette = usePalette()
  const barStyle = statusBarStyleFor(useColorScheme() === 'dark' ? 'dark' : 'light')
  // An alert asked for just as the app went away comes up when it is back, above this dialog.
  const back = useTimesBack(alertOpen)
  return (
    <Modal
      animationType="none"
      backdropColor={palette.background}
      key={back}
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
