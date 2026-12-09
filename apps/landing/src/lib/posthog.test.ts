// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ANALYTICS_CHOICE_COOKIE, createConsentDecision, writeConsentDecision } from "./consent";
import { REFERRER_CLASS_STORAGE_KEY } from "./referrerClass";

type BeforeSend = (event: { properties: Record<string, unknown> }) => { properties: Record<string, unknown> };

type BeforeSendOrDrop = (event: { properties: Record<string, unknown> }) => { properties: Record<string, unknown> } | null;

const mocked = vi.hoisted(() => ({
  options: undefined as undefined | { before_send: BeforeSendOrDrop },
  client: {
    capture: vi.fn(),
    opt_in_capturing: vi.fn(),
    opt_out_capturing: vi.fn(),
    reset: vi.fn(),
    set_config: vi.fn(),
    getFeatureFlag: vi.fn(),
    onFeatureFlags: vi.fn(),
  },
}));

vi.mock("posthog-js", () => ({
  default: {
    init: (_key: string, options: { before_send: BeforeSendOrDrop }) => {
      mocked.options = options;
    },
    get_distinct_id: () => "019d5d0b-d629-73b4-a00a-901f7c2392e9",
    ...mocked.client,
  },
}));

// The shared analytics choice lives in a cookie, which outlives a test in this file's DOM.
afterEach(() => {
  document.cookie = `${ANALYTICS_CHOICE_COOKIE}=; Max-Age=0; path=/`;
});

const allowAnalytics = (analytics: boolean) =>
  writeConsentDecision(window.localStorage, createConsentDecision({ analytics, ads: false }));

// A visit that arrived from a ChatGPT answer.
const arriveFromChatGpt = () => {
  window.history.replaceState(null, "", "/it?utm_source=chatgpt.com");
  Object.defineProperty(document, "referrer", { value: "https://chatgpt.com/", configurable: true });
};

async function loadPostHog() {
  vi.resetModules();
  mocked.options = undefined;
  const posthog = await import("./posthog");
  posthog.applyPostHogConsent({ analytics: true });
  await vi.waitFor(() => expect(mocked.options).toBeDefined());
  const beforeSend = mocked.options!.before_send as BeforeSend;
  return { posthog, beforeSend, beforeSendOrDrop: mocked.options!.before_send };
}

describe("PostHog and the referrer class", () => {
  beforeEach(arriveFromChatGpt);
  afterEach(() => {
    window.localStorage.clear();
    window.sessionStorage.clear();
  });

  it("adds referrer_class to every event while analytics is on, and sends nothing once it is off", async () => {
    allowAnalytics(true);
    const { beforeSend, beforeSendOrDrop } = await loadPostHog();

    expect(beforeSend({ properties: {} }).properties.referrer_class).toBe("ai_assistant");

    allowAnalytics(false);
    expect(beforeSendOrDrop({ properties: {} })).toBeNull();
  });

  it("leaves PostHog's own referrer and campaign properties as they were", async () => {
    allowAnalytics(true);
    const { beforeSend } = await loadPostHog();

    const properties = { $referrer: "https://chatgpt.com/", $referring_domain: "chatgpt.com", utm_source: "chatgpt.com" };
    expect(beforeSend({ properties: { ...properties } }).properties).toMatchObject(properties);
  });

  it("forgets the kept class when analytics is turned off", async () => {
    allowAnalytics(true);
    const { posthog, beforeSend } = await loadPostHog();
    beforeSend({ properties: {} });
    expect(window.sessionStorage.getItem(REFERRER_CLASS_STORAGE_KEY)).toBe("ai_assistant");

    allowAnalytics(false);
    posthog.applyPostHogConsent({ analytics: false });

    expect(window.sessionStorage.getItem(REFERRER_CLASS_STORAGE_KEY)).toBeNull();
  });
});

describe("analytics on by default", () => {
  afterEach(() => {
    window.localStorage.clear();
    window.sessionStorage.clear();
    for (const cookie of document.cookie.split(";")) {
      const name = cookie.split("=")[0]?.trim();
      if (name) document.cookie = `${name}=; Max-Age=0; path=/`;
    }
    Object.values(mocked.client).forEach((fn) => fn.mockClear());
  });

  it("loads PostHog and captures on a first visit, with nothing stored and nothing asked", async () => {
    vi.resetModules();
    mocked.options = undefined;
    const { readConsentDecision } = await import("./consent");
    const posthog = await import("./posthog");

    posthog.applyPostHogConsent(readConsentDecision(window.localStorage).purposes);
    posthog.capturePostHogEvent("cta_click", { cta_position: "hero" });

    await vi.waitFor(() => expect(mocked.options).toBeDefined());
    expect(mocked.client.capture).toHaveBeenCalledWith("cta_click", { cta_position: "hero" });
    expect(mocked.options!.before_send({ properties: {} })).not.toBeNull();
  });

  it("stops capturing when turned off, and leaves none of PostHog's storage behind", async () => {
    const { posthog } = await loadPostHog();
    window.localStorage.setItem("ph_phc_test_posthog", "{\"distinct_id\":\"x\"}");
    window.localStorage.setItem("__ph_opt_in_out_phc_test", "1");
    window.localStorage.setItem("wondermoney.unrelated", "kept");
    window.sessionStorage.setItem("ph_phc_test_window_id", "w");
    document.cookie = "ph_phc_test_posthog=x; path=/";

    allowAnalytics(false);
    posthog.applyPostHogConsent({ analytics: false });
    posthog.capturePostHogEvent("cta_click");

    expect(mocked.client.reset).toHaveBeenCalled();
    expect(mocked.client.opt_out_capturing).toHaveBeenCalled();
    expect(mocked.client.capture).not.toHaveBeenCalled();
    expect(window.localStorage.getItem("ph_phc_test_posthog")).toBeNull();
    expect(window.localStorage.getItem("__ph_opt_in_out_phc_test")).toBeNull();
    expect(window.sessionStorage.getItem("ph_phc_test_window_id")).toBeNull();
    expect(document.cookie).not.toContain("ph_phc_test_posthog");
    expect(window.localStorage.getItem("wondermoney.unrelated")).toBe("kept");
  });

  it("does not load PostHog at all on a later page once it was turned off", async () => {
    allowAnalytics(false);
    vi.resetModules();
    mocked.options = undefined;
    const { readConsentDecision } = await import("./consent");
    const posthog = await import("./posthog");

    posthog.applyPostHogConsent(readConsentDecision(window.localStorage).purposes);
    posthog.capturePostHogEvent("cta_click");
    await new Promise((resolve) => setTimeout(resolve, 20));

    expect(mocked.options).toBeUndefined();
    expect(mocked.client.capture).not.toHaveBeenCalled();
  });

  it("observes a flag after startup and records exposure only for the rendered variant", async () => {
    vi.resetModules();
    const posthog = await import("./posthog");
    const variantChanged = vi.fn();
    const unsubscribe = vi.fn();
    mocked.client.onFeatureFlags.mockReturnValueOnce(unsubscribe);

    const disconnect = posthog.subscribeToPostHogVariant("homepage-test", variantChanged);
    posthog.applyPostHogConsent({ analytics: true });

    await vi.waitFor(() => expect(mocked.client.onFeatureFlags).toHaveBeenCalledOnce());
    const flagsChanged = mocked.client.onFeatureFlags.mock.calls[0]![0];
    flagsChanged(["homepage-test"], { "homepage-test": "test" }, {});
    expect(variantChanged).toHaveBeenLastCalledWith("test");
    expect(mocked.client.getFeatureFlag).not.toHaveBeenCalled();

    mocked.client.getFeatureFlag.mockReturnValueOnce("control");
    posthog.recordPostHogVariantExposure("homepage-test", "test");
    expect(mocked.client.getFeatureFlag.mock.calls).toEqual([
      ["homepage-test", { send_event: false }],
    ]);

    mocked.client.getFeatureFlag.mockClear().mockReturnValueOnce("test");
    posthog.recordPostHogVariantExposure("homepage-test", "test");
    expect(mocked.client.getFeatureFlag.mock.calls).toEqual([
      ["homepage-test", { send_event: false }],
      ["homepage-test"],
    ]);

    allowAnalytics(false);
    flagsChanged(["homepage-test"], { "homepage-test": "test" }, {});
    expect(variantChanged).toHaveBeenLastCalledWith(undefined);
    posthog.recordPostHogVariantExposure("homepage-test", "test");
    expect(mocked.client.getFeatureFlag).toHaveBeenCalledTimes(2);

    disconnect();
    expect(unsubscribe).toHaveBeenCalledOnce();
  });
});

describe("a choice made on the docs site", () => {
  afterEach(() => {
    window.localStorage.clear();
    Object.values(mocked.client).forEach((fn) => fn.mockClear());
  });

  it("keeps PostHog from loading here, with nothing stored on this site", async () => {
    // As docs.wonder.money writes it on `.wonder.money` when the visitor turns analytics off there.
    document.cookie = `${ANALYTICS_CHOICE_COOKIE}=off; path=/`;
    vi.resetModules();
    mocked.options = undefined;
    const { readConsentDecision } = await import("./consent");
    const posthog = await import("./posthog");

    posthog.applyPostHogConsent(readConsentDecision(window.localStorage).purposes);
    posthog.capturePostHogEvent("cta_click");
    await new Promise((resolve) => setTimeout(resolve, 20));

    expect(readConsentDecision(window.localStorage).purposes.analytics).toBe(false);
    expect(mocked.options).toBeUndefined();
    expect(mocked.client.capture).not.toHaveBeenCalled();
  });

  it("wins over this site's stored choice, both ways", async () => {
    const { readConsentDecision } = await import("./consent");
    allowAnalytics(false);
    document.cookie = `${ANALYTICS_CHOICE_COOKIE}=on; path=/`;
    expect(readConsentDecision(window.localStorage).purposes.analytics).toBe(true);

    allowAnalytics(true);
    document.cookie = `${ANALYTICS_CHOICE_COOKIE}=off; path=/`;
    expect(readConsentDecision(window.localStorage).purposes.analytics).toBe(false);
  });
});

describe("the visitor's PostHog id", () => {
  afterEach(() => window.localStorage.clear());

  it("is given out only while analytics is on, once PostHog has loaded", async () => {
    vi.resetModules();
    const fresh = await import("./posthog");
    allowAnalytics(true);
    expect(fresh.getPostHogVisitorId()).toBeUndefined();

    const { posthog } = await loadPostHog();
    await vi.waitFor(() => expect(posthog.getPostHogVisitorId()).toBe("019d5d0b-d629-73b4-a00a-901f7c2392e9"));

    allowAnalytics(false);
    expect(posthog.getPostHogVisitorId()).toBeUndefined();
  });
});

describe("the tags on every event", () => {
  afterEach(() => {
    window.localStorage.clear();
    window.sessionStorage.clear();
  });

  it("says which app, surface and environment sent it, and nothing once analytics is off", async () => {
    allowAnalytics(true);
    const { beforeSend, beforeSendOrDrop } = await loadPostHog();

    expect(beforeSend({ properties: {} }).properties).toMatchObject({
      app: "wondermoney",
      surface: "landing",
      environment: expect.stringMatching(/^(production|staging|development)$/),
    });

    allowAnalytics(false);
    expect(beforeSendOrDrop({ properties: {} })).toBeNull();
  });

  it("reads the environment from Vercel's setting, never the host", async () => {
    const { landingAnalyticsEnvironment } = await import("./posthog");

    expect(landingAnalyticsEnvironment("production", true)).toBe("production");
    expect(landingAnalyticsEnvironment("preview", true)).toBe("staging");
    expect(landingAnalyticsEnvironment("development", false)).toBe("development");
    expect(landingAnalyticsEnvironment(undefined, true)).toBe("production");
    expect(landingAnalyticsEnvironment(undefined, false)).toBe("development");
  });
});
