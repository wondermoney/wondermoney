import type { AnalyticsConsent } from "./consent";

/**
 * Who the app's PostHog events belong to. A signed-in person whose analytics are on in this
 * browser (`consent.ts`) and on their account is identified with their account's
 * distinct id, the one the API's service events carry, so onboarding, the bank key wizard and
 * every screen view join their `signup` and activation events as one person. Anyone else stays
 * anonymous. The id comes from the server (`GET /v1/user/me/service-analytics`, `distinctId`),
 * which gives none once they turned analytics off or for the shared demo account.
 *
 * - a string: identify as that id;
 * - `null`: anonymous (reset if the events currently belong to someone);
 * - `undefined`: not known yet (the server has not answered); leave things as they are.
 */
export type AnalyticsIdentityTarget = null | string | undefined;

export function analyticsIdentityFor(input: {
  readonly consent: AnalyticsConsent;
  readonly serviceAnalytics: undefined | { readonly distinctId?: null | string };
  readonly signedIn: boolean;
}): AnalyticsIdentityTarget {
  if (input.consent !== "granted" || !input.signedIn) return null;
  if (!input.serviceAnalytics) return undefined;
  return input.serviceAnalytics.distinctId ?? null;
}

/** The part of posthog-js identity uses. */
export interface PostHogIdentityClient {
  get_distinct_id(): string;
  get_property(name: string): unknown;
  identify(distinctId: string): void;
  reset(): void;
}

/** Brings posthog-js in line with the target, sending nothing when it already is. */
export function applyAnalyticsIdentity(
  posthog: PostHogIdentityClient,
  target: AnalyticsIdentityTarget,
): void {
  if (target === undefined) return;
  if (target === null) {
    if (posthog.get_property("$user_state") === "identified") posthog.reset();
    return;
  }
  if (posthog.get_distinct_id() !== target) {
    // Keep an anonymous first signup's attribution, but never merge two signed-in accounts.
    if (posthog.get_property("$user_state") === "identified") posthog.reset();
    posthog.identify(target);
  }
}
