import { Stack } from 'expo-router'

import { AppLockGate } from '@/features/security/app-lock-gate'

/**
 * Declares this route group's screens and their order explicitly. Without
 * it, Expo Router has no declared initial route for the implicit stack behind
 * the bare `Stack.Screen name="onboarding"` entry in root-router.tsx, and
 * `create-account` sorts before `index` alphabetically, so every sign-in
 * would land directly on create-account with no params rather than the
 * onboarding journey.
 *
 * Behind the app lock like `(app)`: a link opens these screens directly for anyone signed in.
 */
export default function OnboardingLayout() {
  return (
    <AppLockGate>
      <Stack screenOptions={{ headerShown: false, animation: 'none' }}>
        <Stack.Screen name="index" />
        <Stack.Screen name="create-account" />
      </Stack>
    </AppLockGate>
  )
}
