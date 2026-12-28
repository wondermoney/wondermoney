// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { SUPPORTED_LANGS } from "@/lib/routes";
import { getTranslations } from "@/lib/translations";

import FinancialDisclaimer from "./FinancialDisclaimer";

const CALCULATOR = /calculator|calculadora|simulador|calculateur|Rechner|calcolatore/iu;

describe("FinancialDisclaimer", () => {
  afterEach(cleanup);

  it.each(SUPPORTED_LANGS)("%s: calls only a calculator page a calculator", (locale) => {
    const t = getTranslations(locale);
    const { container, rerender } = render(<FinancialDisclaimer locale={locale} />);
    expect(container.textContent).toBe(t("global.financialDisclaimer"));
    expect(container.textContent).toMatch(CALCULATOR);

    rerender(<FinancialDisclaimer locale={locale} textKey="global.pageDisclaimer" />);
    expect(container.textContent).toBe(t("global.pageDisclaimer"));
    expect(container.textContent).not.toMatch(CALCULATOR);
  });

  // Net worth tracker, portfolio tracker, the two feature pages and the net worth article.
  it.each([
    "src/components/pages/TopLevelPage.astro",
    "src/components/pages/FeaturePage.astro",
    "src/components/landing/HowToCalculateNetWorth.astro",
  ])("%s asks for the page's note", (file) => {
    expect(readFileSync(file, "utf8")).toContain('<FinancialDisclaimer locale={locale} textKey="global.pageDisclaimer"');
  });
});
