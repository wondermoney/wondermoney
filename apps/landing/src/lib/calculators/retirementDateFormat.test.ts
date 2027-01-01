import { describe, expect, it } from "vitest"
import { formatAgeInText } from "./retirementDateFormat"

describe("formatAgeInText", () => {
	it.each([
		["pt", "66 anos e 1 mês", "64 anos"],
		["en", "66 years and 1 month", "64 years"],
		["es", "66 años y 1 mes", "64 años"],
		["fr", "66 ans et 1 mois", "64 ans"],
		["de", "66 Jahre und 1 Monat", "64 Jahre"],
		["it", "66 anni e 1 mese", "64 anni"],
	] as const)("writes one month in the singular and leaves out no months in %s", (lang, oneMonth, noMonths) => {
		const plain = (months: number) => formatAgeInText(lang, months).replace(/[\u00a0\u202f]/g, " ")

		expect(plain(66 * 12 + 1)).toBe(oneMonth)
		expect(plain(64 * 12)).toBe(noMonths)
	})
})
