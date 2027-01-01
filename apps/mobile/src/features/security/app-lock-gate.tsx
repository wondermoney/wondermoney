import { type ReactNode, useCallback, useEffect, useLayoutEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Keyboard, StyleSheet, View } from 'react-native'

import { useAppLock } from '@/components/providers/app-lock-provider'
import { LockCoverContext } from '@/components/ui/modal'
import { coverApp, pageGone, runWaiting } from '@/lib/security/app-cover'
import { usePalette } from '@/theme/use-palette'

import { AppLockOverlay } from './app-lock-overlay'
import { AppLockScreen } from './app-lock-screen'

/**
 * Runs inside the (app) authenticated layout, alongside OnboardingGate, and around the onboarding
 * screens, which stand outside (app). Unlike OnboardingGate (which redirects), this one blocks in place — a route change must not be able to bypass the lock.
 * Renders nothing while the persisted preference is still loading, to avoid a flash of
 * unprotected content before the app even knows whether it should be locked.
 *
 * Until the first unlock no page is mounted, so nothing is drawn or read. After that a page stays
 * open while the app is locked, with what was typed in it, and is covered in the same render that
 * used to remove it:
 * - the page by a plain view here,
 * - each open sheet, menu and window by a lock screen of its own (`components/ui/modal.tsx`),
 * - everything, the system's sheets and alerts too, by `AppLockOverlay`.
 * Alerts, links and notifications wait for the unlock, and queries pause (`lib/security/app-cover.ts`).
 * Signing out, a second-factor demand or an ended session unmounts this gate and the page with it.
 */
export function AppLockGate({ children }: { children: ReactNode }) {
  const { isLoaded, enabled, locked, unlock } = useAppLock()
  const { t } = useTranslation()
  const [pending, setPending] = useState(false)
  const [failed, setFailed] = useState(false)

  const attemptUnlock = useCallback(async () => {
    setPending(true)
    setFailed(false)
    try {
      const success = await unlock(t('appLock.promptMessage'))
      if (!success) setFailed(true)
    } catch {
      setFailed(true)
    } finally {
      setPending(false)
    }
  }, [t, unlock])

  const palette = usePalette()
  const closed = !isLoaded || (enabled && locked)
  // Whether the app was unlocked since this gate came up, so there is a page to keep.
  const [opened, setOpened] = useState(false)
  if (!closed && !opened) setOpened(true)
  const covered = closed && opened

  // Before the next one: on the way out it has to see that the app is still covered.
  useLayoutEffect(() => pageGone, [])
  useLayoutEffect(() => {
    if (!covered) return
    // The keyboard has a window of its own, above the cover.
    Keyboard.dismiss()
    return coverApp()
  }, [covered])
  useEffect(() => { if (!covered) runWaiting() }, [covered])

  if (!isLoaded) return null
  const screen = <AppLockScreen pending={pending} failed={failed} onUnlock={attemptUnlock} />
  if (closed && !opened) return screen
  return (
    <LockCoverContext value={covered ? screen : null}>
      <View
        accessibilityElementsHidden={covered}
        collapsable={false}
        importantForAccessibility={covered ? 'no-hide-descendants' : 'auto'}
        style={[styles.page, { pointerEvents: covered ? 'none' : 'auto' }]}
      >
        {children}
      </View>
      {covered ? <View style={[StyleSheet.absoluteFill, { backgroundColor: palette.background }]} testID="app-lock-cover" /> : null}
      <AppLockOverlay>{covered ? screen : null}</AppLockOverlay>
    </LockCoverContext>
  )
}

const styles = StyleSheet.create({ page: { flex: 1 } })
