import { describe, expect, it } from "vitest"
import { formatAgeInText } from "@/lib/calculators/retirementDateFormat"
import { formatMoney } from "@/lib/numberFormat"
import { SUPPORTED_LANGS } from "@/lib/routes"
import { expectFormulaLinks, expectStableIds, expectTerms } from "./guideTestUtils"
import {
	STATE_PENSION_GUIDE_IDS,
	buildStatePensionGuide,
	statePensionExampleComparison,
	statePensionExampleResult,
} from "./statePensionGuide"

const result = statePensionExampleResult()

describe("state pension guide content", () => {
	it.each(SUPPORTED_LANGS)("builds every note, figure and formula in %s", (lang) => {
		const guide = buildStatePensionGuide(lang)

		expectTerms(guide.notes)
		expect(guide.notes).toHaveLength(9)
		expect(guide.formulas).toHaveLength(5)
		expect(guide.pensionOperators).toHaveLength(guide.pensionFlow.length - 1)
		expect(guide.gapOperators).toHaveLength(guide.gapFlow.length - 1)
	})

	it.each(SUPPORTED_LANGS)("links every formula variable to a note in %s", (lang) => {
		const guide = buildStatePensionGuide(lang)
		const hrefs = expectFormulaLinks(guide.formulas, guide.notes)

		expect(hrefs).toContain(`#${STATE_PENSION_GUIDE_IDS.rate}`)
		expect(hrefs).toContain(`#${STATE_PENSION_GUIDE_IDS.early}`)
		expect(hrefs).toContain(`#${STATE_PENSION_GUIDE_IDS.gap}`)
	})

	it("keeps the same note ids in every locale", () => {
		expectStableIds((lang) => buildStatePensionGuide(lang).notes, "state-pension")
	})

	it.each(SUPPORTED_LANGS)("takes the example's figures from the calculator in %s", (lang) => {
		const guide = buildStatePensionGuide(lang)
		const money = (cents: number) => formatMoney(lang, cents / 100, { decimals: 2 })

		expect(guide.pensionFlow.map((figure) => figure.value)).toEqual([
			money(result.statutoryCents),
			money(result.monthlyCents),
			money(result.netPensionCents),
		])
		expect(guide.gapFlow.map((figure) => figure.value)).toEqual([
			money(result.netPayCents),
			money(result.netPensionCents),
			money(result.gapCents),
		])
		expect(result.netPayCents - result.netPensionCents).toBe(result.gapCents)
	})

	it.each(SUPPORTED_LANGS)("puts the age without penalty beside the example's own date in %s", (lang) => {
		const guide = buildStatePensionGuide(lang)
		const comparison = statePensionExampleComparison()
		const money = (cents: number) => formatMoney(lang, cents / 100, { decimals: 2 })

		expect(guide.values.otherMonthly).toBe(money(comparison.alternative.result.monthlyCents))
		expect(guide.values.enteredTotal).toBe(money(comparison.entered.cumulativeCents))
		expect(guide.values.horizon).toBe("85")
		expect(comparison.breakEvenAgeMonths).not.toBeNull()
		expect(guide.values.breakEvenAge).toBe(formatAgeInText(lang, comparison.breakEvenAgeMonths))
		expect(guide.notes.some((note) => note.id === STATE_PENSION_GUIDE_IDS.compare)).toBe(true)
	})

	it("retires the example early, so the early formula applies to it", () => {
		expect(result.adjustment).toBe("early")
		expect(result.earlyRoute).toBe("current")
		const expected = Math.round((result.statutoryCents * (10_000 - result.penaltyBp)) / 10_000)
		expect(result.monthlyCents).toBe(expected)
	})

	it("quotes both years' ages, factors and minimum pensions", () => {
		const text = JSON.stringify(buildStatePensionGuide("en").notes)
		for (const value of ["66 years and 11 months", "66 years and 9 months", "0.8196", "18.04%", "0.8237", "17.63%", "€369.97", "€408.24", "€510.30", "€357.80", "€394.82", "€493.52", "€555.39", "€537.13"]) {
			expect(text).toContain(value)
		}
	})
})
