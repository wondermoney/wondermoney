// @vitest-environment jsdom
import assert from "node:assert/strict";

import { afterEach, beforeEach, describe, test, vi } from "vitest";

import {
  ANALYTICS_CONSENT_KEY,
  CRASH_REPORTS_KEY,
  getAnalyticsConsent,
  getCrashReportsConsent,
  getGoogleTagsConsent,
  GOOGLE_TAGS_KEY,
  markUnsaved,
  setAnalyticsConsent,
  setCrashReportsConsent,
  setGoogleTagsConsent,
  syncTelemetryFromAccount,
} from "./consent";

beforeEach(() => window.localStorage.clear());
afterEach(() => vi.restoreAllMocks());

describe("analytics in this browser", () => {
  test("is on in a browser where nobody chose anything", () => {
    assert.equal(getAnalyticsConsent(), "granted");
    assert.equal(getCrashReportsConsent(), "granted");
  });

  test("stays off once turned off, and on again once turned on", () => {
    setAnalyticsConsent("denied");
    assert.equal(getAnalyticsConsent(), "denied");
    setAnalyticsConsent("granted");
    assert.equal(getAnalyticsConsent(), "granted");
  });

  test("follows the account's choice while signed in", () => {
    syncTelemetryFromAccount({ crashReportsEnabled: false, enabled: false });
    assert.equal(getAnalyticsConsent(), "denied");
    assert.equal(getCrashReportsConsent(), "denied");

    syncTelemetryFromAccount({ crashReportsEnabled: true, enabled: true });
    assert.equal(getAnalyticsConsent(), "granted");
    assert.equal(getCrashReportsConsent(), "granted");
  });

  /*
   * Someone who declined the earlier opt-in prompt in this browser keeps that answer here, whatever
   * the account says, until they turn analytics on in this browser themselves.
   */
  test("keeps a refusal given to the earlier opt-in prompt until it is turned on here", () => {
    window.localStorage.setItem(ANALYTICS_CONSENT_KEY, "denied");
    assert.equal(getAnalyticsConsent(), "denied");

    syncTelemetryFromAccount({ crashReportsEnabled: true, enabled: true });
    assert.equal(getAnalyticsConsent(), "denied");

    setAnalyticsConsent("granted");
    syncTelemetryFromAccount({ crashReportsEnabled: true, enabled: true });
    assert.equal(getAnalyticsConsent(), "granted");
  });

  test("is off when the browser's storage is unavailable, since turning it off could not be remembered", () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new DOMException("Blocked", "SecurityError");
    });
    assert.equal(getAnalyticsConsent(), "denied");
    assert.equal(getCrashReportsConsent(), "denied");
    assert.equal(getGoogleTagsConsent(), "denied");
  });
});

describe("crash reports in this browser", () => {
  test("are a choice of their own", () => {
    setCrashReportsConsent("denied");
    assert.equal(getCrashReportsConsent(), "denied");
    assert.equal(getAnalyticsConsent(), "granted");
    assert.equal(window.localStorage.getItem(CRASH_REPORTS_KEY), "off");
  });
});

describe("Google Tag Manager in this browser", () => {
  test("is off until the person turns it on", () => {
    assert.equal(getGoogleTagsConsent(), "denied");
    setGoogleTagsConsent("granted");
    assert.equal(getGoogleTagsConsent(), "granted");
    assert.equal(window.localStorage.getItem(GOOGLE_TAGS_KEY), "on");
  });

  // The earlier opt-in prompt loaded Google Tag Manager with the app's analytics.
  test("stays on for someone who allowed the earlier opt-in prompt, after the account's choice replaces it", () => {
    window.localStorage.setItem(ANALYTICS_CONSENT_KEY, "granted");
    assert.equal(getGoogleTagsConsent(), "granted");

    syncTelemetryFromAccount({ crashReportsEnabled: true, enabled: true });

    assert.equal(window.localStorage.getItem(ANALYTICS_CONSENT_KEY), "on");
    assert.equal(getGoogleTagsConsent(), "granted");
  });

  test("goes off with analytics", () => {
    setGoogleTagsConsent("granted");
    setAnalyticsConsent("denied");
    assert.equal(getGoogleTagsConsent(), "denied");
  });
});

describe("an off whose save to the account failed", () => {
  test("is not undone by the account's on until it is saved", () => {
    setAnalyticsConsent("denied");
    markUnsaved("analytics");

    syncTelemetryFromAccount({ crashReportsEnabled: false, enabled: true });

    assert.equal(getAnalyticsConsent(), "denied");
    assert.equal(getCrashReportsConsent(), "denied");
  });
});
