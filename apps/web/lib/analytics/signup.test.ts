import assert from "node:assert/strict";

import { afterEach, beforeEach, describe, it, vi } from "vitest";

import { ANALYTICS_CONSENT_KEY, GOOGLE_TAGS_KEY } from "./consent";
import { captureSignupFunnelEvent, SIGNUP_FUNNEL_EVENTS } from "./signup";
import { track } from "./track";

vi.mock("./track", () => ({ track: vi.fn() }));

const tracked = vi.mocked(track);
const consentValue = { [ANALYTICS_CONSENT_KEY]: "on", [GOOGLE_TAGS_KEY]: "on" };

let originalAnalyticsFlag: string | undefined;
let originalWindow: PropertyDescriptor | undefined;

function givenWindow(dataLayer: unknown[], stored: Record<string, string>) {
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: { dataLayer, localStorage: { getItem: (key: string) => stored[key] ?? null } },
  });
}

beforeEach(() => {
  originalAnalyticsFlag = process.env.NEXT_PUBLIC_ENABLE_ANALYTICS;
  originalWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
  process.env.NEXT_PUBLIC_ENABLE_ANALYTICS = "1";
  tracked.mockReset();
});

afterEach(() => {
  if (originalAnalyticsFlag === undefined) {
    delete process.env.NEXT_PUBLIC_ENABLE_ANALYTICS;
  } else {
    process.env.NEXT_PUBLIC_ENABLE_ANALYTICS = originalAnalyticsFlag;
  }

  if (originalWindow) {
    Object.defineProperty(globalThis, "window", originalWindow);
  } else {
    Reflect.deleteProperty(globalThis, "window");
  }
});

describe("signup analytics", () => {
  it("sends neither an event nor a tag-manager event with analytics turned off", () => {
    const dataLayer: unknown[] = [];
    givenWindow(dataLayer, { [ANALYTICS_CONSENT_KEY]: "off", [GOOGLE_TAGS_KEY]: "on" });

    captureSignupFunnelEvent(SIGNUP_FUNNEL_EVENTS.started);
    captureSignupFunnelEvent(SIGNUP_FUNNEL_EVENTS.submitClicked, { method: "google" });

    assert.equal(tracked.mock.calls.length, 0);
    assert.deepEqual(dataLayer, []);
  });

  it("sends PostHog its steps by default, and the tag manager nothing until it is turned on", () => {
    const dataLayer: unknown[] = [];
    givenWindow(dataLayer, {});

    captureSignupFunnelEvent(SIGNUP_FUNNEL_EVENTS.started);

    assert.deepEqual(tracked.mock.calls, [["signup_started"]]);
    assert.deepEqual(dataLayer, []);
  });

  it("passes from_demo on signup_started when opened from the demo banner", () => {
    givenWindow([], {});

    captureSignupFunnelEvent(SIGNUP_FUNNEL_EVENTS.started, { from_demo: true });

    assert.deepEqual(tracked.mock.calls, [
      ["signup_started", { from_demo: true }],
    ]);
  });

  it("sends PostHog only the catalogue's steps, and every step to the tag manager", () => {
    const dataLayer: unknown[] = [];
    givenWindow(dataLayer, consentValue);

    captureSignupFunnelEvent(SIGNUP_FUNNEL_EVENTS.started, { locale: "pt" });
    captureSignupFunnelEvent(SIGNUP_FUNNEL_EVENTS.submitClicked, {
      locale: "pt",
      method: "email",
    });
    captureSignupFunnelEvent(SIGNUP_FUNNEL_EVENTS.submitFailed, {
      failure_category: "recaptcha",
      locale: "pt",
    });
    captureSignupFunnelEvent(SIGNUP_FUNNEL_EVENTS.completed, {
      method: "email",
      source: "signup_form",
    });

    assert.deepEqual(tracked.mock.calls, [
      ["signup_started"],
      ["signup_submitted", { method: "email" }],
      ["signup_failed", { reason: "recaptcha" }],
    ]);
    assert.deepEqual(dataLayer, [
      { event: "signup_started", locale: "pt" },
      { event: "signup_submit_clicked", locale: "pt", method: "email" },
      { event: "signup_submit_failed", failure_category: "recaptcha", locale: "pt" },
      { event: "signup_completed", method: "email", source: "signup_form" },
    ]);
  });

  it("sends the submit step to PostHog with each way of signing up, and with no other method", () => {
    const dataLayer: unknown[] = [];
    givenWindow(dataLayer, {});

    for (const method of ["email", "google", "oidc", "passkey", undefined]) {
      captureSignupFunnelEvent(SIGNUP_FUNNEL_EVENTS.submitClicked, { method });
    }

    assert.deepEqual(tracked.mock.calls, [
      ["signup_submitted", { method: "email" }],
      ["signup_submitted", { method: "google" }],
      ["signup_submitted", { method: "oidc" }],
    ]);
  });

  it("tells the tag manager only of the email form's submit, never of a Google or single sign-on button", () => {
    const dataLayer: unknown[] = [];
    givenWindow(dataLayer, consentValue);

    for (const method of ["email", "google", "oidc"]) {
      captureSignupFunnelEvent(SIGNUP_FUNNEL_EVENTS.submitClicked, { locale: "en", method });
    }

    assert.deepEqual(dataLayer, [
      { event: "signup_submit_clicked", locale: "en", method: "email" },
    ]);
    assert.equal(tracked.mock.calls.length, 3);
  });

  it("does not block auth when the analytics client throws", () => {
    givenWindow([], consentValue);
    tracked.mockImplementation(() => {
      throw new DOMException("Unavailable", "NetworkError");
    });

    assert.doesNotThrow(() =>
      captureSignupFunnelEvent(SIGNUP_FUNNEL_EVENTS.started, { locale: "pt" }),
    );
  });

  it("does not block auth when the analytics queue is unavailable", () => {
    givenWindow(Object.freeze([]) as unknown as unknown[], consentValue);

    assert.doesNotThrow(() =>
      captureSignupFunnelEvent(SIGNUP_FUNNEL_EVENTS.submitClicked, {
        locale: "en",
        method: "email",
      }),
    );
  });
});
