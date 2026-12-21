import { Stack } from 'expo-router'

import { useProductRuntime } from '@/components/providers/product-runtime-provider'
import { useInviteDeepLink } from '@/features/auth/use-invite-deep-link'
import { useRecoveryDeepLink } from '@/features/auth/use-recovery-deep-link'
import { useFeatureScreenAnalytics } from '@/features/navigation/screen-analytics'
import { useOnboardingGoalsUpload } from '@/features/onboarding/use-onboarding-goals'
import { useTelemetryPreferences } from '@/features/preferences/use-telemetry-preferences'

export function RootRouter() {
  useRecoveryDeepLink()
  useInviteDeepLink()
  // Mounted here, above every guard, so the signed-out and
  // authenticated trees share one screen-view observer. The gates below
  // `(app)` render null while they resolve, which would silently drop views
  // for any observer placed under them.
  useFeatureScreenAnalytics()
  // Above the guards too: the switches and the identity must apply before onboarding, which is outside `(app)`.
  useTelemetryPreferences()
  // Above the guards for the same reason: the goals the signed-out intro asked for are uploaded
  // once someone is signed in, before or during onboarding.
  useOnboardingGoalsUpload()
  const { routeState } = useProductRuntime()
  const signedOut = routeState.status === 'signed-out'
  const financial = routeState.status === 'authenticated' || routeState.status === 'deactivating'
  const access = routeState.status === 'mfa-required'
    || routeState.status === 'sign-out-failed'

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


