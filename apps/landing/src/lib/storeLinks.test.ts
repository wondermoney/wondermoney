// @vitest-environment jsdom
import { STORE_PAGE_IDS } from "@wondermoney/shared/analytics";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { APP_STORE_URL, PLAY_STORE_URL } from "./appLinks";
import { ANALYTICS_CHOICE_COOKIE, createConsentDecision, writeConsentDecision } from "./consent";
import { capturePostHogEvent } from "./posthog";
import {
  PAGE_IDS,
  SUPPORTED_LANGS,
  pageIdForPathname,
  toLocalizedPath,
  type RouteId,
} from "./routes";
import { PHONE_STORE_SCRIPT, installStoreLinks, storeUrl } from "./storeLinks";

vi.mock("./posthog", () => ({ capturePostHogEvent: vi.fn() }));

const SECTION_IDS = ["pageHome", "pageToolsHub", "pageLearn", "pageGlossary"];
// The pricing page is gone: its slugs are kept for the redirects (`routes.test.ts`).
const LIVE_PAGE_IDS = PAGE_IDS.filter((id) => id !== "pagePricing");
const ROUTE_IDS = (LIVE_PAGE_IDS as RouteId[]).filter((id) => !SECTION_IDS.includes(id));
const TAG = { pageId: "toolMortgage", position: "footer" };
const TAGGED_PLAY_URL = `${PLAY_STORE_URL}&referrer=utm_source%3DtoolMortgage%26utm_campaign%3Dfooter`;

const setAnalytics = (analytics: boolean) =>
  writeConsentDecision(window.localStorage, createConsentDecision({ analytics, ads: false }));

describe("the page's id", () => {
  // Every page has a store link in its footer, so a new page's id belongs in the list.
  it("keeps the Android install allowlist in step with the site", () => {
    expect([...STORE_PAGE_IDS].sort()).toEqual([...LIVE_PAGE_IDS].sort());
  });

  it.each(SUPPORTED_LANGS)("is the route id in every locale, or the section's (%s)", (lang) => {
    for (const id of ROUTE_IDS) expect(pageIdForPathname(toLocalizedPath(id, lang)), id).toBe(id);
    expect(pageIdForPathname(`/${lang}`)).toBe("pageHome");
    expect(pageIdForPathname(`/${lang}/`)).toBe("pageHome");
    expect(pageIdForPathname(`/${lang}/tools`)).toBe("pageToolsHub");
    expect(pageIdForPathname(`/${lang}/learn/some-guide`)).toBe("pageLearn");
    expect(pageIdForPathname(`/${lang}/learn/monthly/some-month`)).toBe("pageLearn");
    expect(pageIdForPathname(`/${lang}/glossary/some-term`)).toBe("pageGlossary");
  });

  it("is missing for a page the site does not know, so nothing of its address is sent", () => {
    for (const path of ["/404", "/en/unknown", "/en/tools/unknown", "/en/constructor"]) {
      expect(pageIdForPathname(path), path).toBeUndefined();
    }
  });
});

describe("a store link's address", () => {
  it("is the plain listing without a tag", () => {
    expect(storeUrl("app_store", undefined, "123456")).toBe(APP_STORE_URL);
    expect(storeUrl("google_play")).toBe(PLAY_STORE_URL);
  });

  it("carries the page and the position to Google Play as the install referrer", () => {
    const url = new URL(storeUrl("google_play", TAG));
    expect(url.toString()).toBe(TAGGED_PLAY_URL);
    expect(url.searchParams.get("id")).toBe("money.wonder.app");
    expect(Object.fromEntries(new URLSearchParams(url.searchParams.get("referrer") ?? ""))).toEqual({
      utm_source: "toolMortgage",
      utm_campaign: "footer",
    });
  });

  it("is an App Store campaign link only with a provider token", () => {
    for (const token of [undefined, "", "not a token"]) {
      expect(storeUrl("app_store", TAG, token)).toBe(APP_STORE_URL);
    }
    expect(storeUrl("app_store", TAG, "123456")).toBe(`${APP_STORE_URL}?pt=123456&ct=footer.toolMortgage&mt=8`);
  });

  it("keeps every page's App Store campaign apart within Apple's 30 characters", () => {
    const campaigns = ROUTE_IDS.map(
      (pageId) => new URL(storeUrl("app_store", { pageId, position: "footer" }, "1")).searchParams.get("ct") ?? "",
    );
    for (const campaign of campaigns) expect(campaign.length).toBeLessThanOrEqual(30);
    expect(new Set(campaigns).size).toBe(ROUTE_IDS.length);
  });
});

describe("a followed store link", () => {
  beforeEach(() => window.history.replaceState(null, "", "/en/tools/mortgage-calculator"));
  afterEach(() => {
    window.localStorage.clear();
    document.cookie = `${ANALYTICS_CHOICE_COOKIE}=; Path=/; Max-Age=0`;
    vi.clearAllMocks();
  });

  function openPage(providerToken?: string) {
    // A document of its own, with no browsing context: following a link navigates nowhere.
    const page = document.implementation.createHTMLDocument();
    page.body.dataset.pageId = "toolMortgage";
    page.body.innerHTML = `
      <ul data-store-position="footer">
        <li data-store="app_store"><a href="${APP_STORE_URL}">App Store</a></li>
        <li data-store="google_play"><a href="${PLAY_STORE_URL}"><span>Google Play</span></a></li>
      </ul>
      <a id="other" href="${PLAY_STORE_URL}">Not one of ours</a>`;
    installStoreLinks(page, { providerToken });
    const link = (selector: string) => page.querySelector<HTMLAnchorElement>(selector)!;
    const follow = (target: Element, type = "click") =>
      target.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true }));
    return { appStore: link("[data-store=app_store] a"), play: link("[data-store=google_play] a"), other: link("#other"), follow };
  }

  it("is tagged and counted while analytics is on, the default", () => {
    const { appStore, play, follow } = openPage("123456");

    follow(play.querySelector("span")!);
    follow(appStore);

    expect(play.href).toBe(TAGGED_PLAY_URL);
    expect(appStore.href).toBe(`${APP_STORE_URL}?pt=123456&ct=footer.toolMortgage&mt=8`);
    const event = { cta_position: "footer", page_type: "tools/mortgage-calculator" };
    expect(vi.mocked(capturePostHogEvent).mock.calls).toEqual([
      ["store_cta_click", { ...event, store: "google_play" }],
      ["store_cta_click", { ...event, store: "app_store" }],
    ]);
  });

  it("carries no tag while analytics is off, and loses one it had", () => {
    const { appStore, play, follow } = openPage("123456");
    follow(play);
    setAnalytics(false);
    follow(play);
    follow(appStore);
    expect(play.href).toBe(PLAY_STORE_URL);
    expect(appStore.href).toBe(APP_STORE_URL);
  });

  it("is tagged but not counted when opened from the context menu or with a middle click", () => {
    for (const type of ["contextmenu", "auxclick"]) {
      const { play, follow } = openPage();
      follow(play, type);
      expect(play.href, type).toBe(TAGGED_PLAY_URL);
    }
    expect(capturePostHogEvent).not.toHaveBeenCalled();
  });

  it("leaves any other link alone", () => {
    const { other, follow } = openPage();
    follow(other);
    expect(other.href).toBe(PLAY_STORE_URL);
    expect(capturePostHogEvent).not.toHaveBeenCalled();
  });
});

describe("the store a device is shown", () => {
  const storeFor = (userAgent: string) => {
    const documentElement = document.createElement("html");
    new Function("navigator", "document", PHONE_STORE_SCRIPT)({ userAgent }, { documentElement });
    return documentElement.dataset.phoneStore;
  };

  it.each([
    ["Mozilla/5.0 (iPhone; CPU iPhone OS 19_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/19.1 Mobile/15E148 Safari/604.1", "app_store"],
    ["Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143 Mobile Safari/537.36", "google_play"],
    ["Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143 Safari/537.36", undefined],
    ["Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:146.0) Gecko/20100101 Firefox/146.0", undefined],
  ])("%s", (userAgent, store) => {
    expect(storeFor(userAgent)).toBe(store);
  });
});
