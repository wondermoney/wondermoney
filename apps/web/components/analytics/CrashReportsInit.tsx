"use client";

import { useEffect } from "react";

import { useCrashReportsConsent } from "@/lib/analytics/consent";
import { useTelemetryHold } from "@/lib/analytics/telemetry-hold";
import { SENTRY_CLIENT_ENABLED } from "@/lib/utils/sentry-enabled";

/**
 * Applies a change to the crash report switch without a reload: Settings › Privacy, or the
 * account's choice arriving from the server (AnalyticsIdentity). With a choice stored in this
 * browser, the first page load is handled by `instrumentation-client.ts`, before React, so early
 * errors are caught; without one, Sentry starts here, once a signed-in person's account has
 * answered (`useTelemetryHold`). Crash reports stop while that answer is awaited, such as when a
 * visitor without a stored choice signs in.
 */
export function CrashReportsInit() {
  const consent = useCrashReportsConsent();
  const held = useTelemetryHold()?.crashReports ?? true;

  useEffect(() => {
    if (!SENTRY_CLIENT_ENABLED || consent === null) return;
    const on = consent === "granted" && !held;
    void import("@/lib/utils/sentry-client")
      .then(({ initClientSentry, stopClientSentry }) =>
        on ? initClientSentry() : stopClientSentry(),
      )
      .catch(() => {});
  }, [consent, held]);

  return null;
}
