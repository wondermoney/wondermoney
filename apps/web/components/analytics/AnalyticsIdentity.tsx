"use client";

import posthog from "posthog-js";
import { useEffect, useRef } from "react";

import {
  clearUnsaved,
  getUnsaved,
  syncTelemetryFromAccount,
  useAnalyticsConsent,
} from "@/lib/analytics/consent";
import {
  analyticsIdentityFor,
  applyAnalyticsIdentity,
} from "@/lib/analytics/identity";
import { useTelemetryHold } from "@/lib/analytics/telemetry-hold";
import {
  useServiceAnalytics,
  useUpdateServiceAnalytics,
} from "@/lib/api/service-analytics/useServiceAnalytics";
import { useUser } from "@/lib/auth/user-context";
import { isAnalyticsEnabled } from "@/lib/utils/analytics-enabled";
import { SENTRY_CLIENT_ENABLED } from "@/lib/utils/sentry-enabled";

/**
 * While a person is signed in, their account holds their analytics and crash report switches: this
 * copies them to the browser (`syncTelemetryFromAccount`), so a switch turned off on another device
 * or in the mobile app applies here too, and identifies them in PostHog with their account's
 * distinct id while analytics are on. Sign-out, analytics turned off or an objection make the events
 * anonymous again (`lib/analytics/identity.ts`). The shared demo account's switches are this
 * browser's own: nothing is copied from it. A switch turned off here whose save failed is saved
 * again, once per page, when the account answers. Mounted beside AnalyticsInit, after it, so
 * PostHog is loaded first.
 */
export function AnalyticsIdentity() {
  const signedIn = useUser() !== null;
  const asks = signedIn && (isAnalyticsEnabled() || SENTRY_CLIENT_ENABLED);
  const { data } = useServiceAnalytics({ enabled: asks });
  const demo = useTelemetryHold()?.demo ?? false;
  const update = useUpdateServiceAnalytics();
  const retried = useRef(false);

  useEffect(() => {
    if (!asks || demo || typeof data?.enabled !== "boolean") return;
    syncTelemetryFromAccount(data);
    const unsaved = getUnsaved();
    if (unsaved.length === 0 || retried.current) return;
    retried.current = true;
    for (const which of unsaved) {
      const saved = which === "analytics" ? data.enabled : data.crashReportsEnabled;
      if (saved === false) {
        clearUnsaved(which);
        continue;
      }
      update.mutate(
        which === "analytics" ? { enabled: false } : { crashReportsEnabled: false },
        { onSuccess: () => clearUnsaved(which) },
      );
    }
    // `update` is a new object every render; the effect follows the account's answer.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [asks, data, demo]);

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
