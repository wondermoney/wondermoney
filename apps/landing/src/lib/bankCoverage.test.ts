import { existsSync } from "node:fs"
import { describe, expect, it } from "vitest"
import { countryBanks, directoryUrl, type DirectoryEntry } from "../../scripts/bank-coverage"
import coverage from "../content/bank-coverage.json"
import { getBankDirectoryStaticPaths } from "./pageStaticPaths"
import { BANK_COUNTRIES, SUPPORTED_LANGS, bankDirectoryPath, buildAlternateLinksForPath, toLocalizedPathname } from "./routes"

const personal = { environments: ["production"], psuTypes: ["personal"], scopes: ["aisp"] }
const bank: DirectoryEntry = {
	objectID: "1", name: "Bank", countries: ["ES", "PT"], connectors: { primary: personal },
}

describe("personal bank directory", () => {
	it("requires the same connection to offer production, personal accounts and account information", () => {
		const other = { ...bank, name: "Other", objectID: "2", connectors: {
			test: { ...personal, environments: ["sandbox"] },
			business: { ...personal, psuTypes: ["business"] },
			payments: { ...personal, scopes: ["pisp"] },
		} }
		expect(countryBanks("PT", [bank, other, { ...bank, objectID: "3", name: " Bank " }, bank], 3)).toEqual(["Bank"])
		expect(countryBanks("ES", [bank], 1)).toEqual(["Bank"])
		expect(() => countryBanks("PT", [{ ...bank, name: "</script>" }], 1)).toThrow("Invalid directory name")
		expect(() => countryBanks("FR", [bank], 1)).toThrow("Unexpected market")
		expect(() => countryBanks("ES", [bank, bank], 2)).toThrow("received 1 of 2")
	})

	it("publishes the dated directory with distinct names in each country", () => {
		expect(new Date(coverage.checked).toISOString().slice(0, 10)).toBe(coverage.checked)
		expect(coverage.source).toBe(directoryUrl)
		expect(Object.keys(coverage.banks).sort()).toEqual([...BANK_COUNTRIES].sort())
		for (const code of BANK_COUNTRIES) {
			const banks = coverage.banks[code]
			expect(banks.length).toBeGreaterThan(0)
			expect(banks.some(name => name.includes("<"))).toBe(false)
			expect(new Set(banks).size).toBe(banks.length)
		}
		expect(coverage.banks.PT).toContain("Activo Bank")
		expect(coverage.banks.DE).not.toContain("Activo Bank")
	})

	it.each(SUPPORTED_LANGS)("builds every country in %s with working language switches", locale => {
		expect(existsSync(new URL(`../pages/${locale}/learn/banks/[country].astro`, import.meta.url))).toBe(true)
		const paths = getBankDirectoryStaticPaths(locale)
		expect(new Set(paths.map(path => path.params.country)).size).toBe(5)
		for (const { params, props: { country } } of paths) {
			const path = `/${locale}/learn/banks/${params.country}`
			expect(path).toBe(bankDirectoryPath(country, locale))
			const links = buildAlternateLinksForPath(lang => bankDirectoryPath(country, lang))
			expect(links).toHaveLength(7)
			expect(links.at(-1)?.href).toBe("https://wonder.money" + bankDirectoryPath(country, "en"))
			for (const lang of SUPPORTED_LANGS) expect(toLocalizedPathname(path, lang)).toBe(bankDirectoryPath(country, lang))
		}
	})
})
