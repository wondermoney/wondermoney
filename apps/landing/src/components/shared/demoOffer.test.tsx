// @vitest-environment jsdom
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ReactElement } from "react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import BudgetApp from "@/components/landing/BudgetApp";
import EtfTracker from "@/components/landing/EtfTracker";
import FeatureAccounts from "@/components/landing/FeatureAccounts";
import FeatureBudgeting from "@/components/landing/FeatureBudgeting";
import FeatureCategorization from "@/components/landing/FeatureCategorization";
import FeatureCredits from "@/components/landing/FeatureCredits";
import FeatureDetail from "@/components/landing/FeatureDetail";
import FeatureFinancialMarkets from "@/components/landing/FeatureFinancialMarkets";
import FeatureGoals from "@/components/landing/FeatureGoals";
import FeatureNetWorth from "@/components/landing/FeatureNetWorth";
import FeaturePortfolio from "@/components/landing/FeaturePortfolio";
import FeaturePrivacy from "@/components/landing/FeaturePrivacy";
import FeatureReports from "@/components/landing/FeatureReports";
import NetWorthTracker from "@/components/landing/NetWorthTracker";
import OpenBankingApp from "@/components/landing/OpenBankingApp";
import PersonalFinanceApp from "@/components/landing/PersonalFinanceApp";
import PortfolioTracker from "@/components/landing/PortfolioTracker";
import { FEATURE_DETAILS, type FeatureDetailRouteId } from "@/components/landing/featureDetails";
import HeroActions from "@/components/landing/sections/HeroActions";
import { appDemoUrl, appSignupUrl } from "@/lib/appLinks";
import { SUPPORTED_LANGS, type Lang } from "@/lib/i18nLocale";
import { capturePostHogEvent } from "@/lib/posthog";
import { getTranslations } from "@/lib/translations";

import CTABanner from "./CTABanner";
import StickyMobileCta from "./StickyMobileCta";

vi.mock("@/lib/posthog", async (original) => ({
  ...(await original<typeof import("@/lib/posthog")>()),
  capturePostHogEvent: vi.fn(),
}));

const SRC = join(dirname(fileURLToPath(import.meta.url)), "../..");
const read = (path: string) => readFileSync(join(SRC, path), "utf8");

/** Every place off the homepage that offers the demo, as its page renders it. */
const PLACES: Array<[string, string, (locale: Lang) => ReactElement]> = [
  ["FeatureAccounts", "feature_hero", (locale) => <FeatureAccounts locale={locale} />],
  ["FeatureBudgeting", "feature_hero", (locale) => <FeatureBudgeting locale={locale} />],
  ["FeatureCategorization", "feature_hero", (locale) => <FeatureCategorization locale={locale} />],
  ["FeatureCredits", "feature_hero", (locale) => <FeatureCredits locale={locale} />],
  ["FeatureFinancialMarkets", "feature_hero", (locale) => <FeatureFinancialMarkets locale={locale} />],
  ["FeatureGoals", "feature_hero", (locale) => <FeatureGoals locale={locale} />],
  ["FeatureNetWorth", "feature_hero", (locale) => <FeatureNetWorth locale={locale} />],
  ["FeaturePortfolio", "feature_hero", (locale) => <FeaturePortfolio locale={locale} />],
  ["FeaturePrivacy", "feature_hero", (locale) => <FeaturePrivacy locale={locale} />],
  ["FeatureReports", "feature_hero", (locale) => <FeatureReports locale={locale} />],
  ...(Object.keys(FEATURE_DETAILS) as FeatureDetailRouteId[]).map((routeId): (typeof PLACES)[number] => [
    `FeatureDetail ${routeId}`,
    "feature_hero",
    (locale) => <FeatureDetail locale={locale} routeId={routeId} />,
  ]),
  ["BudgetApp", "product_hero", (locale) => <BudgetApp locale={locale} />],
  ["EtfTracker", "product_hero", (locale) => <EtfTracker locale={locale} />],
  ["NetWorthTracker", "product_hero", (locale) => <NetWorthTracker locale={locale} />],
  ["OpenBankingApp", "product_hero", (locale) => <OpenBankingApp locale={locale} />],
  ["PersonalFinanceApp", "product_hero", (locale) => <PersonalFinanceApp locale={locale} />],
  ["PortfolioTracker", "product_hero", (locale) => <PortfolioTracker locale={locale} />],
  ["comparison hero", "comparison_hero", (locale) => <HeroActions locale={locale} demoPosition="comparison_hero" />],
  ["roundup banner", "roundup_banner", (locale) => <CTABanner locale={locale} demoPosition="roundup_banner" />],
  ["tool banner", "tool_banner", (locale) => <CTABanner locale={locale} variant="card" demoPosition="tool_banner" />],
];

describe("the demo beside sign-up", () => {
  beforeAll(() => {
    // Recharts' ResponsiveContainer measures itself; jsdom has no layout to measure.
    globalThis.ResizeObserver ??= class {
      observe() {}
      unobserve() {}
      disconnect() {}
    };
    // A followed link would navigate the test's window away.
    document.addEventListener("click", (event) => event.preventDefault());
  });

  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it.each(PLACES)("%s offers it once, second to sign-up, as %s, in every language", (_name, position, page) => {
    for (const locale of SUPPORTED_LANGS) {
      render(page(locale));
      const demo = screen.getByRole("link", { name: getTranslations(locale)("global.demoCta") });
      expect(demo.getAttribute("href"), locale).toBe(appDemoUrl(locale));
      expect(demo.className, locale).toContain("bg-secondary");

      const signup = demo.previousElementSibling;
      expect(signup?.getAttribute("href"), locale).toBe(appSignupUrl(locale));
      expect(signup?.className, locale).toContain("bg-primary");

      fireEvent.click(demo);
      expect(capturePostHogEvent, locale).toHaveBeenLastCalledWith(
        "demo_cta_click",
        expect.objectContaining({ cta_position: position }),
      );
      cleanup();
    }
  });

  it("stays out of a closing banner that does not ask for it, and out of the sticky phone bar", () => {
    const { container } = render(
      <>
        <CTABanner locale="en" />
        <CTABanner locale="en" variant="card" />
        <StickyMobileCta locale="en" />
      </>,
    );
    expect(container.querySelectorAll(`a[href="${appSignupUrl("en")}"]`)).toHaveLength(3);
    expect(container.querySelector(`a[href="${appDemoUrl("en")}"]`)).toBeNull();
  });

  it("is asked for by the comparison, roundup and tool pages", () => {
    expect(read("components/pages/ComparisonPage.astro")).toMatch(
      /<HeroActions [^>]*demoPosition="comparison_hero" client:/,
    );
    for (const page of ["components/pages/BestBudgetingAppsPage.astro", "components/pages/PortugalAppsPage.astro", "components/pages/SelfHostedAppsPage.astro", "components/pages/YnabAlternativesPage.astro"]) {
      expect(read(page), page).toMatch(/<CTABanner[^>]*demoPosition="roundup_banner"\s+client:/);
    }
    for (const page of ["components/pages/ToolDetailPage.astro", "components/landing/FireCalculatorPage.astro"]) {
      expect(read(page), page).toMatch(/<CTABanner[^>]*demoPosition="tool_banner"\s+client:/);
    }
  });

  // An island with no `client:` directive is static HTML: its links work, but no click is recorded.
  it("is hydrated on every feature and product page, so its clicks are recorded", () => {
    const pages = read("components/pages/FeaturePage.astro") + read("components/pages/TopLevelPage.astro");
    const heroes = readdirSync(join(SRC, "components/landing"))
      .filter((file) => file.endsWith(".tsx") && read(`components/landing/${file}`).includes("<HeroActions "))
      .map((file) => file.replace(".tsx", ""));
    expect(heroes).toHaveLength(17);
    for (const name of heroes) {
      expect(pages, name).toMatch(new RegExp(`<${name} [^>]*client:`));
    }
  });
});
