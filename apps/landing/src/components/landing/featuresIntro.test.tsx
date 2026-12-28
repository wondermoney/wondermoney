// @vitest-environment jsdom
import { cleanup, render } from "@testing-library/react";
import type { ComponentType } from "react";
import { afterEach, beforeAll, describe, expect, it } from "vitest";

import { SUPPORTED_LANGS, type Lang } from "@/lib/routes";
import { getTranslations } from "@/lib/translations";
import pt from "@/locales/pt/common.json";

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

    it("the net worth page introduces its own features, not another page's", () => {
      const t = getTranslations(locale);
      const others = PRODUCT_PAGES.map(([namespace]) => namespace).filter((namespace) => namespace !== "netWorthTracker");
      expect(others.map((namespace) => t(`lp.${namespace}.featuresIntro`))).not.toContain(
        t("lp.netWorthTracker.featuresIntro"),
      );
    });
  });
});

describe("the Portuguese copy of a product page", () => {
  // "seu/sua" is right for someone else's things ("a maioria das pessoas ... o seu rendimento").
  const THIRD_PERSON = [
    "A maioria das pessoas tem uma ideia aproximada do seu rendimento.",
    "Quase ninguém conhece o seu património líquido",
  ];
  const FORMAL =
    /(?<!\p{L})(você|seus?|suas?|possui|acompanhe|importe|ligue|veja|descubra|consulte|comece|experimente|escolha|defina|introduza|a WonderMoney)(?!\p{L})/iu;

  it.each(PRODUCT_PAGES)("%s addresses the reader as tu", (namespace) => {
    const copy = THIRD_PERSON.reduce((text, phrase) => text.replace(phrase, ""), JSON.stringify(pt.lp[namespace as keyof typeof pt.lp]));
    expect(copy.match(FORMAL)?.[0]).toBeUndefined();
  });
});

describe("the Portuguese catalogue", () => {
  it("calls the product o WonderMoney", () => {
    expect(JSON.stringify(pt).match(/.{0,30}(?<!\p{L})(?:a|da|na|pela|à|numa|uma) WonderMoney/giu) ?? []).toEqual([]);
  });

  it("addresses the reader as tu in the lines that once said você", () => {
    const { nextStepHeadline, guide } = pt.tools.unemploymentBenefit;
    const copy = [pt.lp.appFinancasPortugal.painIntro, guide.methodBudget, nextStepHeadline, pt.tools.sickPay.nextStepHeadline].join("\n");
    expect(copy).not.toMatch(/(?<!\p{L})(?:tentou|reconhecerá|deve|compare|veja|planeie)(?!\p{L})/iu);
  });
});
