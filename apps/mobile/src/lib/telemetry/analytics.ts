/**
 * Product analytics boundary, bound by `docs/telemetry-adr.md`.
 *
 * Event names and their properties come from the event catalogue in
 * `@wondermoney/shared/analytics` (`packages/shared/lib/analytics/catalogue.ts`):
 * `AnalyticsCaptureArgs` is a discriminated union over exactly the catalogue's
 * mobile events, so an event name or a property shape that is not catalogued is
 * a compile error at the call site rather than a code-review question.
 *
 * Identity is one call, `setIdentity`: the signed-in person's account id, the
 * distinct id the API's service events carry, which the server hands out only
 * while the person has not turned analytics off
 * (`features/preferences/use-telemetry-preferences.ts`), or `null` to go
 * anonymous. It takes nothing but a canonical UUID (ADR record of 2026-11-29).
 * The only person properties are the ones the catalogue declares an event sets,
 * copied from that event's own checked properties (`analyticsPersonProperties`,
 * today the onboarding goals, ADR record of 2026-12-21), and only on an
 * identified person: one captured while anonymous waits for `setIdentity` and is
 * dropped if the person goes anonymous first. Deliberately absent: `alias`,
 * `group`, `register`, traits, and any free-form `properties` escape hatch, so
 * there is no surface here that could carry an email, a name, a resource ID, an
 * amount, or user-authored text.
 *
 * Usage analytics is on by default and the person can turn it off (Settings ›
 * Privacy, ADR record of 2026-11-29, #808): `setAnalyticsEnabled`, and the
 * device's switch read before `initAnalytics`, so a launch with it off never
 * builds a client.
 *
 * This module never imports the PostHog SDK; the vendor client is injected as an
 * `AnalyticsClientPort` (see `posthog-analytics-client.ts`), the same
 * dependency-injected shape as the auth and security adapters.
 */

import {
  ANALYTICS_EVENTS,
  type AnalyticsCaptureArgs as CatalogueCaptureArgs,
  type AnalyticsEventNameFor,
  type AnalyticsEventProperties,
  analyticsPersonProperties,
  type AnalyticsPropertyValue,
  analyticsSuperProperties,
  type MobileFeatureScreen as FeatureScreen,
  mobileFeatureScreens as featureScreens,
  toAnalyticsEnvironment,
} from '@wondermoney/shared/analytics'

/**
 * Fixed by decision, not configuration: this app's only approved ingest host, wonder.money's
 * reverse proxy to PostHog's EU cloud (`apps/posthog-proxy`), so DNS blockers that match
 * posthog.com do not drop the app's events.
 */
export const POSTHOG_HOST = 'https://e.wonder.money'

/**
 * The closed list of route identifiers for `feature_screen_viewed`, kept in the event catalogue
 * with the event it belongs to. Routes that resolve to no identifier are simply not captured — see
 * `resolveFeatureScreen`.
 */
export { featureScreens, type FeatureScreen }

export type AnalyticsFeedbackCategory = AnalyticsEventProperties<'feedback_submitted'>['category']

export type AnalyticsEvent = AnalyticsEventNameFor<'mobile'>

/**
 * Argument tuples for `capture`, one per catalogue event with `mobile` among its surfaces
 * (`@wondermoney/shared/analytics`). Because the property type is the exact object type for that
 * event, TypeScript's excess-property check rejects an extra key on an object literal — that is
 * what keeps a well-meaning `{ provider: 'email', userId }` from ever compiling.
 */
export type AnalyticsCaptureArgs = CatalogueCaptureArgs<'mobile'>

/**
 * The vendor seam. Property values are the catalogue's kinds (a value from a
 * fixed list, a boolean or a count); an object cannot be passed through this
 * port even by an adapter.
 */
export type AnalyticsClientPort = Readonly<{
  capture: (
    event: AnalyticsEvent,
    properties?: Readonly<Record<string, AnalyticsPropertyValue>>,
  ) => void
  /** Identify with a distinct id alone: no person properties. */
  identify: (distinctId: string) => void
  /**
   * Set person properties on the identified person. Only `createAnalytics` calls it, with what
   * the catalogue declares an event sets, and only after `identify`.
   */
  setPersonProperties: (properties: Readonly<Record<string, AnalyticsPropertyValue>>) => void
  /** A new anonymous id for the events that follow. */
  reset: () => void
  /** Stop sending anything: the person turned usage analytics off (Settings › Privacy). */
  optOut: () => void
  /** Send again after `optOut`: the person turned usage analytics back on. */
  optIn: () => void
}>

export type Analytics = Readonly<{
  capture: (...args: AnalyticsCaptureArgs) => void
  /** The account's distinct id to identify with, or `null` to go anonymous. */
  setIdentity: (distinctId: string | null) => void
}>

/** An account's distinct id: the API's external id, a canonical lowercase UUID. */
const ACCOUNT_DISTINCT_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u

/**
 * The approved capture environments (`local`, `staging`, `production`) — see
 * `docs/telemetry-adr.md` and `docs/telemetry-adr-sentry.md`. The
 * event/property allowlist this gate protects forbids free-form properties,
 * `identify()` and PII. The parameter is a plain `string`, not
 * `MobileEnvironment['appEnv']`, so this stays an explicit allowlist rather
 * than a denylist.
 */
export function isAnalyticsCaptureApproved(environment: string): boolean {
  if (environment !== 'local' && environment !== 'staging' && environment !== 'production') return false
  return true
}

export const disabledAnalytics: Analytics = Object.freeze({
  capture: (..._args: AnalyticsCaptureArgs): void => undefined,
  setIdentity: (_distinctId: string | null): void => undefined,
})

export type AnalyticsConfig = Readonly<{
  environment: string
  apiKey: string
}>

/**
 * The three fixed properties every mobile event carries (ADR record of 2026-11-30): `app`
 * (`wondermoney`), `surface` (`mobile`) and `environment`, the build's environment with `local`
 * as `development`, so the shared PostHog project can tell this app's events, and staging's,
 * from any other sender's.
 */
export function mobileAnalyticsSuperProperties(environment: string): Readonly<Record<string, AnalyticsPropertyValue>> {
  return analyticsSuperProperties('mobile', toAnalyticsEnvironment(environment))
}

/**
 * Builds the capture boundary for an environment. Anything other than an
 * approved environment paired with a real client yields the disabled analytics,
 * which is inert: no queue, no storage, no network.
 */
export function createAnalytics(
  input: Readonly<{ environment: string; client: AnalyticsClientPort | null }>,
): Analytics {
  const { client } = input
  if (!isAnalyticsCaptureApproved(input.environment) || !client) return disabledAnalytics

  const superProperties = mobileAnalyticsSuperProperties(input.environment)
  let identifiedAs: string | null = null
  // Person properties captured while anonymous, for the person identified next.
  let pendingPerson: Record<string, AnalyticsPropertyValue> | null = null
  return Object.freeze({
    capture: (...args: AnalyticsCaptureArgs): void => {
      const [event, properties] = args
      client.capture(event, { ...properties, ...superProperties })
      const person = analyticsPersonProperties(ANALYTICS_EVENTS, event, properties)
      if (!person) return
      if (identifiedAs === null) pendingPerson = { ...pendingPerson, ...person }
      else client.setPersonProperties(person)
    },
    setIdentity: (distinctId: string | null): void => {
      if (distinctId === null) {
        pendingPerson = null
        if (identifiedAs === null) return
        identifiedAs = null
        client.reset()
        return
      }
      if (!ACCOUNT_DISTINCT_ID.test(distinctId) || distinctId === identifiedAs) return
      identifiedAs = distinctId
      client.identify(distinctId)
      if (pendingPerson) client.setPersonProperties(pendingPerson)
      pendingPerson = null
    },
  })
}

let active: Analytics = disabledAnalytics

/**
 * What `initAnalytics` installed for an approved environment: enough to build the client later
 * when the person turns analytics on after a launch that started with it off. Null when the
 * environment is not approved, so nothing can ever be built.
 */
let installed: {
  readonly config: AnalyticsConfig
  readonly createClient: (input: Readonly<{ apiKey: string; superProperties: Readonly<Record<string, AnalyticsPropertyValue>> }>) => AnalyticsClientPort
  client: AnalyticsClientPort | null
  enabled: boolean
} | null = null

/**
 * Installs the process-wide analytics boundary. Called once, from the root
 * layout, with the validated public environment and the device's analytics switch
 * (`telemetry-preference.ts`). `createClient` is invoked only for an approved
 * environment with the switch on, so an unapproved build, or a person who turned
 * analytics off, never constructs a PostHog instance at all — the gate is not
 * "construct it and hope nothing captures".
 */
export function initAnalytics(
  input: Readonly<{
    config: AnalyticsConfig | undefined
    createClient: (input: Readonly<{ apiKey: string; superProperties: Readonly<Record<string, AnalyticsPropertyValue>> }>) => AnalyticsClientPort
    /** The device's analytics switch; on unless the person turned it off. */
    enabled?: boolean
  }>,
): Analytics {
  const { config } = input
  if (!config || !isAnalyticsCaptureApproved(config.environment)) {
    installed = null
    active = disabledAnalytics
    return active
  }
  installed = { config, createClient: input.createClient, client: null, enabled: false }
  setAnalyticsEnabled(input.enabled ?? true)
  return active
}

/**
 * The person's usage analytics switch, applied at once. Off: the events go anonymous (a new
 * random id), the client is opted out, and every capture is a no-op. On: capture resumes, building
 * the client first if this launch started with analytics off. A no-op where analytics is not
 * installed (an unapproved environment, or a server other than the build's default).
 */
export function setAnalyticsEnabled(enabled: boolean): void {
  if (!installed || installed.enabled === enabled) return
  installed.enabled = enabled
  if (!enabled) {
    active = disabledAnalytics
    const { client } = installed
    if (client) {
      // PostHog's reset clears an opt-out too, so it comes first.
      client.reset()
      client.optOut()
    }
    return
  }
  if (installed.client) installed.client.optIn()
  else installed.client = installed.createClient({ apiKey: installed.config.apiKey, superProperties: mobileAnalyticsSuperProperties(installed.config.environment) })
  active = createAnalytics({ environment: installed.config.environment, client: installed.client })
}

/** Whether this launch can send usage analytics at all: an approved environment on the build's default server. */
export function isAnalyticsInstalled(): boolean {
  return installed !== null
}

/** Test seam: restores the pre-init, inert boundary. */
export function resetAnalytics(): void {
  installed = null
  active = disabledAnalytics
}

/**
 * The one call every feature uses. A no-op until `initAnalytics` runs and until
 * the environment is approved, so call sites never branch on either.
 */
export function captureAnalyticsEvent(...args: AnalyticsCaptureArgs): void {
  active.capture(...args)
}

/**
 * Who the events that follow belong to: the signed-in person's account id, or `null` for
 * anonymous (signed out, or objected). A no-op until `initAnalytics` runs in an approved
 * environment, while analytics is off, and for the id already set.
 */
export function setAnalyticsIdentity(distinctId: string | null): void {
  active.setIdentity(distinctId)
}
