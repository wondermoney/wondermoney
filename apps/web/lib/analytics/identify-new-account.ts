import posthog from "posthog-js";

import { getAnalyticsConsent } from "./consent";
import { applyAnalyticsIdentity } from "./identity";

/**
 * Identifies a brand-new account before the page that created it navigates away, so that page's
 * own events (the signup screen, `signup_started`) join the person: the app keeps no PostHog
 * identity across page loads. Only with the app's analytics opt-in; a new account cannot have
 * objected yet. After the navigation, AnalyticsIdentity keeps it up from the session.
 */
export function identifyNewAccount(distinctId: string): void {
  try {
    if (getAnalyticsConsent() !== "granted" || !posthog.__loaded) return;
    applyAnalyticsIdentity(posthog, distinctId);
  } catch {
    // no-excuse-ok: catch -- analytics must never block authentication
  }
}
