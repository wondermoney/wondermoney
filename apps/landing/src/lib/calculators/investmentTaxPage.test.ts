import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { getToolStaticPaths } from "../pageStaticPaths";
import { getRelatedContentTools } from "../relatedContentTools";
import { SUPPORTED_LANGS, resolveToolRouteIdFromLegacy, toLocalizedPath, type Lang } from "../routes";
import { buildToolsHub } from "../toolsCatalog";
import { getTranslations } from "../translations";

const slugs = {
  pt: "simulador-imposto-mais-valias-acoes-etfs",
  en: "portugal-shares-etf-capital-gains-calculator",
  es: "calculadora-plusvalias-acciones-etf-portugal",
  fr: "calculateur-plus-values-actions-etf-portugal",
  de: "aktien-etf-veraeusserungsgewinn-rechner-portugal",
  it: "calcolatore-plusvalenze-azioni-etf-portogallo",
} satisfies Record<Lang, string>;

function localeCopy(lang: Lang, base: "src" | "public") {
  const file = new URL(`../../../${base}/locales/${lang}/common.json`, import.meta.url);
  return JSON.parse(readFileSync(file, "utf8")).tools.investmentTax;
}

function copyShape(value: unknown): unknown {
  if (typeof value === "string") return value.match(/\{\{\w+\}\}/g)?.sort() ?? [];
  return Object.fromEntries(
    Object.entries(value as Record<string, unknown>).map(([key, entry]) => [key, copyShape(entry)]),
  );
}

describe("localized shares and ETF tax tool page", () => {
  it.each(SUPPORTED_LANGS)("prerenders and links to the calculator in %s", (lang) => {
    const href = `/${lang}/tools/${slugs[lang]}`;
    expect(toLocalizedPath("toolInvestmentTax", lang)).toBe(href);
    const paths = getToolStaticPaths(lang).filter((entry) => entry.props.routeId === "toolInvestmentTax");
    expect(paths).toHaveLength(1);
    expect(paths[0].params.tool).toBe(slugs[lang]);
    expect(resolveToolRouteIdFromLegacy(slugs[lang], lang)).toBe("toolInvestmentTax");
    expect(resolveToolRouteIdFromLegacy("toolInvestmentTax", lang)).toBe("toolInvestmentTax");
    expect(buildToolsHub(lang).flatMap((group) => group.tools)).toContainEqual(
      expect.objectContaining({ routeId: "toolInvestmentTax", href }),
    );
    const related = getRelatedContentTools(
      [{ href: toLocalizedPath("toolBrokerFees", lang) }], lang, getTranslations(lang),
    );
    expect(related).toContainEqual(expect.objectContaining({ href }));
  });

  it.each(SUPPORTED_LANGS)("has the same translation keys, placeholders and public mirror in %s", (lang) => {
    const copy = localeCopy(lang, "src");
    expect(copyShape(copy)).toEqual(copyShape(localeCopy("en", "src")));
    expect(localeCopy(lang, "public")).toEqual(copy);
  });

  it("has distinct titles and descriptions", () => {
    const copies = SUPPORTED_LANGS.map((lang) => localeCopy(lang, "src"));
    expect(new Set(copies.map((copy) => copy.pageTitle)).size).toBe(SUPPORTED_LANGS.length);
    expect(new Set(copies.map((copy) => copy.pageDescription)).size).toBe(SUPPORTED_LANGS.length);
  });

  it("names the supported tax year and its sources in every locale", () => {
    for (const lang of SUPPORTED_LANGS) {
      const copy = localeCopy(lang, "src");
      expect(JSON.stringify(copy.guide.sourcesTitle), lang).toMatch(/\S/);
      expect(copy.guide.reviewed, lang).toContain("{{year}}");
      expect(copy.guide.reviewed, lang).toContain("{{reviewed}}");
      expect(copy.guide.reviewed, lang).toContain("{{previousYear}}");
      expect(copy.pageTitle, lang).toContain("2026-2027");
    }
  });

  it("addresses the pt reader as tu", () => {
    expect(JSON.stringify(localeCopy("pt", "src"))).not.toMatch(/\bvocê\b|\bseu\b|\bsua\b|\bseus\b|\bsuas\b/iu);
  });
});
