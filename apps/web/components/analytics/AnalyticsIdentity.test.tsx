// @vitest-environment jsdom
import assert from "node:assert/strict";

import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, test, vi } from "vitest";

import { setAnalyticsConsent } from "@/lib/analytics/consent";

import { AnalyticsIdentity } from "./AnalyticsIdentity";

const ACCOUNT_ID = "d429ca40-d20c-4c37-bfbd-f1dbaeced27a";

const mocked = vi.hoisted(() => ({
  env: { NEXT_PUBLIC_POSTHOG_KEY: "phc_key" } as { NEXT_PUBLIC_POSTHOG_KEY?: string },
  posthog: {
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
  serviceAnalytics: { enabled: false as boolean | undefined, data: undefined as undefined | { distinctId: null | string } },
  user: null as null | { id: string },
}));

vi.mock("@/lib/utils/env", () => ({ env: mocked.env }));
vi.mock("posthog-js", () => ({ default: mocked.posthog }));
vi.mock("@/lib/auth/user-context", () => ({ useUser: () => mocked.user }));
vi.mock("@/lib/api/service-analytics/useServiceAnalytics", () => ({
  useServiceAnalytics: (options: { enabled?: boolean }) => {
    mocked.serviceAnalytics.enabled = options.enabled;
    return { data: options.enabled ? mocked.serviceAnalytics.data : undefined };
  },
}));

beforeEach(() => {
  vi.stubEnv("NODE_ENV", "production");
  window.localStorage.clear();
  mocked.posthog.distinctId = "019d5d0b-d629-73b4-a00a-901f7c2392e9";
  mocked.posthog.identified = false;
  mocked.serviceAnalytics.data = { distinctId: ACCOUNT_ID };
  mocked.user = { id: ACCOUNT_ID };
});

afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
});

test("a signed-in person's events carry their account's id once they opt in, and go anonymous when they withdraw", () => {
  const view = render(<AnalyticsIdentity />);
  assert.equal(mocked.posthog.identified, false);
  assert.equal(mocked.serviceAnalytics.enabled, false);

  act(() => setAnalyticsConsent("granted"));
  assert.equal(mocked.posthog.get_distinct_id(), ACCOUNT_ID);

  act(() => setAnalyticsConsent("denied"));
  assert.equal(mocked.posthog.identified, false);
  view.unmount();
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
  setAnalyticsConsent("granted");
  mocked.serviceAnalytics.data = { distinctId: null };

  render(<AnalyticsIdentity />);

  assert.equal(mocked.posthog.identified, false);
});
