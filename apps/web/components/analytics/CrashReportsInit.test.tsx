// @vitest-environment jsdom
import assert from "node:assert/strict";

import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, test, vi } from "vitest";

import { setCrashReportsConsent } from "@/lib/analytics/consent";

import { CrashReportsInit } from "./CrashReportsInit";

const sentry = vi.hoisted(() => ({ init: vi.fn(), stop: vi.fn() }));
vi.mock("@/lib/utils/sentry-enabled", () => ({ SENTRY_CLIENT_ENABLED: true }));
vi.mock("@/lib/utils/sentry-client", () => ({
  initClientSentry: sentry.init,
  stopClientSentry: sentry.stop,
}));

beforeEach(() => window.localStorage.clear());
afterEach(cleanup);

test("crash reports run by default, stop when turned off and start again when turned on", async () => {
  render(<CrashReportsInit />);
  await vi.waitFor(() => assert.equal(sentry.init.mock.calls.length, 1));

  act(() => setCrashReportsConsent("denied"));
  await vi.waitFor(() => assert.equal(sentry.stop.mock.calls.length, 1));

  act(() => setCrashReportsConsent("granted"));
  await vi.waitFor(() => assert.equal(sentry.init.mock.calls.length, 2));
});
