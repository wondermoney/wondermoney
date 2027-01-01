import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { getToolStaticPaths } from "../pageStaticPaths";
import { getRelatedContentTools } from "../relatedContentTools";
import { SUPPORTED_LANGS, resolveToolRouteIdFromLegacy, toLocalizedPath, type Lang } from "../routes";
import { buildToolsHub, getToolCatalogEntry } from "../toolsCatalog";
import { getTranslations } from "../translations";
import { PORTA65_REFERENCE_RENTS, PORTA65_REFERENCE_RENTS_SOURCE } from "./data/porta65ReferenceRents";
import { RMMG_CENTS } from "./data/minimumWage";
import { PORTA65_LIMITS, PORTA65_SUPPORT_BANDS, referenceRentUpdateBp } from "./porta65";

const slugs = {
  pt: "simulador-porta-65-jovem",
  en: "portugal-porta-65-jovem-calculator",
  es: "calculadora-porta-65-jovem-portugal",
  fr: "calculateur-porta-65-jovem-portugal",
  de: "porta-65-jovem-rechner-portugal",
  it: "calcolatore-porta-65-jovem-portogallo",
} satisfies Record<Lang, string>;

function localeCopy(lang: Lang, base: "src" | "public") {
  const file = new URL(`../../../${base}/locales/${lang}/common.json`, import.meta.url);
  return JSON.parse(readFileSync(file, "utf8")).tools.porta65;
}

function copyShape(value: unknown): unknown {
  if (typeof value === "string") return value.match(/\{\{\w+\}\}/g)?.sort() ?? [];
  return Object.fromEntries(
    Object.entries(value as Record<string, unknown>).map(([key, entry]) => [key, copyShape(entry)]),
  );
}

describe("localized Porta 65 Jovem tool page", () => {
  it.each(SUPPORTED_LANGS)("prerenders and links to the calculator in %s", (lang) => {
    const href = `/${lang}/tools/${slugs[lang]}`;
    expect(toLocalizedPath("toolPorta65", lang)).toBe(href);
    const paths = getToolStaticPaths(lang).filter((entry) => entry.props.routeId === "toolPorta65");
    expect(paths).toHaveLength(1);
    expect(paths[0].params.tool).toBe(slugs[lang]);
    expect(resolveToolRouteIdFromLegacy(slugs[lang], lang)).toBe("toolPorta65");
    expect(buildToolsHub(lang).flatMap((group) => group.tools)).toContainEqual(
      expect.objectContaining({ routeId: "toolPorta65", href }),
    );
    // The household budget is the tool's next step, and links back to it from its own page.
    const related = getRelatedContentTools(
      [{ href: toLocalizedPath("toolHouseholdBudget", lang) }], lang, getTranslations(lang),
    );
    expect(related).toContainEqual(expect.objectContaining({ href }));
  });

  it.each(SUPPORTED_LANGS)("links to the tool from the housing pages in %s", (lang) => {
    const t = getTranslations(lang);
    const href = toLocalizedPath("toolPorta65", lang);

    for (const source of ["toolHouseholdBudget", "toolBuyVsRent", "toolRentUpdate"] as const) {
      const related = getRelatedContentTools([{ href: toLocalizedPath(source, lang) }], lang, t);
      expect(related, source).toContainEqual(expect.objectContaining({ href }));
    }
  });

  it("suggests the household budget first, then the rent update, buy-versus-rent and savings goal", () => {
    expect(getToolCatalogEntry("toolPorta65").related).toEqual([
      "toolHouseholdBudget",
      "toolRentUpdate",
      "toolBuyVsRent",
      "toolSavingsGoal",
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

  it("says what the estimate covers and that it is not a guarantee", () => {
    for (const lang of SUPPORTED_LANGS) {
      const copy = localeCopy(lang, "src");
      expect(copy.result.coverage, lang).toMatch(/\S/);
      expect(copy.guide.scopeUnsupportedBody, lang).toMatch(/\S/);
    }
    expect(localeCopy("pt", "src").result.coverage).toContain("listas de espera");
    expect(localeCopy("pt", "src").guide.scopeUnsupportedBody).toContain("lista de espera");
  });

  it("names each of the programme's conditions, the ones it cannot check included", () => {
    const ids = [
      "age",
      "typology",
      "effortRate",
      "incomeRmmg",
      "incomeReference",
      "rentReference",
      "otherHome",
      "landlord",
    ];
    for (const lang of SUPPORTED_LANGS) {
      const copy = localeCopy(lang, "src");
      expect(Object.keys(copy.conditions).sort()).toEqual(
        ["title", "note", ...ids].sort(),
      );
      for (const id of ids) expect(copy.conditions[id].label, `${lang} conditions.${id}.label`).toMatch(/\S/);
    }
  });

  it("states the reference rent's act, year and read date from the table itself", () => {
    for (const lang of SUPPORTED_LANGS) {
      const copy = localeCopy(lang, "src");
      expect(copy.result.tableNote, lang).toContain("{{year}}");
      expect(copy.result.tableNote, lang).toContain("{{date}}");
      expect(copy.result.tableNote, lang).toContain("{{municipality}}");
      expect(copy.result.tableNote, lang).toContain("{{act}}");
      for (const placeholder of ["{{year}}", "{{act}}", "{{update}}", "{{referenceRent}}"]) {
        expect(copy.result.tableNoteUpdated, lang).toContain(placeholder);
      }
      expect(copy.help.municipality, lang).toContain("{{act}}");
      expect(copy.result.coverage, lang).toContain("{{act}}");
    }
  });

  it("names the act the reference rent comes from and the table it replaced", () => {
    const pt = localeCopy("pt", "src");

    // The page cannot quote December figures in silence: it says which portaria fixes them and
    // which earlier table they replaced.
    expect(pt.result.coverage).toContain("{{act}}");
    expect(PORTA65_REFERENCE_RENTS_SOURCE.act).toContain("Portaria n.º 454/2026/1");
    expect(pt.result.coverage).toContain("Programa de Apoio ao Arrendamento");
    expect(pt.result.coverage).toContain("setembro de 2026");
    expect(pt.guide.method.income).toContain("alínea d)");
    expect(pt.guide.method.scale).toContain("monoparentalidade");
  });
});

describe("the dated figures behind the page", () => {
  it("is the 2026 table, read on a date in the same month the page says it was reviewed", () => {
    expect(PORTA65_REFERENCE_RENTS_SOURCE.year).toBe(2026);
    expect(PORTA65_REFERENCE_RENTS_SOURCE.url).toContain("diariodarepublica.pt");
    expect(PORTA65_REFERENCE_RENTS_SOURCE.act).toContain("454/2026/1");
    expect(PORTA65_REFERENCE_RENTS_SOURCE.readOn).toBe(PORTA65_LIMITS.reviewed);
    // In force since 14 October 2026, its limits running from 1 September 2026.
    expect(PORTA65_REFERENCE_RENTS_SOURCE.inForceOn).toBe("2026-10-14");
    expect(PORTA65_REFERENCE_RENTS_SOURCE.effectsFrom).toBe("2026-09-01");
    expect(PORTA65_REFERENCE_RENTS).toHaveLength(308);
  });

  it("comes from the portal and the Diário da República, never a calculator site", () => {
    const urls = [
      PORTA65_LIMITS.rmmgSourceUrl,
      PORTA65_LIMITS.programmeUrl,
      PORTA65_LIMITS.faqUrl,
      PORTA65_LIMITS.decreeUrl,
      PORTA65_LIMITS.portariaUrl,
      PORTA65_LIMITS.portariaPdfUrl,
      PORTA65_LIMITS.rsaaUrl,
      PORTA65_LIMITS.referenceRentsUrl,
      PORTA65_LIMITS.referenceRentsPdfUrl,
      PORTA65_LIMITS.referenceRentsEarlierUrl,
    ];
    for (const url of urls) {
      expect(url).toMatch(
        /^https:\/\/(files\.|www\.)?(portaldahabitacao|diariodarepublica)\.(pt|gov\.pt)\//,
      );
    }
  });

  it("keeps the minimum wage and the support bands the acts set", () => {
    expect(RMMG_CENTS).toEqual({ 2026: 920_00, 2027: 970_00 });
    expect(referenceRentUpdateBp(2026)).toBe(0);
    expect(referenceRentUpdateBp(2027)).toBe(256);
    expect(PORTA65_LIMITS.maxEffortRateBp).toBe(6_000);
    expect(PORTA65_LIMITS.coupleMaxAge).toBe(37);
    expect(PORTA65_SUPPORT_BANDS.map((band) => band.percentagesBp)).toEqual([
      [5_000, 3_500, 2_500],
      [4_000, 3_000, 2_000],
      [3_000, 2_000, 1_000],
    ]);
  });
});
