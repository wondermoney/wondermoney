import { Platform, StatusBar, type StatusBarStyle } from 'react-native'

import { useSessionPreferences } from '@/components/providers/session-preferences-provider'

/** Dark icons on the light theme, light icons on the dark theme. */
export const statusBarStyleFor = (theme: 'light' | 'dark'): StatusBarStyle =>
  theme === 'dark' ? 'light-content' : 'dark-content'

/** The status bar style for the app's resolved theme: the in-app Appearance choice, or the device's on "System". */
export function useStatusBarStyle(): StatusBarStyle {
  return statusBarStyleFor(useSessionPreferences().resolvedTheme)
}

/**
 * The status bar icons, set from the app's resolved theme. Android's theme has no
 * light-status-bar flag, so without this its icons stay white and vanish on the light
 * background (#875). Mounted once at the root; Android modals copy the activity's appearance,
 * so they need no status bar of their own. On iOS this reaches modals and what shows before the
 * navigator: a native screen decides for itself, see `screenStatusBarStyle`.
 */
export function AppStatusBar() {
  return <StatusBar animated barStyle={useStatusBarStyle()} />
}

/**
 * The `statusBarStyle` of a native screen. On iOS each one sets the status bar, whatever
 * `StatusBar` says, and without this follows the device rather than the app's theme (#2534).
 * Nested screens take the root stack's. Android keeps to `StatusBar`.
 */
export const screenStatusBarStyle = (theme: 'light' | 'dark'): 'light' | 'dark' | undefined =>
  Platform.OS === 'ios' ? (theme === 'dark' ? 'light' : 'dark') : undefined
