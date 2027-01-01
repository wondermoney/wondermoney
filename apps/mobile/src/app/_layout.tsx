import { useFonts } from 'expo-font'
import { DarkTheme, DefaultTheme, ThemeProvider } from 'expo-router'
import * as SplashScreen from 'expo-splash-screen'
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import { AppState, Pressable, StyleSheet, Text, useColorScheme, View } from 'react-native'
import { KeyboardProvider } from 'react-native-keyboard-controller'
import { SafeAreaProvider } from 'react-native-safe-area-context'

import { AppErrorBoundary } from '@/components/app-error-boundary'
import { AppLockProvider } from '@/components/providers/app-lock-provider'
import { AppProviders } from '@/components/providers/app-providers'
import { PasswordRecoveryProvider } from '@/components/providers/password-recovery-provider'
import { ProductRuntimeProvider } from '@/components/providers/product-runtime-provider'
import { ServerSwitchProvider } from '@/components/providers/server-switch-provider'
import { SessionPreferencesProvider, type SupportedLocale, useSessionPreferences } from '@/components/providers/session-preferences-provider'
import { AppStatusBar } from '@/components/shell/app-status-bar'
import { forgetServerLinks, keepLinksWithServer } from '@/features/auth/forget-server-links'
import { hideNativeSplash } from '@/features/bootstrap/native-splash'
import { RootRouter } from '@/features/root/root-router'
import { isValidApiBaseUrl } from '@/lib/api/fetch-transport'
import { clearBetterAuthSession, sessionOriginToClear } from '@/lib/auth/session-namespace'
import { foundationResources } from '@/lib/i18n'
import { appLanguage } from '@/lib/i18n/app-language'
import {
  createLiveAppDependencies,
  type LiveAppDependenciesResult,
} from '@/lib/runtime/live-app-dependencies'
import { forgetRatingProgress } from '@/lib/rating/rating-record'
import { guardAlertsWhileLocked } from '@/lib/security/guard-alerts'
import { readSavedServerUrl, saveServerUrl } from '@/lib/server/server-connection'
import { initAnalytics, resetAnalytics } from '@/lib/telemetry/analytics'
import { initErrorReporting, resetErrorReporting } from '@/lib/telemetry/error-reporting'
import { playInstallSource } from '@/lib/telemetry/install-source'
import { createPostHogAnalyticsClient } from '@/lib/telemetry/posthog-analytics-client'
import { createSentryErrorClient } from '@/lib/telemetry/sentry-error-client'
import { readTelemetryPreferences } from '@/lib/telemetry/telemetry-preference'
import { themeTokens } from '@/theme/tokens'
import { textStyles } from '@/theme/typography'

SplashScreen.preventAutoHideAsync()
SplashScreen.setOptions({ duration: 200, fade: true })

// Before any alert can be asked for.
guardAlertsWhileLocked()

const appStatePort = {
  get currentState() {
    return AppState.currentState ?? null
  },
  addEventListener: (_event: 'change', callback: (state: string) => void) => AppState.addEventListener('change', callback),
}

const environment = {
  EXPO_PUBLIC_APP_ENV: process.env.EXPO_PUBLIC_APP_ENV,
  EXPO_PUBLIC_API_BASE_URL: process.env.EXPO_PUBLIC_API_BASE_URL,
  EXPO_PUBLIC_POSTHOG_KEY: process.env.EXPO_PUBLIC_POSTHOG_KEY,
}

// The server the user chose on the sign-in screen, if any, replaces the build default.
// Self-heal if SecureStore contains a malformed or subpath URL from an older build.
const readSafeSavedServerUrl = (): string | null => {
  const saved = readSavedServerUrl()
  if (saved === null) return null
  if (isValidApiBaseUrl(saved)) return saved
  void saveServerUrl(null)
  return null
}
const createDependencies = () => createLiveAppDependencies(environment, appStatePort, globalThis.fetch, readSafeSavedServerUrl())
const liveDependencies = createDependencies()

// One install, from the validated public environment, before any
// screen mounts. An unavailable/invalid environment leaves the boundary in its
// inert state and never constructs a PostHog client; so does any environment
// the telemetry ADR has not approved for capture (see analytics.ts).
// Telemetry belongs to the build's default server: it stays off on anyone else's.
const telemetryAllowed = liveDependencies.status === 'available' && liveDependencies.dependencies.usesDefaultServer
// The person's switches as this device last knew them (Settings › Privacy): on unless turned off.
// Off here means no PostHog client is constructed and `Sentry.init` never runs this launch;
// `useTelemetryPreferences` applies the account's choice once the server answers. A switch with
// no choice stored on this device waits for that hook too: it starts at once for someone signed
// out, and after the account answers for someone signed in.
const telemetryPreferences = readTelemetryPreferences()

initAnalytics({
  config: telemetryAllowed && liveDependencies.status === 'available' ? liveDependencies.dependencies.analytics : undefined,
  createClient: createPostHogAnalyticsClient,
  enabled: telemetryPreferences.stored.analytics && telemetryPreferences.analytics,
})

// Same shape, same gate, same point in startup as analytics above:
// validated environment → config → init, before any screen mounts. An
// unavailable/invalid environment, or one the Sentry telemetry ADR has not
// approved, never reaches `Sentry.init` at all — so no global error handlers are
// installed, no native SDK starts, and no envelope cache is written.
//
// Nothing else in the app calls Sentry: uncaught render errors, unhandled
// promise rejections and native crashes are picked up by the SDK's own default
// handlers once this runs, and everything deliberate goes through
// `captureError`. See `sentry-error-client.ts` for why `Sentry.wrap` is not used.
initErrorReporting({
  config: telemetryAllowed && liveDependencies.status === 'available' ? liveDependencies.dependencies.errorReporting : undefined,
  createClient: createSentryErrorClient,
  enabled: telemetryPreferences.stored.crashReports && telemetryPreferences.crashReports,
})

// Before the first frame, so it is already in the right language.
appLanguage.start()

export default function RootLayout() {
  const deviceLocale = useSyncExternalStore(appLanguage.subscribe, appLanguage.deviceLanguage, appLanguage.deviceLanguage)
  const [fontsLoaded, fontError] = useFonts({
    Geist: require('../../assets/fonts/Geist-Variable.ttf'),
    GeistMono: require('../../assets/fonts/GeistMono-Variable.ttf'),
  })

  // Keep the native splash visible until the font files have either loaded or
  // failed. This prevents the first rendered frame from using a system font.
  // A font failure is allowed to continue so the existing startup boundary
  // can still own the splash and surface configuration failures as before.
  if (!fontsLoaded && !fontError) return null

  return (
    <AppErrorBoundary>
      <SessionPreferencesProvider deviceLocale={deviceLocale}>
        <RootTheme />
      </SessionPreferencesProvider>
    </AppErrorBoundary>
  )
}

// The navigators' own background is grey, or black: it showed whenever a screen had not drawn yet.
const navigationThemes = {
  dark: { ...DarkTheme, colors: { ...DarkTheme.colors, background: themeTokens.colors.dark.background } },
  light: { ...DefaultTheme, colors: { ...DefaultTheme.colors, background: themeTokens.colors.light.background } },
}

function RootTheme() {
  const { resolvedTheme, resolvedLocale } = useSessionPreferences()
  return (
    <ThemeProvider value={navigationThemes[resolvedTheme]}>
      <AppStatusBar />
      <SafeAreaProvider>
        {/* Feeds the keyboard's position to FormScrollView, so a focused field stays above it. */}
        <KeyboardProvider>
          <RootRuntime dependencies={liveDependencies} locale={resolvedLocale} />
        </KeyboardProvider>
      </SafeAreaProvider>
    </ThemeProvider>
  )
}

export function RootRuntime({
  dependencies,
  locale,
}: {
  dependencies: LiveAppDependenciesResult
  locale: SupportedLocale
}) {
  const [currentDependencies, setCurrentDependencies] = useState(dependencies)
  // Bumped on every server switch so the providers rebuild even when the address did not
  // change: pairing a phone on the current server writes a fresh session cookie, and the
  // bootstrap only re-reads it when the runtime is rebuilt.
  const [generation, setGeneration] = useState(0)
  useEffect(() => {
    if (currentDependencies.status === 'unavailable') hideNativeSplash()
  }, [currentDependencies.status])

  const retryStartup = useCallback(() => {
    setCurrentDependencies(createDependencies())
  }, [])

  const switchServer = useCallback(async (url: string | null) => {
    if (url !== null && !isValidApiBaseUrl(url)) return
    const previous = currentDependencies.status === 'available'
      ? currentDependencies.dependencies.apiBaseUrl
      : null
    // Before the new address is saved: the app may end at any moment, and start again on it.
    if (previous !== null) await keepLinksWithServer(previous)
    await saveServerUrl(url)
    const next = createDependencies()
    const nextOrigin = next.status === 'available' ? next.dependencies.apiBaseUrl : null
    // The jar follows the origin: leaving one for another drops the session this device
    // stored for it, so the new client is never handed the old server's token. Pairing on
    // the current server keeps the origin and writes a fresh cookie there.
    const originToClear = sessionOriginToClear(previous, nextOrigin)
    if (originToClear !== null) {
      // The per-origin namespace is the boundary that keeps the token from reaching the new
      // origin; a keychain cleanup that fails must not leave the saved address and the running
      // runtime disagreeing. The stale jar stays unreachable from the new namespace.
      await clearBetterAuthSession(originToClear).catch(() => undefined)
      // Right before the providers rebuild, so nothing on the old server can set one again.
      await forgetServerLinks(originToClear)
    }
    // Another server, or a phone paired again, is another account: its days are counted from here.
    forgetRatingProgress()
    if (next.status !== 'available' || !next.dependencies.usesDefaultServer) {
      resetAnalytics()
      resetErrorReporting()
    }
    setCurrentDependencies(next)
    setGeneration((current) => current + 1)
  }, [currentDependencies])

  const serverSwitch = useMemo(
    () => currentDependencies.status === 'available'
      ? {
          apiBaseUrl: currentDependencies.dependencies.apiBaseUrl,
          switchServer,
          usesDefaultServer: currentDependencies.dependencies.usesDefaultServer,
        }
      : null,
    [currentDependencies, switchServer],
  )

  return currentDependencies.status === 'available' && serverSwitch ? (
    <ServerSwitchProvider value={serverSwitch}>
       {/* Keyed on the server (and the switch count) so every provider rebuilds its runtime. */}
       <AppProviders
       key={`${serverSwitch.apiBaseUrl}#${generation}`}
       locale={locale}
       createSessionLifecycle={currentDependencies.dependencies.createSessionLifecycle}
      onStartFailed={hideNativeSplash}
    >
       <PasswordRecoveryProvider adapter={currentDependencies.dependencies.passwordRecovery}>
        <ProductRuntimeProvider
           installSource={serverSwitch.usesDefaultServer && currentDependencies.dependencies.analytics.environment === 'production' ? playInstallSource : undefined}
           auth={currentDependencies.dependencies.auth}
           transport={currentDependencies.dependencies.transport}
           createRuntime={currentDependencies.dependencies.runtimeFactory}
        >
          <AppLockProvider appState={appStatePort}>
            <RootRouter />
          </AppLockProvider>
        </ProductRuntimeProvider>
      </PasswordRecoveryProvider>
    </AppProviders>
    </ServerSwitchProvider>
  ) : (
    <StartupFailure locale={locale} onRetry={retryStartup} />
  )
}

/**
 * Shown when configuration is unavailable, so it renders before anything in the
 * app has loaded. It was hardcoded near-black-on-white and ignored the theme;
 * the tokens are static data and available this early, so there is no reason
 * for it not to match the rest of the app. The same goes for the copy: i18next
 * has not started, so it is read straight from the bundled resources.
 */
function StartupFailure({ locale, onRetry }: { locale: SupportedLocale; onRetry: () => void }) {
  const { retry, startup } = foundationResources[locale].translation
  const palette = themeTokens.colors[useColorScheme() === 'dark' ? 'dark' : 'light']
  return (
    <View style={[startupStyles.container, { backgroundColor: palette.background }]}>
      <Text style={[startupStyles.title, { color: palette.foreground }]}>{startup.failedTitle}</Text>
      <Text style={[startupStyles.message, { color: palette.mutedForeground }]}>
        {startup.failedBody}
      </Text>
      <Pressable
        accessibilityRole="button"
        onPress={onRetry}
        style={[startupStyles.button, { backgroundColor: palette.primary }]}
      >
        <Text style={[startupStyles.buttonText, { color: palette.primaryForeground }]}>{retry}</Text>
      </Pressable>
    </View>
  )
}

const startupStyles = StyleSheet.create({
  container: { flex: 1, justifyContent: 'center', padding: themeTokens.spacing[6] },
  title: { ...textStyles.section, fontWeight: '700' as const, marginBottom: themeTokens.spacing[3] },
  message: { ...textStyles.body, marginBottom: themeTokens.spacing[4] },
  button: {
    alignSelf: 'flex-start',
    minHeight: themeTokens.touchTarget.minimum,
    justifyContent: 'center',
    borderRadius: themeTokens.radius.md,
    paddingHorizontal: themeTokens.spacing[4],
  },
  buttonText: { ...textStyles.action },
})
