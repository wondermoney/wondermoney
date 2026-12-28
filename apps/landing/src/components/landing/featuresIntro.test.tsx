// @vitest-environment jsdom
import { cleanup, render } from "@testing-library/react";
import type { ComponentType } from "react";
import { afterEach, beforeAll, describe, expect, it } from "vitest";

import { SUPPORTED_LANGS, type Lang } from "@/lib/routes";
import { getTranslations } from "@/lib/translations";

import BudgetApp from "./BudgetApp";
import EtfTracker from "./EtfTracker";
import NetWorthTracker from "./NetWorthTracker";
import OpenBankingApp from "./OpenBankingApp";
import PersonalFinanceApp from "./PersonalFinanceApp";
import PortfolioTracker from "./PortfolioTracker";

const PRODUCT_PAGES: Array<[string, ComponentType<{ locale: Lang }>]> = [
  ["budgetApp", BudgetApp],
  ["etfTracker", EtfTracker],
  ["netWorthTracker", NetWorthTracker],
  ["openBankingApp", OpenBankingApp],
  ["personalFinanceApp", PersonalFinanceApp],
  ["portfolioTracker", PortfolioTracker],
];

describe("the features introduction of a product page", () => {
  beforeAll(() => {
    // Recharts' ResponsiveContainer measures itself; jsdom has no layout to measure.
    globalThis.ResizeObserver ??= class {
      observe() {}
      unobserve() {}
      disconnect() {}
    };
  });

  afterEach(cleanup);

  describe.each(SUPPORTED_LANGS)("%s", (locale) => {
    it.each(PRODUCT_PAGES)("%s prints it once, under the features heading", (namespace, Page) => {
      const t = getTranslations(locale);
      const intro = t(`lp.${namespace}.featuresIntro`);
      const { container } = render(<Page locale={locale} />);

      const printed = [...container.querySelectorAll("p")].filter((p) => p.textContent?.trim() === intro);
      expect(printed).toHaveLength(1);
      expect(printed[0].previousElementSibling?.textContent?.trim()).toBe(t(`lp.${namespace}.featuresTitle`));
    });
  });
});
