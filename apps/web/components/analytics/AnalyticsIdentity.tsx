"use client";

import posthog from "posthog-js";
import { useEffect } from "react";

import {
  syncTelemetryFromAccount,
  useAnalyticsConsent,
} from "@/lib/analytics/consent";
import {
  analyticsIdentityFor,
  applyAnalyticsIdentity,
} from "@/lib/analytics/identity";
import { useServiceAnalytics } from "@/lib/api/service-analytics/useServiceAnalytics";
import { useUser } from "@/lib/auth/user-context";
import { isAnalyticsEnabled } from "@/lib/utils/analytics-enabled";
import { SENTRY_CLIENT_ENABLED } from "@/lib/utils/sentry-enabled";

/**
 * While a person is signed in, their account holds their analytics and crash report switches: this
 * copies them to the browser (`syncTelemetryFromAccount`), so a switch turned off on another device
 * or in the mobile app applies here too, and identifies them in PostHog with their account's
 * distinct id while analytics are on. Sign-out, analytics turned off or an objection make the events
 * anonymous again (`lib/analytics/identity.ts`). Mounted beside AnalyticsInit, after it, so PostHog
 * is loaded first.
 */
export function AnalyticsIdentity() {
  const signedIn = useUser() !== null;
  const asks = signedIn && (isAnalyticsEnabled() || SENTRY_CLIENT_ENABLED);
  const { data } = useServiceAnalytics({ enabled: asks });

  useEffect(() => {
    if (asks && typeof data?.enabled === "boolean")
      syncTelemetryFromAccount(data);
  }, [asks, data]);

  const consent = useAnalyticsConsent();
  const target = analyticsIdentityFor({
    consent,
    serviceAnalytics: asks ? data : undefined,
    signedIn,
  });

  useEffect(() => {
    if (!isAnalyticsEnabled() || !posthog.__loaded) return;
    applyAnalyticsIdentity(posthog, target);
  }, [target, consent]);

  return null;
}
