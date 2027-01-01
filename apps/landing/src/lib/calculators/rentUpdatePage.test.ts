import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { getToolStaticPaths } from "../pageStaticPaths";
import { getRelatedContentTools } from "../relatedContentTools";
import { SUPPORTED_LANGS, resolveToolRouteIdFromLegacy, toLocalizedPath, type Lang } from "../routes";
import { buildToolsHub, getToolCatalogEntry } from "../toolsCatalog";
import { getTranslations } from "../translations";

const slugs = {
  pt: "simulador-atualizacao-rendas",
  en: "portugal-rent-update-calculator",
  es: "calculadora-actualizacion-rentas-portugal",
  fr: "calculateur-revalorisation-loyer-portugal",
  de: "mietanpassung-rechner-portugal",
  it: "calcolatore-aggiornamento-affitto-portogallo",
} satisfies Record<Lang, string>;

function localeCopy(lang: Lang, base: "src" | "public") {
  const file = new URL(`../../../${base}/locales/${lang}/common.json`, import.meta.url);
  return JSON.parse(readFileSync(file, "utf8")).tools.rentUpdate;
}

function copyShape(value: unknown): unknown {
  if (typeof value === "string") return value.match(/\{\{\w+\}\}/g)?.sort() ?? [];
  return Object.fromEntries(
    Object.entries(value as Record<string, unknown>).map(([key, entry]) => [key, copyShape(entry)]),
  );
}

describe("localized rent update tool page", () => {
  it.each(SUPPORTED_LANGS)("prerenders and links to the calculator in %s", (lang) => {
    const href = `/${lang}/tools/${slugs[lang]}`;
    expect(toLocalizedPath("toolRentUpdate", lang)).toBe(href);
    const paths = getToolStaticPaths(lang).filter((entry) => entry.props.routeId === "toolRentUpdate");
    expect(paths).toHaveLength(1);
    expect(paths[0].params.tool).toBe(slugs[lang]);
    expect(resolveToolRouteIdFromLegacy(slugs[lang], lang)).toBe("toolRentUpdate");
    expect(buildToolsHub(lang).flatMap((group) => group.tools)).toContainEqual(
      expect.objectContaining({ routeId: "toolRentUpdate", href }),
    );
    // The household budget is the tool's next step, and links back to it from its own page.
    const related = getRelatedContentTools(
      [{ href: toLocalizedPath("toolHouseholdBudget", lang) }], lang, getTranslations(lang),
    );
    expect(related).toContainEqual(expect.objectContaining({ href }));
  });

  it.each(SUPPORTED_LANGS)("links the result on the NRAU pages in %s", (lang) => {
    const t = getTranslations(lang);
    const href = toLocalizedPath("toolRentUpdate", lang);

    for (const source of ["toolBuyVsRent", "toolPropertyTax", "toolPurchaseTaxes"] as const) {
      const related = getRelatedContentTools([{ href: toLocalizedPath(source, lang) }], lang, t);
      expect(related, source).toContainEqual(expect.objectContaining({ href }));
    }
  });

  it("suggests the household budget first, then the rent support and housing pages", () => {
    expect(getToolCatalogEntry("toolRentUpdate").related).toEqual([
      "toolHouseholdBudget",
      "toolPorta65",
      "toolBuyVsRent",
      "toolEmergencyFund",
      "toolPropertyTax",
    ]);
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

  it("addresses the pt reader as tu and the de reader as Sie", () => {
    const pt = JSON.stringify(localeCopy("pt", "src"));
    const de = JSON.stringify(localeCopy("de", "src"));

    expect(pt).not.toMatch(/\bvocê\b|\bseu\b|\bsua\b|\bseus\b|\bsuas\b/iu);
    expect(de).not.toMatch(/(?<!\p{L})(?:du|dein|deine|deinen|deinem|deiner|deines|dir|dich|euch)(?!\p{L})/iu);
  });

  it("says which leases it covers and that it is not legal advice", () => {
    for (const lang of SUPPORTED_LANGS) {
      const copy = localeCopy(lang, "src");
      expect(copy.result.coverage, lang).toMatch(/\S/);
      expect(copy.guide.scopeUnsupportedBody, lang).toMatch(/\S/);
    }
    expect(localeCopy("pt", "src").result.coverage).toContain("Não é aconselhamento jurídico");
  });

  it("states the years the coefficients cover and when the next one appears, from the data", () => {
    for (const lang of SUPPORTED_LANGS) {
      const copy = localeCopy(lang, "src");
      // The years and the figure come from the series, so a new coefficient updates the sentence.
      expect(copy.guide.nextCoefficient, lang).toContain("{{firstYear}}");
      expect(copy.guide.nextCoefficient, lang).toContain("{{lastYear}}");
      expect(copy.guide.nextCoefficient, lang).toContain("{{lastCoefficient}}");
      expect(copy.guide.nextCoefficient, lang).toContain("{{lastAct}}");
      expect(copy.guide.nextCoefficient, lang).toContain("{{nextYear}}");
      expect(copy.guide.nextCoefficient, lang).not.toMatch(/\d{4}/);
      expect(copy.guide.nextCoefficientTitle, lang).toMatch(/\S/);
    }
  });

  it("explains the withholding and the moderate rent ceiling in every locale", () => {
    for (const lang of SUPPORTED_LANGS) {
      const copy = localeCopy(lang, "src");
      expect(copy.tenantOptions.company, lang).toMatch(/\S/);
      expect(copy.tenantOptions.companyModerate, lang).toMatch(/\S/);
      expect(copy.result.withholdingRate, lang).toMatch(/\S/);
      expect(copy.result.moderateAboveLimit, lang).toContain("{{limit}}");
      // The 10% rate ended with 2026, and every locale names the article and the day.
      for (const text of [copy.result.moderateRevoked, copy.result.moderateUntil2026, copy.guide.method.withholding]) {
        expect(text, lang).toMatch(/106\.º.*71-D\/2026|71-D\/2026.*106\.º/);
        expect(text, lang).toMatch(/(?<!\d)1(?:er|°|\.)? (?:de )?\p{L}+ (?:de )?2027/u);
      }
      expect(copy.guide.method.withholding, lang).not.toContain("2029");
      expect(copy.result.overThreeYears, lang).toMatch(/1077/);
      expect(copy.periodicities.quarterly, lang).toMatch(/\S/);
      expect(copy.periodUnits.quarterly, lang).toMatch(/\S/);
    }
  });
});
