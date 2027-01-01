import { describe, expect, it } from "vitest"
import { formatMoney } from "@/lib/numberFormat"
import { SUPPORTED_LANGS } from "@/lib/routes"
import { getTranslations } from "@/lib/translations"
import { expectFigures, expectFormulaLinks, expectStableIds, expectTerms } from "./guideTestUtils"
import { CATEGORY_B_GUIDE_IDS, buildCategoryBGuide, categoryBGuideResult } from "./categoryBRegimeGuide"

describe("simplified regime against organised accounting guide content", () => {
	it.each(SUPPORTED_LANGS)("builds every note, figure and formula in %s", (lang) => {
		const guide = buildCategoryBGuide(lang)
		expectTerms(guide.notes)
		expectFigures(guide.flow)
		expect(guide.notes).toHaveLength(10)
		expect(guide.formulas).toHaveLength(6)
		expect(guide.operators).toHaveLength(guide.flow.length - 1)
		const t = getTranslations(lang)
		for (const key of ["example", "exampleBreakEven", "reviewed"]) {
			expect(t(`tools.categoryBRegime.guide.${key}`, guide.values)).not.toMatch(/\{\{/)
		}
	})

	it.each(SUPPORTED_LANGS)("links every formula variable to a note in %s", (lang) => {
		const guide = buildCategoryBGuide(lang)
		const hrefs = expectFormulaLinks(guide.formulas, guide.notes)
		expect(hrefs).toContain(`#${CATEGORY_B_GUIDE_IDS.fifteen}`)
		expect(hrefs).toContain(`#${CATEGORY_B_GUIDE_IDS.contributions}`)
		expect(hrefs).toContain(`#${CATEGORY_B_GUIDE_IDS.socialSecurity}`)
	})

	it("keeps the same note ids in every locale", () => {
		expectStableIds((lang) => buildCategoryBGuide(lang).notes, "category-b")
	})

	it.each(SUPPORTED_LANGS)("takes the worked example from the calculator in %s", (lang) => {
		const guide = buildCategoryBGuide(lang)
		const result = categoryBGuideResult()
		const euro = (cents: number) => formatMoney(lang, cents / 100, { decimals: 2 })
		expect(guide.flow.map((figure) => figure.value)).toEqual([
			euro(result.organised.totalCents),
			euro(result.simplified.totalCents),
			euro(result.differenceCents),
		])
		// The flow reads organised − simplified = difference, so the example must keep organised dearer.
		expect(result.verdict).toBe("simplified")
		expect(result.breakEvenExpensesCents).toBe(1_021_911)
		expect(guide.values.threshold).toBe(euro(3_162_020))
		expect(guide.values.specific).toBe(euro(474_303))
		expect(guide.values.year).toBe("2027")
		// The note on the income year gives the 2026 figures.
		const yearNote = guide.notes.find((note) => note.id === CATEGORY_B_GUIDE_IDS.incomeYear)
		for (const figure of [euro(53_713), formatMoney(lang, 80_000, { decimals: 0 }), euro(644_556)]) {
			expect(yearNote?.body).toContain(figure)
		}
	})
})
