import { Stack } from 'expo-router'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { StyleSheet, View } from 'react-native'

import { type ProductRouteState, useProductRuntime } from '@/components/providers/product-runtime-provider'
import { useInviteDeepLink } from '@/features/auth/use-invite-deep-link'
import { useRecoveryDeepLink } from '@/features/auth/use-recovery-deep-link'
import { BootstrapScreen } from '@/features/bootstrap/bootstrap-screen'
import { StartupErrorScreen } from '@/features/bootstrap/startup-error-screen'
import { useFeatureScreenAnalytics } from '@/features/navigation/screen-analytics'
import { useOnboardingGoalsUpload } from '@/features/onboarding/use-onboarding-goals'
import { useTelemetryPreferences } from '@/features/preferences/use-telemetry-preferences'

import { useEarlyLink } from './use-early-link'
import { useEmailLinkAnalytics } from './use-email-link-analytics'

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

  if (answer === null) return routeState.status === 'unreachable' ? <StartupErrorScreen onRetry={retryActivation} /> : <AccountCheck />
  return <GuardedRoutes checking={!answered} status={answer} />
}

function AccountCheck() {
  const { t } = useTranslation()
  return <BootstrapScreen errorLabel={t('error')} loadingLabel={t('loading')} retryLabel={t('retry')} status="loading" />
}

function GuardedRoutes({ checking, status }: { checking: boolean; status: ProductRouteState['status'] }) {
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
    <View style={styles.fill}>
      <View accessibilityElementsHidden={checking} importantForAccessibility={checking ? 'no-hide-descendants' : 'auto'} style={styles.fill}>
        <Stack screenOptions={{ headerShown: false, animation: 'none' }}>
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
            {/* The example data stands outside the shell too, so nothing of the person's is around it. */}
            <Stack.Screen name="example" />
          </Stack.Protected>
          <Stack.Protected guard={access} redirectTo={signedOutRedirect}>
            <Stack.Screen name="access" />
          </Stack.Protected>
        </Stack>
      </View>
      {/* Covers the form someone just signed in with, until the account check answers. */}
      {checking ? <View style={StyleSheet.absoluteFill}><AccountCheck /></View> : null}
    </View>
  )
}

const styles = StyleSheet.create({ fill: { flex: 1 } })
