"use client";

import { useEffect } from "react";

import { usePathname } from "@/i18n/navigation";
import { useAnalyticsConsent } from "@/lib/analytics/consent";
import { resolveFeatureScreen } from "@/lib/analytics/feature-screen";
import { track } from "@/lib/analytics/track";
import { useSessionStatus } from "@/lib/auth/user-context";
import { isAnalyticsEnabled } from "@/lib/utils/analytics-enabled";

/**
 * `feature_screen_viewed` on each navigation, in place of a pageview: the screen's identifier,
 * never its path (`lib/analytics/feature-screen.ts`). A route that is not counted sends nothing.
 */
export default function FeatureScreenView() {
  const pathname = usePathname();
  const consent = useAnalyticsConsent();
  // The capture queue discards anonymous events when a session resolves to
  // an account. Wait for its scope, then let the queue handle consent and SDK startup.
  const sessionPending = useSessionStatus() === "pending";

  useEffect(() => {
    if (sessionPending || consent !== "granted" || !isAnalyticsEnabled() || !pathname) return;
    const screen = resolveFeatureScreen(pathname);
    if (screen) track("feature_screen_viewed", { screen });
  }, [consent, pathname, sessionPending]);

  return null;
}
