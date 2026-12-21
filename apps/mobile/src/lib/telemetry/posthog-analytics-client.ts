import type { AnalyticsPropertyValue } from '@wondermoney/shared/analytics'
import PostHog, { PostHogPersistedProperty } from 'posthog-react-native'

import { POSTHOG_HOST, type AnalyticsClientPort } from './analytics'

/**
 * The only module in the app that touches the PostHog SDK.
 *
 * Every SDK feature that can emit an event this app has not enumerated in
 * `docs/telemetry-adr.md` is switched off here, because the ADR allowlists nine
 * events and the SDK's defaults would add more on its own:
 *
 * - `captureAppLifecycleEvents` defaults to true and would send
 *   `Application Installed/Updated/Opened/Became Active/Backgrounded`.
 * - session replay and surveys would record screen content and user-authored
 *   answers, neither of which is approved.
 * - feature flags would add `$feature_flag_called` events and per-launch
 *   requests for a capability this app does not use.
 * - `personProfiles: 'identified_only'`: a person profile exists only once the
 *   app identifies the signed-in person with their account's distinct id
 *   (`analytics.ts`, `setIdentity`), never with person properties, so the ADR's
 *   "no `identify()` carrying PII" holds (record of 2026-11-29). Everyone else
 *   stays anonymous. `setPersonProperties` is called only after that, with the
 *   catalogue's declared person properties (record of 2026-12-21).
 * - `persistence: 'memory'`: nothing about the identity outlives the process, so
 *   a launch is anonymous until the server confirms the person has not objected.
 *   The queue is in memory too, so it is sent every 10 seconds (the SDK's default
 *   is 30): events still queued when the app is killed are lost.
 *
 * Autocapture (touches and screen views) is only wired up by `PostHogProvider`,
 * which this app deliberately does not mount — screen views come from the closed
 * `feature_screen_viewed` enum instead of raw route paths.
 *
 * The host is a constant, not configuration: there is one approved ingest
 * endpoint and no reason for a build to point somewhere else.
 */
/** The SDK's property values are mutable JSON; a catalogue list is read-only. */
function toJson(properties: Readonly<Record<string, AnalyticsPropertyValue>>) {
  return Object.fromEntries(
    Object.entries(properties).map(([key, value]) => [key, Array.isArray(value) ? [...value] : value]),
  ) as Record<string, string | number | boolean | string[]>
}

export function createPostHogAnalyticsClient(
  input: Readonly<{ apiKey: string; superProperties?: Readonly<Record<string, AnalyticsPropertyValue>> }>,
): AnalyticsClientPort {
  const posthog = new PostHog(input.apiKey, {
    host: POSTHOG_HOST,
    captureAppLifecycleEvents: false,
    enableSessionReplay: false,
    disableSurveys: true,
    disableRemoteFeatureFlags: true,
    preloadFeatureFlags: false,
    sendFeatureFlagEvent: false,
    personProfiles: 'identified_only',
    persistence: 'memory',
    flushInterval: 10_000,
  })
  // `app`, `surface` and `environment` (ADR record of 2026-11-30) on everything the SDK sends,
  // its own `$identify` included, which the capture path never sees. `reset()` clears registered
  // properties, so they are registered again after it.
  const registerSuperProperties = () => {
    if (input.superProperties) void posthog.register(toJson(input.superProperties))
  }
  registerSuperProperties()

  return Object.freeze({
    capture: (event, properties) => {
      posthog.capture(event, properties && toJson(properties))
    },
    identify: (distinctId) => {
      posthog.identify(distinctId)
    },
    setPersonProperties: (properties) => {
      posthog.setPersonProperties(toJson(properties))
    },
    reset: () => {
      posthog.reset()
      registerSuperProperties()
    },
    // The SDK's own opt-out keeps its queue, and a flush still sends it, so the events captured
    // before the switch was turned off are dropped first.
    optOut: () => {
      posthog.setPersistedProperty(PostHogPersistedProperty.Queue, null)
      void posthog.optOut()
    },
    optIn: () => {
      void posthog.optIn()
    },
  })
}
