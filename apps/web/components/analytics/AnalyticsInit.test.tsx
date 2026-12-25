// @vitest-environment jsdom
import assert from "node:assert/strict";

import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, test, vi } from "vitest";

import {
  ANALYTICS_CONSENT_KEY,
  setAnalyticsConsent,
  setGoogleTagsConsent,
} from "@/lib/analytics/consent";

import { AnalyticsInit } from "./AnalyticsInit";

const mocked = vi.hoisted(() => ({
  env: {} as {
    NEXT_PUBLIC_GTM_ID?: string;
    NEXT_PUBLIC_POSTHOG_KEY?: string;
    NEXT_PUBLIC_VERCEL_ENV?: string;
  },
  posthog: {
    __loaded: false,
    identify: vi.fn(),
    init: vi.fn(),
    startSessionRecording: vi.fn(),
    stopSessionRecording: vi.fn(),
    opt_in_capturing: vi.fn(),
    opt_out_capturing: vi.fn(),
    reset: vi.fn(),
  },
}));

vi.mock("@/lib/utils/env", () => ({ env: mocked.env }));
vi.mock("posthog-js", () => ({ default: mocked.posthog }));
vi.mock("@/lib/auth/user-context", () => ({ useUser: () => null }));
const hold = vi.hoisted(() => ({ analytics: false }));
vi.mock("@/lib/analytics/telemetry-hold", () => ({
  useTelemetryHold: () => ({ analytics: hold.analytics, crashReports: false, demo: false }),
}));

const trackerScripts = () =>
  [...document.querySelectorAll("script")].filter((script) =>
    /googletagmanager\.com|posthog\.com/.test(script.src),
  );

beforeEach(() => {
  vi.stubEnv("NODE_ENV", "production");
  mocked.posthog.init.mockReset();
  mocked.posthog.startSessionRecording.mockReset();
  mocked.posthog.identify.mockClear();
  mocked.posthog.opt_out_capturing.mockClear();
  mocked.posthog.reset.mockClear();
  mocked.posthog.__loaded = false;
  hold.analytics = false;
  window.localStorage.clear();
});

test("a first session starts usage analytics with no prompt, without replay or person properties, and turning them off blocks events", () => {
  mocked.env.NEXT_PUBLIC_POSTHOG_KEY = "phc_key";
  mocked.env.NEXT_PUBLIC_GTM_ID = "GTM-TEST123";
  mocked.posthog.init.mockImplementation(() => {
    mocked.posthog.__loaded = true;
  });
  render(<AnalyticsInit />);

  const options = mocked.posthog.init.mock.calls[0]?.[1];
  assert.equal(options.disable_session_recording, true);
  // The address's campaign parameters stay off every event (`email_link_opened` names an email's).
  assert.equal(options.save_campaign_params, false);
  // Profiles only for an identified person (AnalyticsIdentity), never on init alone.
  assert.equal(options.person_profiles, "identified_only");
  assert.equal(mocked.posthog.startSessionRecording.mock.calls.length, 0);
  assert.equal(mocked.posthog.identify.mock.calls.length, 0);
  // Google Tag Manager is not part of the default: it waits for its own switch.
  assert.equal(trackerScripts().length, 0);
  const event = { event: "account_added", properties: {} };
  assert.equal(options.before_send(event), event);
  // Every event says which app, surface and deployment sent it.
  assert.deepEqual(event.properties, {
    app: "wondermoney",
    environment: "production",
    surface: "web",
  });
  const leaky = {
    event: "account_delete",
    properties: {
      $current_url: "https://app.example.com/en/accounts/12",
      $session_entry_url: "https://app.example.com/en/join?token=abc",
      $session_entry_pathname: "/en/join",
      $session_id: "s1",
      accountKey: 12,
      data: { amount: 5 },
    },
  };
  assert.deepEqual(options.before_send(leaky).properties, {
    $session_id: "s1",
    app: "wondermoney",
    environment: "production",
    surface: "web",
  });
  const identify = {
    event: "$identify",
    properties: { $anon_distinct_id: "019d5d0b-d629-73b4-a00a-901f7c2392e9" },
    $set: { email: "person@example.com" },
    $set_once: { $initial_current_url: "https://app.example.com/en/join?token=abc" },
  };
  const sent = options.before_send(identify);
  assert.equal(sent.properties.$anon_distinct_id, "019d5d0b-d629-73b4-a00a-901f7c2392e9");
  assert.equal("$set" in sent, false);
  assert.equal("$set_once" in sent, false);
  // The one person property: the onboarding goals, from the event's own checked list.
  const goals = {
    event: "onboarding_goals_selected",
    properties: { goals: ["credit_card", "budget"] },
    $set: { email: "person@example.com" },
    $set_once: { $initial_current_url: "https://app.example.com/en/join?token=abc" },
  };
  const goalsSent = options.before_send(goals);
  assert.deepEqual(goalsSent.$set, { onboarding_goals: ["credit_card", "budget"] });
  assert.equal("$set_once" in goalsSent, false);
  const forgedGoals = {
    event: "onboarding_goals_selected",
    properties: { goals: ["person@example.com"] },
  };
  assert.equal("$set" in options.before_send(forgedGoals), false);

  const importFailure = {
    event: "import_failed",
    properties: {
      kind: "transactions",
      format: "pdf",
      step: "upload",
      phase: "presign",
      reason: "verification_required",
    },
  };
  assert.deepEqual(options.before_send(importFailure).properties, {
    kind: "transactions",
    format: "pdf",
    step: "upload",
    phase: "presign",
    reason: "verification_required",
    app: "wondermoney",
    environment: "production",
    surface: "web",
  });

  act(() => setAnalyticsConsent("denied"));
  assert.equal(options.before_send(event), null);
  assert.equal(options.before_send(importFailure), null);
  assert.equal(mocked.posthog.opt_out_capturing.mock.calls.length, 1);
  // The next events, if turned on again, start from a new random id.
  assert.equal(mocked.posthog.reset.mock.calls.length, 1);
});

test("a self-hosted instance sends straight to PostHog, not through wonder.money's proxy", () => {
  mocked.env.NEXT_PUBLIC_POSTHOG_KEY = "phc_key";
  render(<AnalyticsInit />);
  const options = mocked.posthog.init.mock.calls[0]?.[1];
  assert.equal(options.api_host, "https://eu.posthog.com");
  assert.equal(options.ui_host, "https://eu.posthog.com");
});

test("events from a staging deployment say so, and still carry the app and surface", () => {
  mocked.env.NEXT_PUBLIC_POSTHOG_KEY = "phc_key";
  mocked.env.NEXT_PUBLIC_VERCEL_ENV = "preview";
  try {
    render(<AnalyticsInit />);
    const options = mocked.posthog.init.mock.calls[0]?.[1];
    const event = {
      event: "feature_screen_viewed",
      properties: { screen: "home", app: "other", surface: "other" },
    };
    assert.deepEqual(options.before_send(event).properties, {
      screen: "home",
      app: "wondermoney",
      environment: "staging",
      surface: "web",
    });
  } finally {
    delete mocked.env.NEXT_PUBLIC_VERCEL_ENV;
  }
});

test("Google Tag Manager loads only once turned on, and goes with analytics", () => {
  mocked.env.NEXT_PUBLIC_GTM_ID = "GTM-TEST123";
  render(<AnalyticsInit />);
  assert.equal(trackerScripts().length, 0);

  act(() => setGoogleTagsConsent("granted"));
  assert.equal(trackerScripts().length, 1);

  act(() => setAnalyticsConsent("denied"));
  assert.equal(trackerScripts().length, 0);
});

test("waits, while it is held for a signed-in person's account, and starts once the account answers", () => {
  mocked.env.NEXT_PUBLIC_POSTHOG_KEY = "phc_key";
  hold.analytics = true;
  const view = render(<AnalyticsInit />);
  assert.equal(mocked.posthog.init.mock.calls.length, 0);

  hold.analytics = false;
  view.rerender(<AnalyticsInit />);
  assert.equal(mocked.posthog.init.mock.calls.length, 1);
});

test("a saved refusal survives a reload", () => {
  mocked.env.NEXT_PUBLIC_POSTHOG_KEY = "phc_key";
  setAnalyticsConsent("denied");
  render(<AnalyticsInit />);
  assert.equal(mocked.posthog.init.mock.calls.length, 0);
});

test("a refusal given to the earlier opt-in prompt still holds", () => {
  mocked.env.NEXT_PUBLIC_POSTHOG_KEY = "phc_key";
  window.localStorage.setItem(ANALYTICS_CONSENT_KEY, "denied");
  render(<AnalyticsInit />);
  assert.equal(mocked.posthog.init.mock.calls.length, 0);
});

test("unavailable consent storage leaves tracking off", () => {
  mocked.env.NEXT_PUBLIC_POSTHOG_KEY = "phc_key";
  const get = vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
    throw new DOMException("Blocked", "SecurityError");
  });
  render(<AnalyticsInit />);
  assert.equal(mocked.posthog.init.mock.calls.length, 0);
  get.mockRestore();
});

afterEach(() => {
  cleanup();
  document.head.innerHTML = "";
  vi.unstubAllEnvs();
  delete mocked.env.NEXT_PUBLIC_GTM_ID;
  delete mocked.env.NEXT_PUBLIC_POSTHOG_KEY;
});

// The self-hosting image is a production build; its default .env sets no keys.
test("a self-hosted instance with the default env loads no tracker", () => {
  render(<AnalyticsInit />);

  assert.deepEqual(trackerScripts(), []);
  assert.equal(mocked.posthog.init.mock.calls.length, 0);
});

test("a configured Google Tag Manager waits for its switch", () => {
  mocked.env.NEXT_PUBLIC_GTM_ID = "GTM-TEST123";

  render(<AnalyticsInit />);

  const scripts = trackerScripts();
  assert.equal(scripts.length, 0);
  assert.equal(mocked.posthog.init.mock.calls.length, 0);
});

test("a development build stays quiet with a key in .env.local", () => {
  vi.stubEnv("NODE_ENV", "development");
  mocked.env.NEXT_PUBLIC_POSTHOG_KEY = "phc_key";

  render(<AnalyticsInit />);

  assert.equal(mocked.posthog.init.mock.calls.length, 0);
});
