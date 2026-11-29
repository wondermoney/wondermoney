"use client";

import { useEffect } from "react";

import { useCrashReportsConsent } from "@/lib/analytics/consent";
import { SENTRY_CLIENT_ENABLED } from "@/lib/utils/sentry-enabled";

/**
 * Applies a change to the crash report switch without a reload: Settings › Privacy, or the
 * account's choice arriving from the server (AnalyticsIdentity). The first page load is handled by
 * `instrumentation-client.ts`, before React, so early errors are caught.
 */
export function CrashReportsInit() {
  const consent = useCrashReportsConsent();

  useEffect(() => {
    if (!SENTRY_CLIENT_ENABLED || consent === null) return;
    void import("@/lib/utils/sentry-client")
      .then(({ initClientSentry, stopClientSentry }) =>
        consent === "granted" ? initClientSentry() : stopClientSentry(),
      )
      .catch(() => {});
  }, [consent]);

  return null;
}
