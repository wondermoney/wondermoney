// @vitest-environment jsdom
import assert from "node:assert/strict";

import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, test, vi } from "vitest";

import { setCrashReportsConsent } from "@/lib/analytics/consent";

import { CrashReportsInit } from "./CrashReportsInit";

const sentry = vi.hoisted(() => ({ init: vi.fn(), stop: vi.fn() }));
vi.mock("@/lib/utils/sentry-enabled", () => ({ SENTRY_CLIENT_ENABLED: true }));
const hold = vi.hoisted(() => ({ crashReports: false }));
vi.mock("@/lib/analytics/telemetry-hold", () => ({
  useTelemetryHold: () => ({ analytics: false, crashReports: hold.crashReports, demo: false }),
}));
vi.mock("@/lib/utils/sentry-client", () => ({
  initClientSentry: sentry.init,
  stopClientSentry: sentry.stop,
}));

beforeEach(() => {
  window.localStorage.clear();
  hold.crashReports = false;
  sentry.init.mockClear();
  sentry.stop.mockClear();
});
afterEach(cleanup);

test("crash reports run by default, stop when turned off and start again when turned on", async () => {
  render(<CrashReportsInit />);
  await vi.waitFor(() => assert.equal(sentry.init.mock.calls.length, 1));

  act(() => setCrashReportsConsent("denied"));
  await vi.waitFor(() => assert.equal(sentry.stop.mock.calls.length, 1));

  act(() => setCrashReportsConsent("granted"));
  await vi.waitFor(() => assert.equal(sentry.init.mock.calls.length, 2));
});

test("a signed-in person in a new browser gets no crash reports until the account answers", async () => {
  hold.crashReports = true;
  const view = render(<CrashReportsInit />);
  await new Promise((resolve) => setTimeout(resolve, 10));
  const before = sentry.init.mock.calls.length;
  assert.equal(before, 0);

  hold.crashReports = false;
  view.rerender(<CrashReportsInit />);
  await vi.waitFor(() => assert.equal(sentry.init.mock.calls.length, 1));
});

test("crash reports stop while the account's choice is awaited, and start again once it answers", async () => {
  const view = render(<CrashReportsInit />);
  await vi.waitFor(() => assert.equal(sentry.init.mock.calls.length, 1));

  // A visitor without a stored choice signs in: the account's choice is awaited again.
  hold.crashReports = true;
  view.rerender(<CrashReportsInit />);
  await vi.waitFor(() => assert.equal(sentry.stop.mock.calls.length, 1));

  hold.crashReports = false;
  view.rerender(<CrashReportsInit />);
  await vi.waitFor(() => assert.equal(sentry.init.mock.calls.length, 2));
});
