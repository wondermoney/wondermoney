import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { getToolStaticPaths } from "../pageStaticPaths";
import { getRelatedContentTools } from "../relatedContentTools";
import { SUPPORTED_LANGS, resolveToolRouteIdFromLegacy, toLocalizedPath, type Lang } from "../routes";
import { buildToolsHub, getToolCatalogEntry } from "../toolsCatalog";
import { getTranslations } from "../translations";

const slugs = {
	pt: "simulador-abono-de-familia",
	en: "portugal-family-allowance-calculator",
	es: "calculadora-abono-de-familia-portugal",
	fr: "calculateur-allocation-familiale-portugal",
	de: "kindergeld-portugal-rechner",
	it: "calcolatore-assegno-familiare-portogallo",
} satisfies Record<Lang, string>;

function localeCopy(lang: Lang, base: "src" | "public") {
	const file = new URL(`../../../${base}/locales/${lang}/common.json`, import.meta.url);
	return JSON.parse(readFileSync(file, "utf8")).tools.familyAllowance;
}

function copyShape(value: unknown): unknown {
	if (typeof value === "string") return value.match(/\{\{\w+\}\}/g)?.sort() ?? [];
	return Object.fromEntries(
		Object.entries(value as Record<string, unknown>).map(([key, entry]) => [key, copyShape(entry)]),
	);
}

describe("localized family allowance tool page", () => {
	it.each(SUPPORTED_LANGS)("prerenders and links to the calculator in %s", (lang) => {
		const href = `/${lang}/tools/${slugs[lang]}`;
		expect(toLocalizedPath("toolFamilyAllowance", lang)).toBe(href);
		const paths = getToolStaticPaths(lang).filter((entry) => entry.props.routeId === "toolFamilyAllowance");
		expect(paths).toHaveLength(1);
		expect(paths[0].params.tool).toBe(slugs[lang]);
		expect(resolveToolRouteIdFromLegacy(slugs[lang], lang)).toBe("toolFamilyAllowance");
		expect(resolveToolRouteIdFromLegacy("abono-de-familia", lang)).toBe("toolFamilyAllowance");
		expect(buildToolsHub(lang).flatMap((group) => group.tools)).toContainEqual(
			expect.objectContaining({ routeId: "toolFamilyAllowance", href }),
		);
	});

	it("sits with the household's other money, and suggests the budget to put the allowance in", () => {
		const entry = getToolCatalogEntry("toolFamilyAllowance");

		expect(entry.group).toBe("budgetAndSave");
		expect(entry.subgroup).toBe("planAndSave");
		expect(entry.related).toEqual(["toolNetSalary", "toolChristmasAllowance", "toolHouseholdBudget"]);
	});

	it.each(SUPPORTED_LANGS)("links to the household budget from the pay and budget pages in %s", (lang) => {
		const t = getTranslations(lang);
		const href = toLocalizedPath("toolFamilyAllowance", lang);

		for (const source of ["toolHouseholdBudget", "toolNetSalary", "toolChristmasAllowance"] as const) {
			const related = getRelatedContentTools([{ href: toLocalizedPath(source, lang) }], lang, t);
			expect(related, source).toContainEqual(expect.objectContaining({ href }));
		}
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

	it.each(SUPPORTED_LANGS)("names the 2027 act and the years the calculator covers in %s", (lang) => {
		const copy = localeCopy(lang, "src");

		expect(copy.pageTitle).toContain("2027");
		expect(copy.pageDescription).toContain("2027");
		expect(copy.guide.tableNote).toContain("620-F/2026/1");
		expect(copy.guide.sourceAmounts2027).toContain("620-F/2026/1");
		expect(copy.guide.sourceIas2027).toContain("620-E/2026/1");
		expect(copy.guide.sourceAmounts2026).toContain("60/2026/1");
		expect(copy.guide.scopeSupportedBody).toMatch(/2026 .*2027/);
	});

	it("addresses the pt reader as tu", () => {
		const copy = JSON.stringify(localeCopy("pt", "src"));

		expect(copy).not.toMatch(/\bvocê\b|\bseu\b|\bsua\b|\bseus\b|\bsuas\b/iu);
	});

	it.each(SUPPORTED_LANGS)("says what the estimate covers and what it leaves out in %s", (lang) => {
		const copy = localeCopy(lang, "src");

		for (const key of ["scopeSupportedBody", "scopeUnsupportedBody", "scopePrenatalBody", "scopeIncomeBody"] as const) {
			expect(copy.guide[key], key).toMatch(/\S/);
		}
		expect(copy.result.coverage).toMatch(/\S/);
		// The pre-natal allowance is named in every locale, so a pregnant reader is not left without it.
		expect(copy.guide.scopePrenatalTerm).toMatch(/\S/);
		expect(copy.guide.scopePrenatalBody).toMatch(/35|35%/);
	});

	it("names no third-party calculator in any locale", () => {
		for (const lang of SUPPORTED_LANGS) {
			const copy = JSON.stringify(localeCopy(lang, "src")).toLowerCase();
			for (const word of ["simula.pt", "doutorfinancas", "deco.proteste", "montepio", "santander", "cgd"]) {
				expect(copy, `${lang}: ${word}`).not.toContain(word);
			}
		}
	});
});
