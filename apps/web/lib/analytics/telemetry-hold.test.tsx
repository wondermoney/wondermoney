// @vitest-environment jsdom
import assert from "node:assert/strict";

import { cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, test, vi } from "vitest";

import { setAnalyticsConsent, syncTelemetryFromAccount } from "./consent";
import { useTelemetryHold } from "./telemetry-hold";

const state = vi.hoisted(() => ({
  demo: undefined as boolean | undefined,
  session: "pending" as "pending" | "signed-in" | "signed-out",
}));
vi.mock("@/lib/auth/user-context", () => ({ useSessionStatus: () => state.session }));
vi.mock("@/lib/api/user/useProfile", () => ({
  useProfileField: () => ({ data: state.demo }),
}));

beforeEach(() => {
  window.localStorage.clear();
  state.demo = undefined;
});
afterEach(cleanup);

const hold = () => renderHook(() => useTelemetryHold()).result.current;

test("a signed-out visitor in a new browser starts at once", () => {
  state.session = "signed-out";
  assert.deepEqual(hold(), { analytics: false, crashReports: false, demo: false });
});

test("a signed-in person in a new browser waits for the account, and starts once its choice is copied here", () => {
  state.session = "signed-in";
  state.demo = false;
  assert.deepEqual(hold(), { analytics: true, crashReports: true, demo: false });

  syncTelemetryFromAccount({ crashReportsEnabled: true, enabled: true });
  assert.deepEqual(hold(), { analytics: false, crashReports: false, demo: false });
});

test("nothing starts before the session is known", () => {
  state.session = "pending";
  assert.equal(hold()?.analytics, true);
});

test("a choice already stored in this browser never waits", () => {
  state.session = "signed-in";
  setAnalyticsConsent("granted");
  assert.equal(hold()?.analytics, false);
  assert.equal(hold()?.crashReports, true);
});

test("the demo account's switches are the browser's own, so it does not wait for the account", () => {
  state.session = "signed-in";
  state.demo = true;
  assert.deepEqual(hold(), { analytics: false, crashReports: false, demo: true });
});
