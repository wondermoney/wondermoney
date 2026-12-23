// @vitest-environment jsdom
import assert from "node:assert/strict";

import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, test, vi } from "vitest";

import {
  getAnalyticsConsent,
  getCrashReportsConsent,
  getGoogleTagsConsent,
  getUnsaved,
  setAnalyticsConsent,
} from "@/lib/analytics/consent";

import enMessages from "../../messages/en/common.json";
import AnalyticsSettings from "./AnalyticsSettings";

const state = vi.hoisted(() => ({
  analytics: true,
  demo: false,
  isError: false,
  gtm: false,
  query: {} as Record<string, unknown>,
  mutate: vi.fn(),
  sentryDsn: "https://key@sentry.example.com/1" as null | string,
}));

vi.mock("@/lib/api/service-analytics/useServiceAnalytics", () => ({
  useServiceAnalytics: () => state.query,
  useUpdateServiceAnalytics: () => ({
    mutate: state.mutate,
    isPending: false,
    get isError() {
      return state.isError;
    },
    isSuccess: false,
  }),
}));
vi.mock("@/lib/analytics/telemetry-hold", () => ({
  useTelemetryHold: () => ({ analytics: false, crashReports: false, demo: state.demo }),
}));
vi.mock("@/lib/utils/analytics-enabled", () => ({
  isAnalyticsEnabled: () => state.analytics,
  isGtmEnabled: () => state.gtm,
}));
vi.mock("@/lib/utils/sentry-enabled", () => ({ SENTRY_CLIENT_ENABLED: true }));
vi.mock("@/lib/instance", () => ({
  instanceConfig: {
    get sentryDsn() {
      return state.sentryDsn;
    },
  },
}));

beforeEach(() => {
  window.localStorage.clear();
  state.analytics = true;
  state.demo = false;
  state.isError = false;
  state.gtm = false;
  state.sentryDsn = "https://key@sentry.example.com/1";
});

afterEach(() => {
  cleanup();
  state.mutate.mockReset();
});

function renderPanel(data: Record<string, unknown> = { available: true, crashReportsEnabled: true, enabled: true }, query = {}) {
  state.query = { data, isPending: false, isError: false, refetch: () => {}, ...query };
  render(
    <NextIntlClientProvider locale="en" messages={enMessages}>
      <AnalyticsSettings />
    </NextIntlClientProvider>,
  );
}

const switchNamed = (name: string) => screen.getByRole("switch", { name });

test("shows usage analytics and crash reports on by default", () => {
  renderPanel();

  assert.equal(switchNamed("Usage analytics").getAttribute("aria-checked"), "true");
  assert.equal(switchNamed("Crash reports").getAttribute("aria-checked"), "true");
});

test("turning usage analytics off stops them in this browser at once and saves it on the account", async () => {
  renderPanel();

  await userEvent.click(switchNamed("Usage analytics"));

  assert.equal(getAnalyticsConsent(), "denied");
  assert.deepEqual(state.mutate.mock.calls[0]?.[0], { enabled: false });
  assert.equal(switchNamed("Usage analytics").getAttribute("aria-checked"), "false");
});

test("turning crash reports off saves only that switch", async () => {
  renderPanel();

  await userEvent.click(switchNamed("Crash reports"));

  assert.equal(getCrashReportsConsent(), "denied");
  assert.equal(getAnalyticsConsent(), "granted");
  assert.deepEqual(state.mutate.mock.calls[0]?.[0], { crashReportsEnabled: false });
});

// A 403, a server error or no network: what the person turned off stays off.
test("a failed save of off leaves the switch off in this browser, and says it was not saved", async () => {
  state.mutate.mockImplementation((_body, options: { onError?: () => void }) => {
    state.isError = true;
    options.onError?.();
  });
  renderPanel();

  await userEvent.click(switchNamed("Crash reports"));

  assert.equal(getCrashReportsConsent(), "denied");
  assert.equal(switchNamed("Crash reports").getAttribute("aria-checked"), "false");
  assert.deepEqual(getUnsaved(), ["crashReports"]);
  assert.ok(screen.getByRole("alert"));
});

test("a failed save of on goes back to off", async () => {
  setAnalyticsConsent("denied");
  state.mutate.mockImplementation((_body, options: { onError?: () => void }) => options.onError?.());
  renderPanel({ available: true, crashReportsEnabled: true, enabled: false });

  await userEvent.click(switchNamed("Usage analytics"));

  assert.equal(getAnalyticsConsent(), "denied");
});

test("a saved off is no longer kept apart from the account's choice", async () => {
  state.mutate.mockImplementation((_body, options: { onSuccess?: () => void }) => options.onSuccess?.());
  renderPanel();

  await userEvent.click(switchNamed("Usage analytics"));

  assert.deepEqual(getUnsaved(), []);
});

// The shared demo account cannot change its settings on the server (403): the choice is the browser's.
test("on the demo account, the switches change this browser only", async () => {
  state.demo = true;
  renderPanel();

  await userEvent.click(switchNamed("Usage analytics"));
  await userEvent.click(switchNamed("Crash reports"));

  assert.equal(getAnalyticsConsent(), "denied");
  assert.equal(getCrashReportsConsent(), "denied");
  assert.equal(state.mutate.mock.calls.length, 0);
});

test("turning usage analytics back on saves it on the account", async () => {
  setAnalyticsConsent("denied");
  renderPanel({ available: true, crashReportsEnabled: true, enabled: false });

  await userEvent.click(switchNamed("Usage analytics"));

  assert.equal(getAnalyticsConsent(), "granted");
  assert.deepEqual(state.mutate.mock.calls[0]?.[0], { enabled: true });
});

test("Google Tag Manager is off until turned on, in this browser only", async () => {
  state.gtm = true;
  renderPanel();

  const toggle = switchNamed("Google Tag Manager");
  assert.equal(toggle.getAttribute("aria-checked"), "false");
  await userEvent.click(toggle);

  assert.equal(getGoogleTagsConsent(), "granted");
  assert.equal(state.mutate.mock.calls.length, 0);
});

test("shows nothing on a server with no analytics, no Sentry and no Google Tag Manager", () => {
  state.analytics = false;
  state.sentryDsn = null;
  renderPanel({ available: false, crashReportsEnabled: true, enabled: true });

  assert.equal(screen.queryByRole("switch"), null);
  assert.equal(screen.queryByText("Analytics and crash reports"), null);
});

test("a server that records service events still offers the analytics switch without PostHog in the app", () => {
  state.analytics = false;
  state.sentryDsn = null;
  renderPanel({ available: true, crashReportsEnabled: true, enabled: true });

  assert.ok(switchNamed("Usage analytics"));
  assert.equal(screen.queryByRole("switch", { name: "Crash reports" }), null);
});

test("offers to retry a failed availability check on a server-only analytics setup", async () => {
  state.analytics = false;
  state.sentryDsn = null;
  const refetch = vi.fn();
  renderPanel(undefined, { data: undefined, isError: true, refetch });

  assert.equal(screen.getByRole("alert").textContent?.includes(enMessages.analyticsSettings.loadError), true);
  await userEvent.click(screen.getByRole("button", { name: enMessages.analyticsSettings.retry }));
  assert.equal(refetch.mock.calls.length, 1);
});
