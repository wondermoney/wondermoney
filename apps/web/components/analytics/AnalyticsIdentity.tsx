"use client";

import posthog from "posthog-js";
import { useEffect, useRef } from "react";

import {
  setAnalyticsCaptureContext,
  subscribeToCaptureConsent,
} from "@/lib/analytics/capture-lifecycle";
import {
  clearUnsaved,
  getAnalyticsConsent,
  getUnsaved,
  syncTelemetryFromAccount,
  useAnalyticsConsent,
} from "@/lib/analytics/consent";
import {
  analyticsIdentityFor,
  applyAnalyticsIdentity,
} from "@/lib/analytics/identity";
import { useAnalyticsReady } from "@/lib/analytics/readiness";
import { useTelemetryHold } from "@/lib/analytics/telemetry-hold";
import { useWelcomeVisit } from "@/lib/analytics/use-welcome-visit";
import {
  useServiceAnalytics,
  useUpdateServiceAnalytics,
} from "@/lib/api/service-analytics/useServiceAnalytics";
import { useIsProvisioning } from "@/lib/auth/provisioning";
import { useSessionStatus, useUser } from "@/lib/auth/user-context";
import { isAnalyticsEnabled } from "@/lib/utils/analytics-enabled";
import { SENTRY_CLIENT_ENABLED } from "@/lib/utils/sentry-enabled";

/**
 * While a person is signed in, their account holds their analytics and crash report switches: this
 * copies them to the browser (`syncTelemetryFromAccount`), so a switch turned off on another device
 * or in the mobile app applies here too, and identifies them in PostHog with their account's
 * distinct id while analytics are on. Sign-out, analytics turned off or an objection make the events
 * anonymous again (`lib/analytics/identity.ts`). The shared demo account's switches are this
 * browser's own: nothing is copied from it. A switch turned off here whose save failed is saved
 * again, once per page, when the account answers. SDK readiness is observed separately: an
 * account answer can change the identity target while AnalyticsInit is still held.
 */
export function AnalyticsIdentity() {
  const userId = useUser()?.id;
  const session = useSessionStatus();
  const signedIn = userId !== undefined;
  const asks = signedIn && (isAnalyticsEnabled() || SENTRY_CLIENT_ENABLED);
  const provisioning = useIsProvisioning();
  const { data } = useServiceAnalytics({ enabled: asks && !provisioning });
  const hold = useTelemetryHold();
  const demo = hold?.demo ?? false;
  const update = useUpdateServiceAnalytics();
  const retried = useRef(false);
  const previousUser = useRef(userId);
  const ready = useAnalyticsReady();
  const held = hold?.analytics ?? true;

  useEffect(() => {
    if (!asks || demo || typeof data?.enabled !== "boolean") return;
    syncTelemetryFromAccount(data);
    const unsaved = getUnsaved();
    if (unsaved.length === 0 || retried.current) return;
    retried.current = true;
    for (const which of unsaved) {
      const saved =
        which === "analytics" ? data.enabled : data.crashReportsEnabled;
      if (saved === false) {
        clearUnsaved(which);
        continue;
      }
      update.mutate(
        which === "analytics"
          ? { enabled: false }
          : { crashReportsEnabled: false },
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
    if (previousUser.current !== userId) {
      // The new account must never inherit the old one's identity while its answer is pending.
      if (previousUser.current !== undefined && posthog.__loaded)
        posthog.reset();
      previousUser.current = userId;
    }
    const scope = session === "pending" ? "pending" : (userId ?? "signed-out");
    const suppressed =
      !isAnalyticsEnabled() ||
      getAnalyticsConsent() !== "granted" ||
      (!demo && data?.enabled === false);
    if (posthog.__loaded)
      applyAnalyticsIdentity(posthog, suppressed || demo ? null : target);
    const waiting =
      !ready || held || session === "pending" || target === undefined;
    setAnalyticsCaptureContext(
      scope,
      suppressed ? "suppressed" : waiting ? "waiting" : "ready",
    );
  }, [target, consent, ready, held, userId, session, demo, data?.enabled]);

  useEffect(
    () => () => setAnalyticsCaptureContext(undefined, "suppressed"),
    [],
  );
  useEffect(subscribeToCaptureConsent, []);
  useWelcomeVisit(
    session === "pending" ? "pending" : (userId ?? "signed-out"),
    demo ||
      provisioning ||
      consent === "denied" ||
      data?.enabled === false ||
      (data && (!data.available || !userId || data.distinctId !== userId))
      ? "suppressed"
      : !ready || held || !target || !data?.enabled || consent !== "granted"
        ? "waiting"
        : "ready",
  );

  return null;
}
