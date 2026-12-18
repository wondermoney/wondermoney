// @vitest-environment jsdom
import assert from "node:assert/strict";

import { afterEach, beforeEach, test, vi } from "vitest";

import { ANALYTICS_CONSENT_KEY } from "./consent";
import { getConsentedSignupVisitorId } from "./signup-visitor";

const PAGE_ID = "019d5d0c-1a2b-7c3d-8e4f-5a6b7c8d9e0f";
const ACCOUNT_ID = "d429ca40-d20c-4c37-bfbd-f1dbaeced27a";

const posthog = vi.hoisted(() => ({
  __loaded: true,
  distinctId: "",
  get_distinct_id(): string {
    return this.distinctId;
  },
}));

vi.mock("posthog-js", () => ({ default: posthog }));

beforeEach(() => {
  posthog.__loaded = true;
  posthog.distinctId = PAGE_ID;
  window.localStorage.setItem(ANALYTICS_CONSENT_KEY, "granted");
});

afterEach(() => {
  window.localStorage.clear();
});

test("the signup page's own anonymous PostHog id is sent with the app's analytics on", () => {
  assert.equal(getConsentedSignupVisitorId(), PAGE_ID);
});

test("no id is sent once analytics is turned off in the app", () => {
  window.localStorage.setItem(ANALYTICS_CONSENT_KEY, "off");

  assert.equal(getConsentedSignupVisitorId(), undefined);
});

test("no id is sent before PostHog has started on the page", () => {
  posthog.__loaded = false;

  assert.equal(getConsentedSignupVisitorId(), undefined);
});

test("an identified page's id, an account's, is never sent as a visitor", () => {
  posthog.distinctId = ACCOUNT_ID;

  assert.equal(getConsentedSignupVisitorId(), undefined);
});
