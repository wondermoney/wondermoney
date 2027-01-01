import { describe, expect, it } from "vitest"
import { CAPITAL_GAINS_EXAMPLE, LETTING_RENT_LIMIT, computeCapitalGains } from "@/lib/calculators/propertyCapitalGains"
import { formatMoney } from "@/lib/numberFormat"
import { SUPPORTED_LANGS } from "@/lib/routes"
import { formulaHrefs } from "./guideBlocks"
import { expectFigures, expectFormulaLinks, expectStableIds, expectTerms } from "./guideTestUtils"
import { PROPERTY_CAPITAL_GAINS_GUIDE_IDS, buildPropertyCapitalGainsGuide } from "./propertyCapitalGainsGuide"

const calculation = computeCapitalGains(CAPITAL_GAINS_EXAMPLE)
if (!calculation.ok) throw new Error("invalid example")
const result = calculation.result

describe("property capital gains guide content", () => {
	it.each(SUPPORTED_LANGS)("builds every term, figure and formula in %s", (lang) => {
		const guide = buildPropertyCapitalGainsGuide(lang)
		expectTerms([...guide.notes, ...guide.scope, ...guide.assumptions])
		expectFigures([...guide.update, ...guide.gain, ...guide.tax])
		expectFormulaLinks(guide.formulas, [...guide.notes, ...guide.scope, ...guide.assumptions])
		expect(formulaHrefs(guide.formulas).length).toBeGreaterThanOrEqual(15)
	})

	it("keeps the same note ids in every locale", () => {
		expectStableIds((lang) => {
			const guide = buildPropertyCapitalGainsGuide(lang)
			return [...guide.notes, ...guide.assumptions]
		}, "capital-gains")
		const guide = buildPropertyCapitalGainsGuide("en")
		expect([...guide.notes, ...guide.assumptions].map((note) => note.id)).toEqual(
			Object.values(PROPERTY_CAPITAL_GAINS_GUIDE_IDS),
		)
	})

	it.each(SUPPORTED_LANGS)("takes the example's figures from the calculator in %s", (lang) => {
		const guide = buildPropertyCapitalGainsGuide(lang)
		const money = (value: number) => formatMoney(lang, value, { decimals: 0 })

		expect(guide.gain.map((figure) => figure.value)).toEqual(
			[CAPITAL_GAINS_EXAMPLE.saleValue, result.adjustedPurchase, result.expenses, result.gain].map(money),
		)
		expect(guide.tax.map((figure) => figure.value)).toEqual([result.includedIncome, result.extraTax].map(money))
	})

	it("works out the gain the way the figures say", () => {
		const cents = (value: number) => Math.round(value * 100)
		expect(cents(CAPITAL_GAINS_EXAMPLE.saleValue - result.adjustedPurchase - result.expenses)).toBe(cents(result.gain))
		expect(cents(CAPITAL_GAINS_EXAMPLE.purchaseValue * result.coefficient)).toBe(cents(result.adjustedPurchase))
	})

	it.each(SUPPORTED_LANGS)("names the limits of the 2027 rules and the year of the coefficients in %s", (lang) => {
		const guide = buildPropertyCapitalGainsGuide(lang)
		const body = (id: string) => guide.notes.find((note) => note.id === id)?.body ?? ""
		const money = (value: number) => formatMoney(lang, value, { decimals: 0 })
		for (const value of [300_000, 500_000, 50_000]) {
			expect(body(PROPERTY_CAPITAL_GAINS_GUIDE_IDS.relief)).toContain(money(value))
		}
		expect(body(PROPERTY_CAPITAL_GAINS_GUIDE_IDS.letting)).toContain(money(LETTING_RENT_LIMIT))
		for (const text of ["2026", "2027", "457/2026/1"]) {
			expect(body(PROPERTY_CAPITAL_GAINS_GUIDE_IDS.coefficient)).toContain(text)
		}
	})
})
