// This file configures the initialization of Sentry on the client.
// The config you add here will be used whenever a users loads a page in their browser.
// https://docs.sentry.io/platforms/javascript/guides/nextjs/

// First, so it is set before any schema parses.
import "@/lib/security/zod-jitless";
// Before React renders a number.
import "@/i18n/portuguese-numbers";

import {
  getCrashReportsConsent,
  hasStoredChoice,
} from "@/lib/analytics/consent";
import { SENTRY_CLIENT_ENABLED } from "@/lib/utils/sentry-enabled";

// Crash reports are on unless the person turned them off in Settings › Privacy. Without a choice
// stored in this browser, CrashReportsInit starts Sentry once it knows whether a signed-in
// person's account turned them off; it also applies a change after the page loaded.
if (
  SENTRY_CLIENT_ENABLED &&
  hasStoredChoice("crashReports") &&
  getCrashReportsConsent() === "granted"
) {
  void import("@/lib/utils/sentry-client")
    .then(({ initClientSentry }) => {
      initClientSentry();
    })
    .catch(() => {});
}

export async function onRouterTransitionStart(
  ...args: any[]
) {
  if (!SENTRY_CLIENT_ENABLED) return;
  const { captureRouterTransitionStart } = await import("@/lib/utils/sentry-client");
  return (captureRouterTransitionStart as (...args: any[]) => any)(...args);
}
