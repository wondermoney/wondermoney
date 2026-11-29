import { readFileSync } from "node:fs";

import { afterEach, describe, expect, it, vi } from "vitest";

import { createConsentDecision, writeConsentDecision } from "./consent";
import { applyTrackingConsent, pushGtmEvent } from "./gtm";
import { capturePostHogEvent } from "./posthog";

vi.mock("./posthog", () => ({ capturePostHogEvent: vi.fn() }));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.mocked(capturePostHogEvent).mockClear();
});

function memoryStorage(): Storage {
  const values = new Map<string, string>();
  return {
    get length() {
      return values.size;
    },
    clear: () => values.clear(),
    getItem: (key) => values.get(key) ?? null,
    key: (index) => [...values.keys()][index] ?? null,
    removeItem: (key) => values.delete(key),
    setItem: (key, value) => values.set(key, value),
  };
}

describe("pushGtmEvent", () => {
  it("sends a first visit's events to PostHog only, keeping nothing for Google Tag Manager", () => {
    const browserWindow: Record<string, unknown> = { localStorage: memoryStorage() };
    vi.stubGlobal("window", browserWindow);

    pushGtmEvent({ event: "cta_click", cta_position: "hero" });

    expect(browserWindow).not.toHaveProperty("dataLayer");
    expect(capturePostHogEvent).toHaveBeenCalledWith("cta_click", { cta_position: "hero" });
  });

  it("adds the dataLayer only once Advertising is on", () => {
    const localStorage = memoryStorage();
    const browserWindow: Record<string, unknown> = { localStorage };
    vi.stubGlobal("window", browserWindow);
    writeConsentDecision(localStorage, createConsentDecision({ analytics: true, ads: true }));

    pushGtmEvent({ event: "cta_click" });

    expect(browserWindow.dataLayer).toEqual([{ event: "cta_click" }]);
  });

  it("adds nothing to the dataLayer with analytics off, even with Advertising on", () => {
    const localStorage = memoryStorage();
    const browserWindow: Record<string, unknown> = { localStorage };
    vi.stubGlobal("window", browserWindow);
    writeConsentDecision(localStorage, createConsentDecision({ analytics: false, ads: true }));

    pushGtmEvent({ event: "cta_click" });

    expect(browserWindow).not.toHaveProperty("dataLayer");
  });
});

describe("tracking consent", () => {
  it("keeps Google Tag Manager off without Advertising, and without analytics", () => {
    // Given
    const browserWindow: Record<string, unknown> = {};
    const appendedScripts: unknown[] = [];
    vi.stubGlobal("window", browserWindow);
    vi.stubGlobal("document", {
      getElementById: () => null,
      createElement: () => ({}),
      head: { append: (script: unknown) => appendedScripts.push(script) },
    });

    // When
    applyTrackingConsent({ analytics: false, ads: false });
    applyTrackingConsent({ analytics: true, ads: false });
    applyTrackingConsent({ analytics: false, ads: true });

    // Then: analytics on by default is PostHog alone; GTM waits for Advertising, with analytics.
    expect(browserWindow).not.toHaveProperty("dataLayer");
    expect(appendedScripts).toEqual([]);
  });

  it("queues required consent commands only when Advertising is turned on, before loading GTM", () => {
    // Given
    const browserWindow: Record<string, unknown> = {};
    const appendedScripts: Array<Record<string, unknown>> = [];
    vi.stubGlobal("window", browserWindow);
    vi.stubGlobal("document", {
      getElementById: () => null,
      createElement: () => ({}),
      head: {
        append: (script: Record<string, unknown>) =>
          appendedScripts.push(script),
      },
    });

    // When
    applyTrackingConsent({ analytics: true, ads: true });

    // Then
    expect(browserWindow.dataLayer).toEqual([
      [
        "consent",
        "default",
        {
          analytics_storage: "denied",
          ad_storage: "denied",
          ad_user_data: "denied",
          ad_personalization: "denied",
        },
      ],
      [
        "consent",
        "update",
        {
          analytics_storage: "granted",
          ad_storage: "granted",
          ad_user_data: "granted",
          ad_personalization: "granted",
        },
      ],
      expect.objectContaining({ event: "gtm.js" }),
    ]);
    expect(appendedScripts).toHaveLength(1);
  });

  it("does not install a pre-consent dataLayer shim in the document layout", () => {
    // Given
    const layout = readFileSync("src/layouts/Layout.astro", "utf8");

    // When
    const createsTrackingQueue = /dataLayer|gtag\s*=|consent["'],\s*["']default/u.test(
      layout,
    );

    // Then
    expect(createsTrackingQueue).toBe(false);
  });
});
