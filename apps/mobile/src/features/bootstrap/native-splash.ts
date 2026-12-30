import * as SplashScreen from 'expo-splash-screen'
import { useEffect } from 'react'

/** Uncovers the app. The native splash ignores every call after the first. */
export function hideNativeSplash(): void {
  void SplashScreen.hideAsync()
}

/**
 * For whatever ends the start: the first screen, or the error that stands in its place. The native
 * splash stays up until one of them is on screen, so nobody sees the steps in between.
 */
export function useHideNativeSplash(ready = true): void {
  useEffect(() => {
    if (ready) hideNativeSplash()
  }, [ready])
}
