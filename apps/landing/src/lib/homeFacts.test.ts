import { describe, expect, it } from "vitest"
import { ELECTRICITY_OFFERS_SOURCE } from "./calculators/data/electricityOffers"
import { PPR_FUNDS, PPR_FUNDS_SOURCE } from "./calculators/data/pprFunds"
import { SUPPORTED_LANGS } from "./i18nLocale"
import { formatNumber } from "./numberFormat"
import { toLocalizedPath, toToolsHubPath } from "./routes"
import { buildHomeFacts, HOME_FACT_KEYS, loadHomeFactCounts, SOURCE_LINK_PLACEHOLDER } from "./homeFacts"
import { TOOLS_CATALOG } from "./toolsCatalog"
import { getTranslations } from "./translations"

describe("home page facts", () => {
	it("counts every figure from the data the site ships", async () => {
		const counts = await loadHomeFactCounts()

		expect(counts.tools).toBe(TOOLS_CATALOG.length)
		expect(counts.electricityOffers).toBe(ELECTRICITY_OFFERS_SOURCE.offerCount)
		expect(counts.electricitySuppliers).toBe(ELECTRICITY_OFFERS_SOURCE.supplierCount)
		expect(counts.electricityExportedOn).toBe(ELECTRICITY_OFFERS_SOURCE.exportedOn)
		expect(counts.pprFunds).toBe(PPR_FUNDS.length)
		expect(counts.pprReadOn).toBe(PPR_FUNDS_SOURCE.fetchedOn)
	})

	it.each(SUPPORTED_LANGS)("gives %s one quotable line and a linked, named source per fact", async (locale) => {
		const counts = await loadHomeFactCounts()
		const facts = buildHomeFacts(locale, getTranslations(locale), counts)

		expect(facts.map((fact) => fact.key)).toEqual([...HOME_FACT_KEYS])
		for (const fact of facts) {
			expect(fact.figure).toMatch(/\d/)
			expect(fact.text.length).toBeGreaterThan(20)
			expect(fact.text).not.toMatch(/\{\{|\}\}/)
			expect(fact.source.link.label.trim()).not.toBe("")
			const line = `${fact.source.before}${fact.source.link.label}${fact.source.after}`
			expect(line).not.toContain(SOURCE_LINK_PLACEHOLDER)
			expect(line).not.toMatch(/\{\{|\}\}/)
		}

		const byKey = Object.fromEntries(facts.map((fact) => [fact.key, fact]))
		// Every fact links to a page of this site; the external sources sit on those pages.
		for (const fact of facts) {
			expect(fact.source.link.href.startsWith("/")).toBe(true)
		}
		expect(byKey.price.source.link.href).toBe(toLocalizedPath("featureSelfHosting", locale))
		expect(byKey.tools.source.link.href).toBe(toToolsHubPath(locale))
		expect(byKey.tools.figure).toBe(formatNumber(locale, TOOLS_CATALOG.length))
		expect(byKey.electricity.source.link.href).toBe(toLocalizedPath("toolElectricityTariffComparison", locale))
		expect(byKey.electricity.text).toContain(formatNumber(locale, ELECTRICITY_OFFERS_SOURCE.supplierCount))
		expect(byKey.electricity.source.after).toContain(ELECTRICITY_OFFERS_SOURCE.exportedOn.slice(0, 4))
		expect(byKey.ppr.source.link.href).toBe(toLocalizedPath("toolPprComparison", locale))
		expect(byKey.ppr.source.after).toContain(PPR_FUNDS_SOURCE.fetchedOn.slice(0, 4))
	})
})
