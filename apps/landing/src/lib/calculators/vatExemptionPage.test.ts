import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { getToolStaticPaths } from "../pageStaticPaths";
import { buildToolsHub } from "../toolsCatalog";
import { buildToolsHubSearchItems } from "../toolsSearch";
import { filterSearchItems } from "../contentSearch";
import { SUPPORTED_LANGS, toLocalizedPath, resolveToolRouteIdFromLegacy, type Lang } from "../routes";
import { getTranslations } from "../translations";
import { VAT_EXEMPTION, VAT_EXEMPTION_EXAMPLE } from "./vatExemption";

const slugs = {
  pt: "simulador-isencao-iva-artigo-53", en: "portugal-vat-exemption-article-53-checker",
  es: "simulador-exencion-iva-articulo-53-portugal", fr: "simulateur-franchise-tva-article-53-portugal",
  de: "mehrwertsteuerbefreiung-artikel-53-portugal", it: "verifica-esenzione-iva-articolo-53-portogallo",
} satisfies Record<Lang, string>;
const copy = (locale: Lang, base = "src") => JSON.parse(readFileSync(new URL(`../../../${base}/locales/${locale}/common.json`, import.meta.url), "utf8")).tools.vatExemption;
function shape(value: unknown): unknown {
  if (typeof value === "string") return value.match(/\{\{\w+\}\}/g)?.sort() ?? [];
  return Object.fromEntries(Object.entries(value as Record<string, unknown>).map(([key, entry]) => [key, shape(entry)]));
}

describe("VAT exemption page", () => {
  it.each(SUPPORTED_LANGS)("is discoverable and prerenders in %s", (locale) => {
    const href = `/${locale}/tools/${slugs[locale]}`;
    expect(toLocalizedPath("toolVatExemption", locale)).toBe(href);
    expect(getToolStaticPaths(locale).filter((entry) => entry.props.routeId === "toolVatExemption")).toEqual([
      expect.objectContaining({ params: { tool: slugs[locale] } }),
    ]);
    expect(resolveToolRouteIdFromLegacy(slugs[locale], locale)).toBe("toolVatExemption");
    expect(buildToolsHub(locale).flatMap((group) => group.tools)).toContainEqual(expect.objectContaining({ routeId: "toolVatExemption", href }));
    expect(filterSearchItems(buildToolsHubSearchItems(locale, getTranslations(locale)), "IVA")?.map((entry) => entry.href)).toContain(href);
  });

  it.each(SUPPORTED_LANGS)("preserves all keys, placeholders and browser copy in %s", (locale) => {
    expect(shape(copy(locale))).toEqual(shape(copy("en")));
    expect(copy(locale, "public")).toEqual(copy(locale));
    const { year } = VAT_EXEMPTION_EXAMPLE;
    expect(year).toBe(VAT_EXEMPTION.years.at(-1));
    expect(copy(locale).pageTitle.match(/20\d{2}/g)).toEqual([String(year)]);
    expect(copy(locale).pageDescription).toContain(String(year));
    expect(copy(locale).guide.reviewed).toContain("{{reviewed}}");
  });

  it("has localized metadata and the pt-PT form of address", () => {
    expect(new Set(SUPPORTED_LANGS.map((locale) => copy(locale).pageTitle)).size).toBe(6);
    expect(new Set(SUPPORTED_LANGS.map((locale) => copy(locale).pageDescription)).size).toBe(6);
    expect(JSON.stringify(copy("pt"))).not.toMatch(/\bvocê\b|\bseu\b|\bsua\b|\bseus\b|\bsuas\b/iu);
  });
});
