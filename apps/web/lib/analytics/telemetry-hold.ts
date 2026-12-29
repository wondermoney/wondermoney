"use client";

import { useProfileField } from "@/lib/api/user/useProfile";
import { useIsProvisioning } from "@/lib/auth/provisioning";
import { useSessionStatus } from "@/lib/auth/user-context";

import { useStoredChoices } from "./consent";

export interface TelemetryHold {
  /** PostHog waits: nothing is captured until this is false. */
  readonly analytics: boolean;
  readonly crashReports: boolean;
  /** The shared demo account, whose switches are this browser's own and never saved on it. */
  readonly demo: boolean;
}

/**
 * Whether PostHog and Sentry must wait before starting in this browser. A switch with a choice
 * stored here (the person's own, or the account's last copy) never waits. Without one, a signed-out
 * visitor starts at once (on by default) and a signed-in person waits for their account's choice
 * (AnalyticsIdentity copies it here), so a switch they turned off in another browser or in the
 * mobile app is never ignored by a new one. The demo account's choices are the browser's own, so
 * it starts at once too. `null` while rendering on the server.
 */
export function useTelemetryHold(): null | TelemetryHold {
  const stored = useStoredChoices();
  const session = useSessionStatus();
  const provisioning = useIsProvisioning();
  const demo = useProfileField((profile) => profile.demo === true, {
    enabled: session === "signed-in" && !provisioning,
  });
  if (stored === null) return null;
  const waitsForAccount =
    session === "pending" || (session === "signed-in" && demo.data !== true);
  return {
    analytics: !stored.analytics && waitsForAccount,
    crashReports: !stored.crashReports && waitsForAccount,
    demo: demo.data === true,
  };
}
