// @vitest-environment jsdom
import assert from "node:assert/strict";

import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, test, vi } from "vitest";

import FeatureScreenView from "@/app/FeatureScreenView";
import {
  getAnalyticsConsent,
  getCrashReportsConsent,
  getUnsaved,
  markUnsaved,
  setAnalyticsConsent,
} from "@/lib/analytics/consent";

import { AnalyticsIdentity } from "./AnalyticsIdentity";

const ACCOUNT_ID = "d429ca40-d20c-4c37-bfbd-f1dbaeced27a";

const mocked = vi.hoisted(() => ({
  env: { NEXT_PUBLIC_POSTHOG_KEY: "phc_key" } as { NEXT_PUBLIC_POSTHOG_KEY?: string },
  pending: false,
  posthog: {
    capture: vi.fn(),
    __loaded: true,
    distinctId: "019d5d0b-d629-73b4-a00a-901f7c2392e9",
    identified: false,
    get_distinct_id() {
      return this.distinctId;
    },
    get_property(name: string) {
      return name === "$user_state" ? (this.identified ? "identified" : "anonymous") : undefined;
    },
    identify(id: string) {
      this.distinctId = id;
      this.identified = true;
    },
    reset() {
      this.distinctId = "019d5d0b-0000-7000-8000-000000000000";
      this.identified = false;
    },
  },
  serviceAnalytics: {
    enabled: false as boolean | undefined,
    data: undefined as undefined | { crashReportsEnabled?: boolean; distinctId: null | string; enabled: boolean },
  },
  user: null as null | { id: string },
  demo: false,
  mutate: vi.fn(),
}));

vi.mock("@/lib/utils/env", () => ({ env: mocked.env }));
vi.mock("posthog-js", () => ({ default: mocked.posthog }));
vi.mock("@/i18n/navigation", () => ({ usePathname: () => "/home" }));
vi.mock("@/lib/auth/user-context", () => ({
  useUser: () => mocked.user,
  useSessionStatus: () => mocked.pending ? "pending" : mocked.user ? "signed-in" : "signed-out",
}));
vi.mock("@/lib/api/service-analytics/useServiceAnalytics", () => ({
  useServiceAnalytics: (options: { enabled?: boolean }) => {
    mocked.serviceAnalytics.enabled = options.enabled;
    return { data: options.enabled ? mocked.serviceAnalytics.data : undefined };
  },
  useUpdateServiceAnalytics: () => ({ mutate: mocked.mutate }),
}));
vi.mock("@/lib/analytics/telemetry-hold", () => ({
  useTelemetryHold: () => ({ analytics: false, crashReports: false, demo: mocked.demo }),
}));

beforeEach(() => {
  vi.stubEnv("NODE_ENV", "production");
  window.localStorage.clear();
  mocked.posthog.distinctId = "019d5d0b-d629-73b4-a00a-901f7c2392e9";
  mocked.posthog.identified = false;
  mocked.serviceAnalytics.data = { crashReportsEnabled: true, distinctId: ACCOUNT_ID, enabled: true };
  mocked.user = { id: ACCOUNT_ID };
  mocked.demo = false;
  mocked.pending = false;
  mocked.posthog.capture.mockClear();
  mocked.mutate.mockReset();
});

afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
});

test("a signed-in person's events carry their account's id from the start, and go anonymous when they turn analytics off", () => {
  const view = render(<AnalyticsIdentity />);
  assert.equal(mocked.serviceAnalytics.enabled, true);
  assert.equal(mocked.posthog.get_distinct_id(), ACCOUNT_ID);

  act(() => setAnalyticsConsent("denied"));
  assert.equal(mocked.posthog.identified, false);
  view.unmount();
});

test("switches turned off on the account, on another device or in the mobile app, apply in this browser", () => {
  mocked.serviceAnalytics.data = { crashReportsEnabled: false, distinctId: null, enabled: false };

  render(<AnalyticsIdentity />);

  assert.equal(getAnalyticsConsent(), "denied");
  assert.equal(getCrashReportsConsent(), "denied");
  assert.equal(mocked.posthog.identified, false);
});

test("signed out, the browser keeps its own choices and asks the server nothing", () => {
  mocked.user = null;
  setAnalyticsConsent("denied");

  render(<AnalyticsIdentity />);

  assert.equal(mocked.serviceAnalytics.enabled, false);
  assert.equal(getAnalyticsConsent(), "denied");
});

test("signing out makes the next events anonymous", () => {
  setAnalyticsConsent("granted");
  const view = render(<AnalyticsIdentity />);
  assert.equal(mocked.posthog.get_distinct_id(), ACCOUNT_ID);

  mocked.user = null;
  view.rerender(<AnalyticsIdentity />);

  assert.equal(mocked.posthog.identified, false);
  assert.notEqual(mocked.posthog.get_distinct_id(), ACCOUNT_ID);
});

test("a person who objected to service analytics is never identified", () => {
  mocked.serviceAnalytics.data = { crashReportsEnabled: true, distinctId: null, enabled: false };

  render(<AnalyticsIdentity />);

  assert.equal(mocked.posthog.identified, false);
});

test("the shared demo account's choices are never copied into the browser", () => {
  mocked.demo = true;
  setAnalyticsConsent("denied");

  render(<AnalyticsIdentity />);

  assert.equal(getAnalyticsConsent(), "denied");
});

test("an off whose save failed stays off, and is saved again once the account answers", () => {
  setAnalyticsConsent("denied");
  markUnsaved("analytics");
  mocked.mutate.mockImplementation((_body, options: { onSuccess?: () => void }) => options.onSuccess?.());

  render(<AnalyticsIdentity />);

  assert.equal(getAnalyticsConsent(), "denied");
  assert.deepEqual(mocked.mutate.mock.calls[0]?.[0], { enabled: false });
  assert.deepEqual(getUnsaved(), []);
});

test.each(["enabled", "browser off", "account off"])(
  "the first screen waits for the session and the account choice (%s)",
  (choice) => {
    if (choice === "browser off") {
      setAnalyticsConsent("denied");
      markUnsaved("analytics");
    }
    mocked.pending = true;
    mocked.user = null;
    mocked.serviceAnalytics.data = undefined;
    const app = () => (
      <>
        <AnalyticsIdentity />
        <FeatureScreenView />
      </>
    );
    const view = render(app());
    mocked.pending = false;
    mocked.user = { id: ACCOUNT_ID };
    view.rerender(app());
    assert.equal(mocked.posthog.capture.mock.calls.length, 0);

    const enabled = choice !== "account off";
    mocked.serviceAnalytics.data = { enabled, distinctId: enabled ? ACCOUNT_ID : null };
    view.rerender(app());
    view.rerender(app());
    assert.deepEqual(
      mocked.posthog.capture.mock.calls.map(([event, properties]) => [event, properties]),
      choice === "enabled" ? [["feature_screen_viewed", { screen: "dashboard" }]] : [],
    );
  },
);
