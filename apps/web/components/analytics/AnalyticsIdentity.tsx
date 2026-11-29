"use client";

import posthog from "posthog-js";
import { useEffect } from "react";

import { useAnalyticsConsent } from "@/lib/analytics/consent";
import {
  analyticsIdentityFor,
  applyAnalyticsIdentity,
} from "@/lib/analytics/identity";
import { useServiceAnalytics } from "@/lib/api/service-analytics/useServiceAnalytics";
import { useUser } from "@/lib/auth/user-context";
import { isAnalyticsEnabled } from "@/lib/utils/analytics-enabled";

/**
 * Identifies the signed-in person in PostHog with their account's distinct id as soon as there is
 * a session, and makes the events anonymous again on sign-out, a withdrawn opt-in or an objection
 * (`lib/analytics/identity.ts`). Mounted beside AnalyticsInit, after it, so PostHog is loaded first.
 */
export function AnalyticsIdentity() {
  const consent = useAnalyticsConsent();
  const signedIn = useUser() !== null;
  const asks = isAnalyticsEnabled() && consent === "granted" && signedIn;
  const { data } = useServiceAnalytics({ enabled: asks });
  const target = analyticsIdentityFor({ consent, serviceAnalytics: data, signedIn });

  useEffect(() => {
    if (!isAnalyticsEnabled() || !posthog.__loaded) return;
    applyAnalyticsIdentity(posthog, target);
  }, [target, consent]);

  return null;
}
