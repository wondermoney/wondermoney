// @vitest-environment jsdom
import assert from "node:assert/strict";

import { afterEach, beforeEach, test, vi } from "vitest";

import {
  captureWhenReady,
  setAnalyticsCaptureContext,
  subscribeToCaptureConsent,
} from "./capture-lifecycle";
import { setAnalyticsConsent } from "./consent";
import { track } from "./track";

const h = vi.hoisted(() => ({
  capture: vi.fn(),
  env: { NEXT_PUBLIC_POSTHOG_KEY: "phc_test" },
}));
vi.mock("posthog-js", () => ({
  default: { __loaded: true, capture: h.capture },
}));
vi.mock("@/lib/utils/env", () => ({ env: h.env }));

beforeEach(() => {
  vi.stubEnv("NODE_ENV", "production");
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-01T00:00:00Z"));
  window.localStorage.clear();
  h.capture.mockClear();
  setAnalyticsCaptureContext(undefined, "suppressed");
  setAnalyticsCaptureContext("account-a", "waiting");
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

test("startup buffering is bounded to 50 events and retains original timestamps and order", () => {
  for (let index = 0; index < 60; index += 1)
    captureWhenReady("onboarding_step_viewed", { index });
  assert.equal(h.capture.mock.calls.length, 0);
  vi.advanceTimersByTime(1000);
  setAnalyticsCaptureContext("account-a", "ready");
  assert.equal(h.capture.mock.calls.length, 50);
  assert.deepEqual(h.capture.mock.calls[0], [
    "onboarding_step_viewed",
    { index: 0 },
    { timestamp: new Date("2026-12-01T00:00:00Z") },
  ]);
  assert.deepEqual(h.capture.mock.calls[49]?.[1], { index: 49 });
});

test("an unresolved identity drops events older than 30 seconds", () => {
  captureWhenReady("onboarding_started", {});
  vi.advanceTimersByTime(30_001);
  captureWhenReady("onboarding_completed", {});
  setAnalyticsCaptureContext("account-a", "ready");
  assert.deepEqual(
    h.capture.mock.calls.map(([event]) => event),
    ["onboarding_completed"],
  );
});

test("off and on in a single render batch still discards events waiting for consent", () => {
  const unsubscribe = subscribeToCaptureConsent();
  try {
    captureWhenReady("onboarding_started", {});
    setAnalyticsConsent("denied");
    setAnalyticsConsent("granted");
    setAnalyticsCaptureContext("account-a", "ready");
    assert.equal(h.capture.mock.calls.length, 0);
  } finally {
    unsubscribe();
  }
});

test("switching accounts discards the old buffer and opt-out drops captures synchronously", () => {
  captureWhenReady("onboarding_started", {});
  setAnalyticsCaptureContext("account-b", "ready");
  assert.equal(h.capture.mock.calls.length, 0);
  setAnalyticsConsent("denied");
  captureWhenReady("onboarding_completed", {});
  assert.equal(h.capture.mock.calls.length, 0);
});

test("review activity obeys instance, consent and account suppression", () => {
  const send = () => {
    track("in_app_nudge_interacted", { nudge: "weekly_review", action: "shown" });
    track("in_app_nudge_interacted", { nudge: "monthly_review", action: "completed" });
  };
  setAnalyticsCaptureContext("account-a", "suppressed");
  send();
  setAnalyticsCaptureContext("account-a", "ready");
  setAnalyticsConsent("denied");
  send();
  setAnalyticsConsent("granted");
  vi.stubEnv("NODE_ENV", "development");
  send();
  assert.equal(h.capture.mock.calls.length, 0);
});
