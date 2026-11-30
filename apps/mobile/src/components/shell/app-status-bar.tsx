import { StatusBar, type StatusBarStyle } from 'react-native'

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
 * so they need no status bar of their own.
 */
export function AppStatusBar() {
  return <StatusBar animated barStyle={useStatusBarStyle()} />
}
