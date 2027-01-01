import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { filterSearchItems, normalizeSearchText } from "./contentSearch";
import { SUPPORTED_LANGS, toLocalizedPath } from "./routes";
import { TOOLS_CATALOG, TOOLS_IN_DISPLAY_ORDER, toolAnalyticsName } from "./toolsCatalog";
import { TOOL_SEARCH_ALIASES, buildToolsHubSearchItems, getToolSearchKeywords } from "./toolsSearch";
import { getTranslations } from "./translations";

function keysForQuery(locale: (typeof SUPPORTED_LANGS)[number], query: string): string[] {
	const t = getTranslations(locale);
	const items = buildToolsHubSearchItems(locale, t);
	const matches = filterSearchItems(items, query) ?? [];
	const keyByHref = new Map(TOOLS_CATALOG.map((tool) => [toLocalizedPath(tool.routeId, locale), tool.key]));
	return matches.map((item) => keyByHref.get(item.href)!);
}

describe("normalizeSearchText", () => {
	it("strips diacritics, folds case and German eszett, and collapses punctuation", () => {
		expect(normalizeSearchText("Crédito Habitação")).toBe("credito habitacao");
		expect(normalizeSearchText("Salário Líquido 2026")).toBe("salario liquido 2026");
		expect(normalizeSearchText("S&P 500")).toBe("s p 500");
		expect(normalizeSearchText("Veräußerungsgewinn")).toBe("verausserungsgewinn");
	});
});

describe("tools search catalog coverage", () => {
	it("covers every tool in TOOLS_CATALOG across all six locales with non-empty aliases", () => {
		const aliasKeys = Object.keys(TOOL_SEARCH_ALIASES).sort();
		const catalogKeys = TOOLS_CATALOG.map((tool) => tool.key).sort();

		expect(aliasKeys).toEqual(catalogKeys);

		for (const tool of TOOLS_CATALOG) {
			const key = tool.key;
			for (const lang of SUPPORTED_LANGS) {
				const aliases = TOOL_SEARCH_ALIASES[key].byLocale[lang];
				expect(aliases.length, `${lang} aliases for ${key}`).toBeGreaterThan(0);
				for (const alias of aliases) {
					expect(alias, `${lang} alias for ${key}`).toEqual(expect.stringMatching(/\S/));
				}

				const keywords = getToolSearchKeywords(key, lang, {
					shortName: getTranslations(lang)(`tools.${key}.shortName`),
					comparator: Boolean("comparator" in tool && tool.comparator),
				});
				expect(new Set(keywords).size).toBe(keywords.length);
			}
		}
	});

	it.each(SUPPORTED_LANGS)("builds search items for every tool in %s with hub tracking metadata", (lang) => {
		const t = getTranslations(lang);
		const items = buildToolsHubSearchItems(lang, t);

		expect(items).toHaveLength(TOOLS_IN_DISPLAY_ORDER.length);

		for (let index = 0; index < TOOLS_IN_DISPLAY_ORDER.length; index += 1) {
			const tool = TOOLS_IN_DISPLAY_ORDER[index];
			const item = items[index];
			expect(item.href).toBe(toLocalizedPath(tool.routeId, lang));
			expect(item.title).toBe(t(`tools.${tool.key}.title`));
			expect(item.description).toBe(t(`tools.${tool.key}.description`));
			expect(item.category).toBe(t(`tools.hub.groups.${tool.group}.title`));
			expect(item.data).toEqual({
				"data-tools-hub-link": "tool",
				"data-tool": toolAnalyticsName(tool.key),
				"data-group": tool.group,
				"data-position": String(index + 1),
			});
		}
	});

	it("keeps pt aliases free of você/seu and de aliases free of informal du/dein", () => {
		const ptAliases = Object.values(TOOL_SEARCH_ALIASES).flatMap((entry) => entry.byLocale.pt).join(" ");
		const deAliases = Object.values(TOOL_SEARCH_ALIASES).flatMap((entry) => entry.byLocale.de).join(" ");

		expect(ptAliases).not.toMatch(/\bvocê\b|\bseu\b|\bsua\b|\bseus\b|\bsuas\b/iu);
		expect(deAliases).not.toMatch(/(?<!\p{L})(?:du|dein|deine|deinen|deinem|deiner|deines|dir|dich|euch)(?!\p{L})/iu);
	});
});

describe("tools hub search matching", () => {
	it("returns null for an empty or whitespace query so task-based browsing stays default", () => {
		const t = getTranslations("pt");
		const items = buildToolsHubSearchItems("pt", t);

		expect(filterSearchItems(items, "")).toBeNull();
		expect(filterSearchItems(items, "   ")).toBeNull();
	});

	it("matches familiar Portuguese names and acronyms accurately across locales", () => {
		for (const lang of SUPPORTED_LANGS) {
			expect(keysForQuery(lang, "IRS Jovem")).toEqual(["withholdingTables", "irsAnnual", "netSalary"]);
			expect(keysForQuery(lang, "TAEG")).toEqual(expect.arrayContaining(["mortgage", "carLoan", "personalLoan"]));
			expect(keysForQuery(lang, "MTIC")).toEqual(["mortgage", "carLoan", "personalLoan"]);
			expect(keysForQuery(lang, "IMT")).toEqual(expect.arrayContaining(["purchaseTaxes", "youthMortgage"]));
			expect(keysForQuery(lang, "IMI")[0]).toBe("propertyTax");
			expect(keysForQuery(lang, "IUC")[0]).toBe("vehicleTax");
			expect(keysForQuery(lang, "PPR")[0]).toBe("pprComparison");
			expect(keysForQuery(lang, "Euribor")[0]).toBe("euribor");
			expect(keysForQuery(lang, "FIRE")[0]).toBe("fire");
			expect(keysForQuery(lang, "Certificados de Aforro")[0]).toBe("savingsCertificates");
			expect(keysForQuery(lang, "Porta 65")[0]).toBe("porta65");
			expect(keysForQuery(lang, "Porta65")[0]).toBe("porta65");
			expect(keysForQuery(lang, "ERSE")).toEqual(expect.arrayContaining(["electricityIndex", "electricityTariffComparison"]));
			expect(keysForQuery(lang, "OMIE")).toEqual(["electricityTariffComparison"]);
			expect(keysForQuery(lang, "recibos verdes")).toEqual(["recibosVerdes", "categoryBRegime", "irsAnnual", "vatExemption", "porta65"]);
			expect(keysForQuery(lang, "Creche Feliz")).toEqual(["childcare"]);
			expect(keysForQuery(lang, "SP500")[0]).toBe("sp500History");
		}
	});

	it("matches without accents or exact casing", () => {
		expect(keysForQuery("pt", "salario liquido")[0]).toBe("netSalary");
		expect(keysForQuery("pt", "credito habitacao")[0]).toBe("mortgage");
		expect(keysForQuery("pt", "patrimonio liquido")[0]).toBe("netWorth");
		expect(keysForQuery("pt", "amortizacao")[0]).toBe("earlyRepayment");
		expect(keysForQuery("pt", "baixa medica")[0]).toBe("sickPay");
		expect(keysForQuery("pt", "subsidio de ferias")[0]).toBe("holidayAllowance");
	});

	it("matches localized everyday names in non-Portuguese locales", () => {
		expect(keysForQuery("en", "take-home pay")).toContain("netSalary");
		expect(keysForQuery("en", "stamp duty")).toContain("purchaseTaxes");
		expect(keysForQuery("en", "APR")).toEqual(expect.arrayContaining(["mortgage", "carLoan", "personalLoan"]));
		expect(keysForQuery("es", "hipoteca")).toContain("mortgage");
		expect(keysForQuery("fr", "pret immobilier")).toContain("mortgage");
		expect(keysForQuery("de", "Nettolohn")).toContain("netSalary");
		expect(keysForQuery("de", "Effektivzins")).toEqual(expect.arrayContaining(["mortgage", "carLoan", "personalLoan"]));
		expect(keysForQuery("de", "steuer")).toContain("irsAnnual");
		expect(keysForQuery("it", "mutuo")).toContain("mortgage");
		expect(keysForQuery("pt", "idade da reforma")[0]).toBe("retirementDate");
		expect(keysForQuery("pt", "ISV")[0]).toBe("isv");
		expect(keysForQuery("pt", "importar carro")).toContain("isv");
		expect(keysForQuery("en", "car import tax")).toContain("isv");
		expect(keysForQuery("pt", "contabilidade organizada")[0]).toBe("categoryBRegime");
		expect(keysForQuery("en", "simplified regime")).toContain("categoryBRegime");
		expect(keysForQuery("de", "Buchführung")).toContain("categoryBRegime");
		expect(keysForQuery("pt", "portagens")).toContain("tripCost");
		expect(keysForQuery("en", "split fuel cost")[0]).toBe("tripCost");
		expect(keysForQuery("de", "Maut")).toContain("tripCost");
		expect(keysForQuery("pt", "consumo de eletrodomésticos")[0]).toBe("applianceCost");
		expect(keysForQuery("pt", "etiqueta energética")).toContain("applianceCost");
		expect(keysForQuery("en", "appliance energy cost")[0]).toBe("applianceCost");
		expect(keysForQuery("en", "retirement age")).toContain("retirementDate");
		expect(keysForQuery("de", "Renteneintrittsalter")).toContain("retirementDate");
	});

	it("matches by task group name and comparator keyword", () => {
		expect(keysForQuery("pt", "Acompanhar o patrimonio")).toEqual(["netWorth", "goldPrice"]);
		expect(keysForQuery("en", "Track your wealth")).toEqual(["netWorth", "goldPrice"]);
		expect(keysForQuery("pt", "comparador")).toEqual(
			expect.arrayContaining([
				"electricityTariffComparison",
				"fuelPrices",
				"freeBankAccounts",
				"termDepositOffers",
				"remuneratedAccounts",
				"brokerFees",
				"pprComparison",
			]),
		);
	});

	it("avoids false-positive interior matches for short acronyms", () => {
		// "first" in English must not match "IRS"
		expect(keysForQuery("en", "IRS")).not.toContain("christmasAllowance");
		expect(keysForQuery("en", "IRS")).not.toContain("holidayAllowance");
		// "limites" in Portuguese must not match "IMI"
		expect(keysForQuery("pt", "IMI")).toEqual(["propertyTax"]);
		// "appraisal" in English must not match "PPR"
		expect(keysForQuery("en", "PPR")).not.toContain("purchaseTaxes");
		// "économie" in French must not match "OMIE"
		expect(keysForQuery("fr", "OMIE")).toEqual(["electricityTariffComparison"]);
	});

	it("preserves task-based browsing markup alongside ContentSearch in ToolsHubPage.astro", () => {
		const source = readFileSync(
			fileURLToPath(new URL("../components/pages/ToolsHubPage.astro", import.meta.url)),
			"utf8",
		);

		expect(source).toContain("<ContentSearch");
		expect(source).toContain('label={t("tools.hub.searchLabel")}');
		expect(source).toContain('placeholder={t("tools.hub.searchPlaceholder")}');
		expect(source).toContain('data-tools-hub-link="task"');
		expect(source).toContain("id={group.anchor}");
		expect(source).toContain("FigureCards");
	});
});
