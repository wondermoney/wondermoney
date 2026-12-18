import posthog from "posthog-js";

import { getAnalyticsConsent } from "./consent";
import { isLandingVisitorId } from "./landing-attribution";

/**
 * The signup page's own anonymous PostHog id, to send with a signup, or undefined. The app keeps
 * no PostHog identity across page loads (`persistence: "memory"` in AnalyticsInit), and a Google
 * or single sign-on signup leaves the page before the account exists, so the page's
 * `signup_started` reaches the account only when the API links this id to it, as it links the
 * website visitor's (`docs/landing-attribution.md`). Only with the app's analytics opt-in, once
 * PostHog has started, and only an anonymous id: an identified page's id is an account's.
 */
export function getConsentedSignupVisitorId(): string | undefined {
  try {
    if (getAnalyticsConsent() !== "granted" || !posthog.__loaded) return undefined;
    const distinctId = posthog.get_distinct_id();
    return isLandingVisitorId(distinctId) ? distinctId : undefined;
  } catch {
    // no-excuse-ok: catch -- analytics must never block authentication
    return undefined;
  }
}
