import { describe, expect, it } from "vitest"

import type { Lang } from "./i18nLocale"
import { formatMoney, formatMonth, formatMonthYear, formatPercent, numberFormatter, toIntlLocale } from "./numberFormat"

// Intl separates with no-break spaces; compare on plain spaces.
const plain = (text: string) => text.replace(/[\u00a0\u202f]/g, " ")

describe("numberFormat", () => {
	it("formats euros the Portuguese way on the pt site, not the Brazilian one", () => {
		expect(plain(formatMoney("pt", 2450, { decimals: 2 }))).toBe("2450,00 €")
		expect(plain(formatMoney("pt", 10880, { decimals: 2 }))).toBe("10 880,00 €")
	})

	it("keeps the sign of a loss and can mark a gain", () => {
		expect(plain(formatMoney("pt", -320, { decimals: 2 }))).toBe("-320,00 €")
		expect(plain(formatMoney("en", 1840, { decimals: 2, sign: "always" }))).toBe("+€1,840.00")
	})

	it("reads evenly spaced compact figures as evenly spaced, with no needless decimals", () => {
		const labels = (lang: Lang) => [650_000, 1_300_000, 1_950_000, 2_600_000, 2_000_000].map((v) => plain(formatMoney(lang, v, { compact: true })))
		expect(labels("en")).toEqual(["€650K", "€1.3M", "€1.95M", "€2.6M", "€2M"])
		expect(labels("pt")).toEqual(["650 mil €", "1,3 M €", "1,95 M €", "2,6 M €", "2 M €"])
		expect(labels("es")).toEqual(["650 mil €", "1,3 M €", "1,95 M €", "2,6 M €", "2 M €"])
		expect(labels("fr")).toEqual(["650 k €", "1,3 M €", "1,95 M €", "2,6 M €", "2 M €"])
		expect(labels("de")).toEqual(["650.000 €", "1,3 Mio. €", "1,95 Mio. €", "2,6 Mio. €", "2 Mio. €"])
		expect(labels("it")).toEqual(["650K €", "1,3 Mln €", "1,95 Mln €", "2,6 Mln €", "2 Mln €"])
	})

	it("never rounds a chart's axis step", () => {
		// Recharts steps are a multiple of a twentieth of a power of ten, four of them above zero.
		const unit = { "": 1, K: 1e3, M: 1e6, B: 1e9 }
		for (let power = 1e3; power <= 1e9; power *= 10) {
			for (let twentieths = 2; twentieths <= 20; twentieths++) {
				for (let line = 1; line <= 4; line++) {
					const value = (power / 20) * twentieths * line
					const [, figure, suffix] = formatMoney("en", value, { compact: true }).match(/^€([\d.,]+)([KMB]?)$/)!
					expect(Number(figure.replace(",", "")) * unit[suffix as keyof typeof unit]).toBeCloseTo(value, 2)
				}
			}
		}
	})

	it("shows a third decimal of a price only where it has one", () => {
		const label = (value: number) => plain(formatMoney("pt", value, { decimals: 2, maxDecimals: 3 }))
		expect([0, 0.075, 0.15, 0.225, 0.3].map(label)).toEqual(["0,00 €", "0,075 €", "0,15 €", "0,225 €", "0,30 €"])
	})

	it("formats percentages in percent units with the locale's decimal mark", () => {
		expect(plain(formatPercent("pt", 12.4, { sign: "always" }))).toBe("+12,4%")
		expect(plain(formatPercent("de", 35, { decimals: 0 }))).toBe("35 %")
	})

	it("gives the calculators Portugal's currency format for a whole-euro figure", () => {
		const eur = new Intl.NumberFormat(toIntlLocale("pt"), { style: "currency", currency: "EUR", maximumFractionDigits: 0 })
		expect(plain(eur.format(250000))).toBe("250 000 €")
	})

	it("groups any number as in Portugal: four digits together, more by a space", () => {
		const count = numberFormatter("pt")
		expect(plain(count.format(1234.5))).toBe("1234,5")
		expect(plain(count.format(1_000_000_000))).toBe("1 000 000 000")
		expect(plain(numberFormatter("de").format(1234.5))).toBe("1.234,5")
		expect(plain(numberFormatter("en").format(1234.5))).toBe("1,234.5")
	})

	it("formats a month and year the same way on the server and in the browser", () => {
		const september = new Date(Date.UTC(2026, 8, 1))
		expect(formatMonthYear("pt", september)).toBe(`${formatMonth("pt", september)} 2026`)
		expect(formatMonthYear("pt", september)).not.toMatch(/ de |\//)
		expect(formatMonthYear("en", september)).toBe(`${formatMonth("en", september)} 2026`)
	})
})
