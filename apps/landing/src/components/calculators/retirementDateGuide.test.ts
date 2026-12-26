import { describe, expect, it } from "vitest"
import { PUBLISHED_RETIREMENT_AGES } from "@/lib/calculators/data/retirementAges"
import { RETIREMENT_DATE_EXAMPLE } from "@/lib/calculators/retirementDate"
import { formatAgeMonths, formatLongDate } from "@/lib/calculators/retirementDateFormat"
import { SUPPORTED_LANGS } from "@/lib/routes"
import { getTranslations } from "@/lib/translations"
import { expectFigures, expectFormulaLinks, expectStableIds, expectTerms } from "./guideTestUtils"
import { RETIREMENT_DATE_GUIDE_IDS, buildRetirementDateGuide, retirementDateExample } from "./retirementDateGuide"

describe("retirement date guide content", () => {
	it.each(SUPPORTED_LANGS)("builds every note, figure, formula and table row in %s", (lang) => {
		const guide = buildRetirementDateGuide(lang)
		expectTerms(guide.notes)
		expectFigures(guide.flow)
		expect(guide.notes).toHaveLength(6)
		expect(guide.formulas).toHaveLength(2)
		expect(guide.operators).toHaveLength(guide.flow.length - 1)
		const t = getTranslations(lang)
		for (const key of ["example", "exampleEstimate", "reviewed", "tableEstimate", "sourceIne"]) {
			expect(t(`tools.retirementDate.guide.${key}`, guide.values)).not.toMatch(/\{\{/)
		}
	})

	it.each(SUPPORTED_LANGS)("links every formula variable to a note in %s", (lang) => {
		const guide = buildRetirementDateGuide(lang)
		const hrefs = expectFormulaLinks(guide.formulas, guide.notes)
		expect(hrefs).toContain(`#${RETIREMENT_DATE_GUIDE_IDS.age}`)
		expect(hrefs).toContain(`#${RETIREMENT_DATE_GUIDE_IDS.estimate}`)
	})

	it("keeps the same note ids in every locale", () => {
		expectStableIds((lang) => buildRetirementDateGuide(lang).notes, "retirement-date")
	})

	it.each(SUPPORTED_LANGS)("takes the worked example from the calculator in %s", (lang) => {
		const guide = buildRetirementDateGuide(lang)
		const example = retirementDateExample(RETIREMENT_DATE_EXAMPLE)
		expect(example).toEqual(expect.objectContaining({ date: "2027-03-15", act: "Portaria n.º 476/2025/1" }))
		expect(guide.flow.map((figure) => figure.value)).toEqual([
			formatLongDate(lang, RETIREMENT_DATE_EXAMPLE),
			formatAgeMonths(lang, example.ageMonths),
			formatLongDate(lang, example.date),
		])
		expect(guide.values.previousDate).toBe(formatLongDate(lang, "2027-01-15"))
		expect(guide.values.januaryDate).toBe(formatLongDate(lang, "2023-01-01"))
		expect(guide.values.estimateDate).toBe(formatLongDate(lang, "2037-06-15"))
	})

	it("lists every published age with its portaria, without repeating a confirmed projection", () => {
		const { table } = buildRetirementDateGuide("pt")
		expect(table.map((row) => [row.year, row.act, row.url])).toEqual(
			PUBLISHED_RETIREMENT_AGES.map((row) => [row.year, row.act, row.url]),
		)
		expect(table.at(-1)).toEqual({ year: 2028, age: "67 anos", act: "Portaria n.º 583/2026/1", url: "https://data.dre.pt/eli/port/583/2026/12/23/p/dre/pt/html" })
	})
})
