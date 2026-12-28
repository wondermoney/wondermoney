// @vitest-environment jsdom
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { cleanup, render, within } from "@testing-library/react";
import { renderToString } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";

import Hero from "@/components/homepage/Hero";
import { APP_STORE_URL, PLAY_STORE_URL, appSignupUrl } from "@/lib/appLinks";
import { SUPPORTED_LANGS } from "@/lib/i18nLocale";
import { getTranslations } from "@/lib/translations";

import Footer from "./Footer";
import StickyMobileCta from "./StickyMobileCta";

vi.mock("@/components/homepage/previews/HeroMosaic", () => ({ default: () => null }));

const SRC = join(dirname(fileURLToPath(import.meta.url)), "../..");

afterEach(cleanup);

describe("the app's store links", () => {
  it.each(SUPPORTED_LANGS)("are in the homepage's hero, below sign-up, and in the footer (%s)", (locale) => {
    const label = getTranslations(locale)("global.mobileApp");
    for (const [position, element] of [
      ["homepage_hero", <Hero locale={locale} />],
      ["footer", <Footer locale={locale} />],
    ] as const) {
      const { container, unmount } = render(element);
      const list = container.querySelector<HTMLElement>(`[data-store-position="${position}"]`)!;
      expect(list.getAttribute("aria-label")).toBe(label);
      expect(within(list).getAllByRole("link").map((link) => [link.textContent, link.getAttribute("href")])).toEqual([
        ["App Store", APP_STORE_URL],
        ["Google Play", PLAY_STORE_URL],
      ]);
      const signup = container.querySelector(`a[href="${appSignupUrl(locale)}"]`);
      if (position === "homepage_hero") {
        expect(signup!.compareDocumentPosition(list) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      }
      unmount();
    }
  });

  it("render the same HTML whatever the device, so hydration agrees with the server", () => {
    const html = () => renderToString(<Footer locale="en" />);
    const desktop = html();
    vi.stubGlobal("navigator", { ...navigator, userAgent: "Mozilla/5.0 (iPhone)" });
    expect(html()).toBe(desktop);
    vi.unstubAllGlobals();
  });

  it("are never in the sticky phone bar", () => {
    const { container } = render(<StickyMobileCta locale="en" />);
    expect(container.querySelector("[data-store]")).toBeNull();
  });

  it("are the only way a component links the listings, so every link is tagged and counted", () => {
    const linking = (readdirSync(SRC, { recursive: true }) as string[])
      .map((path) => path.split("\\").join("/"))
      .filter((path) => /\.(tsx?|astro)$/.test(path) && !/\.test\.tsx?$/.test(path))
      .filter((path) => /\b(APP_STORE_URL|PLAY_STORE_URL)\b/.test(readFileSync(join(SRC, path), "utf8")));
    expect(linking.sort()).toEqual([
      "lib/appLinks.ts",
      "lib/faq.ts",
      "lib/llmsTxt.ts",
      "lib/storeLinks.ts",
      "lib/structuredData.ts",
    ]);
  });
});
