import posthog from "posthog-js";

import { isAnalyticsEnabled } from "@/lib/utils/analytics-enabled";

import { getAnalyticsConsent, subscribeToTelemetryChoices } from "./consent";

type CaptureState = "waiting" | "ready" | "suppressed";
type PendingEvent = {
  event: string;
  properties: Record<string, unknown>;
  timestamp: Date;
};
const MAX_PENDING = 50;
const MAX_AGE_MS = 30_000;
let scope: string | undefined;
let state: CaptureState = "waiting";
let pending: PendingEvent[] = [];

/** Only AnalyticsIdentity releases events, after applying the account's consent and identity. */
export function setAnalyticsCaptureContext(
  nextScope: string | undefined,
  nextState: CaptureState,
) {
  // Resolving a session check as signed out keeps the same anonymous visitor.
  const resolvedAsSignedOut = scope === "pending" && nextScope === "signed-out";
  if (nextState === "suppressed" || (scope !== nextScope && !resolvedAsSignedOut))
    pending = [];
  scope = nextScope;
  state = nextState;
  if (state !== "ready") return;
  const events = pending;
  pending = [];
  for (const event of events) {
    if (Date.now() - event.timestamp.getTime() <= MAX_AGE_MS) send(event);
  }
}

/** Use the existing consent notifications so even off/on in one React batch discards the wait. */
export function subscribeToCaptureConsent() {
  return subscribeToTelemetryChoices(() => {
    if (getAnalyticsConsent() !== "granted") pending = [];
  });
}

function allowed() {
  return isAnalyticsEnabled() && getAnalyticsConsent() === "granted";
}

function send({ event, properties, timestamp }: PendingEvent) {
  if (allowed() && posthog.__loaded)
    posthog.capture(event, properties, { timestamp });
}

/** A short, memory-only wait for the SDK/account answer; never replay across accounts or opt-out. */
export function captureWhenReady(
  event: string,
  properties: Readonly<Record<string, unknown>> = {},
) {
  if (!allowed()) {
    pending = [];
    return;
  }
  if (state === "suppressed") return;
  const entry = { event, properties: { ...properties }, timestamp: new Date() };
  if (state === "ready") send(entry);
  else {
    pending = pending.filter(
      (item) => Date.now() - item.timestamp.getTime() <= MAX_AGE_MS,
    );
    if (pending.length < MAX_PENDING) pending.push(entry);
  }
}
