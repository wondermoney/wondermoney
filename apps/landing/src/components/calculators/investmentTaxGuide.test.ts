import { describe, expect, it } from "vitest"
import { INVESTMENT_TAX_EXAMPLE, computeInvestmentTax } from "@/lib/calculators/investmentTax"
import { formatMoney } from "@/lib/numberFormat"
import { SUPPORTED_LANGS } from "@/lib/routes"
import { formulaHrefs } from "./guideBlocks"
import { expectFigures, expectFormulaLinks, expectStableIds, expectTerms } from "./guideTestUtils"
import { INVESTMENT_TAX_GUIDE_IDS, buildInvestmentTaxGuide } from "./investmentTaxGuide"

const calculation = computeInvestmentTax(INVESTMENT_TAX_EXAMPLE)
if (!calculation.ok) throw new Error("invalid example")
const result = calculation.result
const oneOperation = (operation: { days: number; acquisition: number; realisation: number }) =>
	computeInvestmentTax({
		year: 2027,
		operations: [{ asset: "shares", expenses: 0, ...operation }],
		priorLosses: 0,
		otherIncome: 0,
		joint: false,
		broker: "portugal",
	})

describe("shares and ETF tax guide content", () => {
	it.each(SUPPORTED_LANGS)("builds every term, figure and formula in %s", (lang) => {
		const guide = buildInvestmentTaxGuide(lang)
		expectTerms([...guide.notes, ...guide.scope, ...guide.assumptions])
		expectFigures([...guide.balance, ...guide.build, ...guide.compare])
		expectFormulaLinks(guide.formulas, [...guide.notes, ...guide.scope, ...guide.assumptions])
		expect(formulaHrefs(guide.formulas).length).toBeGreaterThanOrEqual(10)
	})

	it("keeps the same note ids in every locale", () => {
		expectStableIds((lang) => buildInvestmentTaxGuide(lang).notes, "shares-tax")
		const guide = buildInvestmentTaxGuide("en")
		expect(guide.notes.map((note) => note.id)).toEqual([
			INVESTMENT_TAX_GUIDE_IDS.balance,
			INVESTMENT_TAX_GUIDE_IDS.exclusion,
			INVESTMENT_TAX_GUIDE_IDS.fees,
			INVESTMENT_TAX_GUIDE_IDS.rate,
			INVESTMENT_TAX_GUIDE_IDS.aggregation,
			INVESTMENT_TAX_GUIDE_IDS.compulsory,
			INVESTMENT_TAX_GUIDE_IDS.losses,
			INVESTMENT_TAX_GUIDE_IDS.surcharge,
			INVESTMENT_TAX_GUIDE_IDS.minimum,
		])
	})

	it.each(SUPPORTED_LANGS)("takes the example's figures from the calculator in %s", (lang) => {
		const guide = buildInvestmentTaxGuide(lang)
		const money = (value: number) => formatMoney(lang, value, { decimals: 0 })

		expect(guide.balance.map((figure) => figure.value)).toEqual(
			[result.gains, result.losses, result.net].map(money),
		)
		expect(guide.build.map((figure) => figure.value)).toEqual(
			[result.net, result.excluded, result.taxableBalance].map(money),
		)
		expect(guide.compare.slice(0, 2).map((figure) => figure.value)).toEqual(
			[result.standaloneTax, result.aggregatedTax].map(money),
		)
	})

	it("works the balance and the exclusion out the way the figures say", () => {
		const cents = (value: number) => Math.round(value * 100)
		expect(cents(result.gains - result.losses)).toBe(cents(result.net))
		expect(cents(result.net - result.excluded)).toBe(cents(result.taxableBalance))
		expect(cents(result.taxableBalance * 0.28)).toBe(cents(result.standaloneTax))

		// One sale held two years and a month: 10% of its 1 000 gain is left out.
		const sale = oneOperation({ days: 800, acquisition: 1_000, realisation: 2_000 })
		if (!sale.ok) throw new Error("sale")
		expect(cents(sale.result.excluded)).toBe(10_000)
	})

	it("names the limits of both years", () => {
		const text = JSON.stringify(buildInvestmentTaxGuide("en").notes)
		for (const figure of ["€89,995 for 2027 and €86,634 for 2026", "between €89,995 (€80,000 for 2026 income) and €250,000"]) {
			expect(text).toContain(figure)
		}
	})

	it("names the route the example takes", () => {
		const guide = buildInvestmentTaxGuide("en")
		expect(result.chosen?.kind).toBe("aggregated")
		expect(guide.compare.at(-1)?.value).toBe(guide.values.chosen)
	})
})
