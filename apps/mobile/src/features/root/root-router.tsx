import { Stack } from 'expo-router'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { type ProductRouteState, useProductRuntime } from '@/components/providers/product-runtime-provider'
import { useInviteDeepLink } from '@/features/auth/use-invite-deep-link'
import { useRecoveryDeepLink } from '@/features/auth/use-recovery-deep-link'
import { BootstrapScreen } from '@/features/bootstrap/bootstrap-screen'
import { useFeatureScreenAnalytics } from '@/features/navigation/screen-analytics'
import { useOnboardingGoalsUpload } from '@/features/onboarding/use-onboarding-goals'
import { useTelemetryPreferences } from '@/features/preferences/use-telemetry-preferences'

/**
 * Mounts the navigator only once the app knows whether someone is signed in. The guards redirect
 * away from a screen they don't allow, for good: with all of them closed while the account check
 * of a cold start runs, the page of the link that started the app was dropped for Home. After
 * that first answer the navigator stays mounted, through signing in and out.
 */
export function RootRouter() {
  // Above the guards: the switches and the identity must apply before onboarding, which is outside `(app)`.
  useTelemetryPreferences()
  // Above the guards for the same reason: the goals the signed-out intro asked for are uploaded
  // once someone is signed in, before or during onboarding.
  useOnboardingGoalsUpload()
  const { t } = useTranslation()
  const { routeState } = useProductRuntime()
  const [settled, setSettled] = useState(routeState.status !== 'activating')
  if (!settled && routeState.status !== 'activating') setSettled(true)

  if (!settled) return <BootstrapScreen errorLabel={t('error')} loadingLabel={t('loading')} retryLabel={t('retry')} status="loading" />
  return <GuardedRoutes status={routeState.status} />
}

function GuardedRoutes({ status }: { status: ProductRouteState['status'] }) {
  // These navigate, so they mount with the navigator.
  useRecoveryDeepLink()
  useInviteDeepLink()
  // Mounted here, above every guard, so the signed-out and
  // authenticated trees share one screen-view observer. The gates below
  // `(app)` render null while they resolve, which would silently drop views
  // for any observer placed under them.
  useFeatureScreenAnalytics()
  const signedOut = status === 'signed-out'
  const financial = status === 'authenticated' || status === 'deactivating'
  const access = status === 'mfa-required'
    || status === 'sign-out-failed'

  return (
    <Stack screenOptions={{ headerShown: false, animation: 'none' }}>
      <Stack.Protected guard={signedOut}>
        {/* First, so signing out or a fresh install lands here (#799); it sends returning people on to sign-in. */}
        <Stack.Screen name="welcome" />
        <Stack.Screen name="sign-in" />
        <Stack.Screen name="connect-server" />
        <Stack.Screen name="sign-up" />
        <Stack.Screen name="forgot-password" />
        <Stack.Screen name="reset-password" />
      </Stack.Protected>
      <Stack.Protected guard={financial}>
        <Stack.Screen name="(app)" />
        <Stack.Screen name="onboarding" />
      </Stack.Protected>
      <Stack.Protected guard={access}>
        <Stack.Screen name="access" />
      </Stack.Protected>
    </Stack>
  )
}


