import { Stack, usePathname } from 'expo-router'
import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { StyleSheet, View } from 'react-native'

import { useOptionalAppLock } from '@/components/providers/app-lock-provider'
import { type ProductRouteState, useProductRuntime } from '@/components/providers/product-runtime-provider'
import { useSessionPreferences } from '@/components/providers/session-preferences-provider'
import { screenStatusBarStyle } from '@/components/shell/app-status-bar'
import { useInviteDeepLink } from '@/features/auth/use-invite-deep-link'
import { useRecoveryDeepLink } from '@/features/auth/use-recovery-deep-link'
import { LaunchScreen } from '@/features/bootstrap/launch-screen'
import { useHideNativeSplash } from '@/features/bootstrap/native-splash'
import { StartupErrorScreen } from '@/features/bootstrap/startup-error-screen'
import { useFeatureScreenAnalytics } from '@/features/navigation/screen-analytics'
import { useOnboardingGoalsUpload } from '@/features/onboarding/use-onboarding-goals'
import { useTelemetryPreferences } from '@/features/preferences/use-telemetry-preferences'

import { FirstScreenContext } from './first-screen'
import { LaunchCover } from './launch-cover'
import { useEarlyLink } from './use-early-link'
import { useEmailLinkAnalytics } from './use-email-link-analytics'

/**
 * The longest the cover waits for a first screen. A slow answer about onboarding must not keep
 * anyone from the app, whose own pages load and fail on their own.
 */
export const FIRST_SCREEN_LIMIT_MS = 6000

/**
 * Mounts the navigator only once the app knows whether someone is signed in. The guards redirect
 * away from a screen they don't allow, for good: with all of them closed while the account check
 * of a cold start runs, the page of the link that started the app was dropped for Home. After
 * that first answer the navigator stays mounted, through signing in and out, and the guards keep the
 * last answer while the account check of a sign-in runs: with all of them closed the stack falls
 * back on the page for unknown links and stays there. A server that can't be reached is no answer:
 * the start waits for a retry, and the link with it.
 */
export function RootRouter() {
  const { t } = useTranslation()
  // Above the guards: the switches and the identity must apply before onboarding, which is outside `(app)`.
  useTelemetryPreferences()
  // Above the guards for the same reason: the goals the signed-out intro asked for are uploaded
  // once someone is signed in, before or during onboarding.
  useOnboardingGoalsUpload()
  const { routeState, retryActivation } = useProductRuntime()
  const { status } = routeState
  const answered = status !== 'activating' && status !== 'unreachable'
  const [answer, setAnswer] = useState(answered ? status : null)
  if (answered && answer !== status) setAnswer(status)

  if (answer === null) return routeState.status === 'unreachable' ? <StartupErrorScreen onRetry={retryActivation} /> : <LaunchScreen label={t('loading')} />
  return <GuardedRoutes checking={!answered} status={answer} />
}

/**
 * Whether the launch cover is up: while an account check runs, and then until the first screen says
 * it is ready (`useFirstScreenReady`), so signing in goes from the form to that screen in one step.
 * The app lock's own screen is a first screen too, and the wait goes on once it opens.
 */
function useLaunchCover(checking: boolean, status: ProductRouteState['status']) {
  const { runtime } = useProductRuntime()
  const lock = useOptionalAppLock()
  const pathname = usePathname()
  const [opened, setOpened] = useState<typeof runtime>(null)
  const report = useCallback(() => setOpened(runtime), [runtime])
  const locked = lock?.isLoaded === true && lock.enabled && lock.locked
  const waiting = status === 'authenticated' && !checking && !!runtime && opened !== runtime && !locked
  useEffect(() => {
    if (!waiting) return
    const timer = setTimeout(report, FIRST_SCREEN_LIMIT_MS)
    return () => clearTimeout(timer)
  }, [report, waiting])
  // Signed out, the start opens the protected index and is sent on to the first signed-out screen.
  const redirecting = status === 'signed-out' && pathname === '/'
  return { covered: checking || waiting || redirecting, report }
}

function GuardedRoutes({ checking, status }: { checking: boolean; status: ProductRouteState['status'] }) {
  const { t } = useTranslation()
  const { resolvedTheme } = useSessionPreferences()
  const { covered, report } = useLaunchCover(checking, status)
  useHideNativeSplash(!covered)
  // These navigate, so they mount with the navigator.
  useRecoveryDeepLink()
  useInviteDeepLink()
  useEarlyLink()
  useEmailLinkAnalytics()
  // Mounted here, above every guard, so the signed-out and
  // authenticated trees share one screen-view observer. The gates below
  // `(app)` render null while they resolve, which would silently drop views
  // for any observer placed under them.
  useFeatureScreenAnalytics()
  const signedOut = status === 'signed-out'
  // A fresh launch opens the protected app index. Expo Router’s default fallback follows
  // filesystem discovery order, which can put sign-in before welcome in release builds.
  const signedOutRedirect = signedOut ? '/welcome' : undefined
  const financial = status === 'authenticated' || status === 'deactivating'
  const access = status === 'mfa-required'
    || status === 'sign-out-failed'

  return (
    <FirstScreenContext.Provider value={report}><View style={styles.fill}>
      <View accessibilityElementsHidden={covered} importantForAccessibility={covered ? 'no-hide-descendants' : 'auto'} style={styles.fill}>
        <Stack screenOptions={{ headerShown: false, animation: 'none', statusBarStyle: screenStatusBarStyle(resolvedTheme) }}>
          <Stack.Protected guard={signedOut}>
            <Stack.Screen name="welcome" />
            <Stack.Screen name="sign-in" />
            <Stack.Screen name="connect-server" />
            <Stack.Screen name="sign-up" />
            <Stack.Screen name="forgot-password" />
            <Stack.Screen name="reset-password" />
          </Stack.Protected>
          <Stack.Protected guard={financial} redirectTo={signedOutRedirect}>
            <Stack.Screen name="(app)" />
            <Stack.Screen name="onboarding" />
            {/* The example data stands outside the shell too, so nothing of the person's is around it.
                Its frame is pale in both themes, so the clock stays dark on it. */}
            <Stack.Screen name="example" options={{ statusBarStyle: screenStatusBarStyle('light') }} />
          </Stack.Protected>
          <Stack.Protected guard={access} redirectTo={signedOutRedirect}>
            <Stack.Screen name="access" />
          </Stack.Protected>
        </Stack>
      </View>
      {/* Covers the form someone just signed in with, and what loads after it. */}
      <LaunchCover label={t('loading')} visible={covered} />
    </View></FirstScreenContext.Provider>
  )
}

const styles = StyleSheet.create({ fill: { flex: 1 } })
