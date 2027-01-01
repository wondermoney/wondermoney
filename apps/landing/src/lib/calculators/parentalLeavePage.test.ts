import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { PARENTAL_LEAVE_ARRANGEMENTS, PARENTAL_LEAVE_SOURCES, PARENTAL_LEAVE_YEAR, PARENTAL_LEAVE_YEARS } from "./parentalLeave";
import { getToolStaticPaths } from "../pageStaticPaths";
import { getRelatedContentTools } from "../relatedContentTools";
import { SUPPORTED_LANGS, resolveToolRouteIdFromLegacy, toLocalizedPath, type Lang } from "../routes";
import { buildToolsHub, getToolCatalogEntry } from "../toolsCatalog";
import { getTranslations } from "../translations";

const slugs = {
  pt: "simulador-licenca-parental",
  en: "portugal-parental-leave-calculator",
  es: "calculadora-permiso-parental-portugal",
  fr: "calculateur-conge-parental-portugal",
  de: "elternzeit-rechner-portugal",
  it: "calcolatore-congedo-parentale-portogallo",
} satisfies Record<Lang, string>;

function localeCopy(lang: Lang, base: "src" | "public") {
  const file = new URL(`../../../${base}/locales/${lang}/common.json`, import.meta.url);
  return JSON.parse(readFileSync(file, "utf8")).tools.parentalLeave;
}

function copyShape(value: unknown): unknown {
  if (typeof value === "string") return value.match(/\{\{\w+\}\}/g)?.sort() ?? [];
  return Object.fromEntries(
    Object.entries(value as Record<string, unknown>).map(([key, entry]) => [key, copyShape(entry)]),
  );
}

describe("localized parental leave tool page", () => {
  it.each(SUPPORTED_LANGS)("prerenders and links to the calculator in %s", (lang) => {
    const href = `/${lang}/tools/${slugs[lang]}`;
    expect(toLocalizedPath("toolParentalLeave", lang)).toBe(href);
    const paths = getToolStaticPaths(lang).filter((entry) => entry.props.routeId === "toolParentalLeave");
    expect(paths).toHaveLength(1);
    expect(paths[0].params.tool).toBe(slugs[lang]);
    expect(resolveToolRouteIdFromLegacy(slugs[lang], lang)).toBe("toolParentalLeave");
    expect(buildToolsHub(lang).flatMap((group) => group.tools)).toContainEqual(
      expect.objectContaining({ routeId: "toolParentalLeave", href }),
    );
    // The household budget is the tool's next step, and links back to it from its own page.
    const related = getRelatedContentTools(
      [{ href: toLocalizedPath("toolHouseholdBudget", lang) }], lang, getTranslations(lang),
    );
    expect(related).toContainEqual(expect.objectContaining({ href }));
  });

  it("suggests the household budget first, then the salary pages", () => {
    expect(getToolCatalogEntry("toolParentalLeave").related).toEqual([
      "toolHouseholdBudget",
      "toolNetSalary",
      "toolEmergencyFund",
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

  it("names one option per arrangement the law pays, and the year", () => {
    for (const lang of SUPPORTED_LANGS) {
      const copy = localeCopy(lang, "src");
      const ids = PARENTAL_LEAVE_YEARS.flatMap((year) => PARENTAL_LEAVE_ARRANGEMENTS[year].map((entry) => entry.id));
      expect(Object.keys(copy.arrangementOptions).sort()).toEqual([...new Set(ids)].sort());
      for (const option of Object.values(copy.arrangementOptions)) {
        expect(option, lang).toContain("{{days}}");
        expect(option, lang).toContain("{{rate}}");
      }
      expect(copy.title, lang).toContain(String(PARENTAL_LEAVE_YEAR));
      expect(copy.pageTitle, lang).toContain(String(PARENTAL_LEAVE_YEAR));
      for (const year of PARENTAL_LEAVE_YEARS) {
        for (const entry of PARENTAL_LEAVE_ARRANGEMENTS[year]) {
          const help = copy.help[`arrangement${year}`];
          expect(help, `${lang} ${year} ${entry.id}`).toContain(String(entry.days));
          expect(help, `${lang} ${year} ${entry.id}`).toMatch(new RegExp(`\\b${entry.rateBp / 100}\\s?%`));
        }
      }
    }
  });

  it.each(SUPPORTED_LANGS)("names its sources and review date in %s", (lang) => {
    const { guide } = localeCopy(lang, "src");
    expect(guide.reviewed).toContain("{{reviewed}}");
    expect(guide.sourceGuide).toContain("3010");
    for (const key of ["sourceLaw2027", "sourceIas2027", "sourceCitizen", "sourceLaw", "sourceAmendment", "sourceReplacement"]) {
      expect(guide[key], `${lang} guide.${key}`).toBeTruthy();
    }
    expect(PARENTAL_LEAVE_SOURCES.guide).toContain("seg-social.pt");
    expect(PARENTAL_LEAVE_SOURCES.law).toContain("diariodarepublica.pt");
  });

  it("says what the estimate leaves out in every locale", () => {
    for (const lang of SUPPORTED_LANGS) {
      const copy = localeCopy(lang, "src");
      expect(copy.guide.scopeSupportedBody, lang).toMatch(/\S/);
      expect(copy.guide.scopeUnsupportedBody, lang).toMatch(/\S/);
      expect(copy.guide.scopeUnsupportedBody, lang).toContain("2027");
      expect(copy.result.estimate, lang).toMatch(/\S/);
    }
  });

  it("names the rate of every kind of day, and says what its months are, in every locale", () => {
    for (const lang of SUPPORTED_LANGS) {
      const copy = localeCopy(lang, "src");
      // The note beside the result: her arrangement day, her 100% day, his exclusive day.
      expect(copy.result.benefitNote, lang).toContain("{{motherDaily}}");
      expect(copy.result.benefitNote, lang).toContain("{{motherFullDaily}}");
      expect(copy.result.benefitNote, lang).toContain("{{fatherDaily}}");
      // No ceiling on the reference remuneration, so nothing to warn about.
      expect(copy.result.capped, lang).toBeUndefined();
      expect(copy.result.floor, lang).toContain("{{minimum}}");
      expect(copy.result.social, lang).toContain("{{amount}}");
      expect(copy.result.multiple, lang).toContain("{{days}}");
      expect(copy.result.partTime, lang).toContain("{{days}}");
      expect(copy.result.partTime, lang).toContain("{{halfDays}}");
      expect(copy.result.daysOverlap, lang).toMatch(/\S/);
      expect(copy.regimeOptions.social, lang).toMatch(/\S/);
      // Since 2027 there is no social subsidy, and the page says what replaced it.
      expect(copy.help.noContributions, lang).toContain("166/2026");
      expect(copy.help.year, lang).toContain("71-C/2026");
      // The table's months are the leave's own 30-day periods, and the note says which year's rules it used.
      expect(copy.result.tableNote, lang).toContain("{{year}}");
    }
  });
});
