// @vitest-environment jsdom
import assert from "node:assert/strict";

import { afterEach, describe, it } from "vitest";

import { ANALYTICS_CONSENT_KEY } from "./consent";
import {
  getConsentedLandingSource,
  getConsentedLandingVisitorId,
  getConsentedReferrerClass,
} from "./landing-source";

const fromLandingTool = new URLSearchParams("landing_source=toolMortgage");

afterEach(() => window.localStorage.clear());

describe("landing source on a signup", () => {
  it("is sent once the app's analytics consent is granted", () => {
    window.localStorage.setItem(ANALYTICS_CONSENT_KEY, "granted");

    assert.equal(getConsentedLandingSource(fromLandingTool), "toolMortgage");
  });

  it("is never sent with the app's analytics turned off, whatever the website's choice", () => {
    window.localStorage.setItem(ANALYTICS_CONSENT_KEY, "off");
    assert.equal(getConsentedLandingSource(fromLandingTool), undefined);

    window.localStorage.setItem(ANALYTICS_CONSENT_KEY, "denied");
    assert.equal(getConsentedLandingSource(fromLandingTool), undefined);
  });

  it("drops a value that is not a route id", () => {
    window.localStorage.setItem(ANALYTICS_CONSENT_KEY, "granted");

    for (const value of ["https://example.com", "person@example.com", "tool-mortgage", ""]) {
      assert.equal(
        getConsentedLandingSource(new URLSearchParams({ landing_source: value })),
        undefined,
      );
    }
  });
});

describe("referrer class on a signup", () => {
  const fromChatGpt = new URLSearchParams("referrer_class=ai_assistant");

  it("is sent once the app's analytics consent is granted", () => {
    window.localStorage.setItem(ANALYTICS_CONSENT_KEY, "granted");

    assert.equal(getConsentedReferrerClass(fromChatGpt), "ai_assistant");
  });

  it("is never sent with the app's analytics turned off, whatever the website's choice", () => {
    window.localStorage.setItem(ANALYTICS_CONSENT_KEY, "off");
    assert.equal(getConsentedReferrerClass(fromChatGpt), undefined);

    window.localStorage.setItem(ANALYTICS_CONSENT_KEY, "denied");
    assert.equal(getConsentedReferrerClass(fromChatGpt), undefined);
  });

  it("drops anything but a known class, such as a referrer or a utm value", () => {
    window.localStorage.setItem(ANALYTICS_CONSENT_KEY, "granted");

    for (const value of ["https://chatgpt.com/", "chatgpt.com", "AI_ASSISTANT", "newsletter", ""]) {
      assert.equal(
        getConsentedReferrerClass(new URLSearchParams({ referrer_class: value })),
        undefined,
      );
    }
  });
});

describe("website visitor id on a signup", () => {
  const visitorId = "019d5d0b-d629-73b4-a00a-901f7c2392e9";
  const fromWebsite = new URLSearchParams({ landing_visitor: visitorId });

  it("is sent once the app's analytics consent is granted", () => {
    window.localStorage.setItem(ANALYTICS_CONSENT_KEY, "granted");

    assert.equal(getConsentedLandingVisitorId(fromWebsite), visitorId);
  });

  it("is never sent with the app's analytics turned off, whatever the website's choice", () => {
    window.localStorage.setItem(ANALYTICS_CONSENT_KEY, "off");
    assert.equal(getConsentedLandingVisitorId(fromWebsite), undefined);

    window.localStorage.setItem(ANALYTICS_CONSENT_KEY, "denied");
    assert.equal(getConsentedLandingVisitorId(fromWebsite), undefined);
  });

  it("drops anything but an anonymous visitor's id, such as an account's id", () => {
    window.localStorage.setItem(ANALYTICS_CONSENT_KEY, "granted");

    for (const value of ["d429ca40-d20c-4c37-bfbd-f1dbaeced27a", visitorId.toUpperCase(), "person@example.com", ""]) {
      assert.equal(
        getConsentedLandingVisitorId(new URLSearchParams({ landing_visitor: value })),
        undefined,
      );
    }
  });
});
