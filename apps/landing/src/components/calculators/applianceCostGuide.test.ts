import { describe, expect, it } from "vitest"
import { formatEnergyCost, formatKwh } from "@/lib/calculators/applianceCostFormat"
import { LABEL_CATEGORIES, LABEL_CATEGORY_DATA } from "@/lib/calculators/data/applianceLabels"
import { SUPPORTED_LANGS } from "@/lib/routes"
import { getTranslations } from "@/lib/translations"
import { expectFigures, expectFormulaLinks, expectStableIds, expectTerms } from "./guideTestUtils"
import {
	APPLIANCE_COST_GUIDE_IDS,
	APPLIANCE_GUIDE_OPERATORS,
	APPLIANCE_GUIDE_EXAMPLES,
	applianceGuideResult,
	buildApplianceCostGuide,
	tvScreenAreaDm2,
} from "./applianceCostGuide"

describe("appliance cost guide content", () => {
	it.each(SUPPORTED_LANGS)("builds every note, figure, formula and label row in %s", (lang) => {
		const guide = buildApplianceCostGuide(lang)
		expectTerms(guide.notes)
		expectTerms(guide.scope)
		expectFigures(guide.powerFlow)
		expectFigures(guide.labelFlow)
		expect(guide.notes).toHaveLength(5)
		expect(guide.scope).toHaveLength(4)
		expect(guide.formulas).toHaveLength(4)
		expect(guide.labels.map((row) => row.category)).toEqual([...LABEL_CATEGORIES])
		const t = getTranslations(lang)
		for (const key of ["examplePower", "exampleLabel", "labelsIntro", "labelsDerived", "tableTypical", "reviewed", "sourceErse"]) {
			expect(t(`tools.applianceCost.guide.${key}`, guide.values)).not.toMatch(/\{\{/)
		}
	})

	it.each(SUPPORTED_LANGS)("links every formula variable to a note in %s", (lang) => {
		const guide = buildApplianceCostGuide(lang)
		const hrefs = expectFormulaLinks(guide.formulas, guide.notes)
		for (const id of [APPLIANCE_COST_GUIDE_IDS.power, APPLIANCE_COST_GUIDE_IDS.label, APPLIANCE_COST_GUIDE_IDS.price, APPLIANCE_COST_GUIDE_IDS.period]) {
			expect(hrefs).toContain(`#${id}`)
		}
	})

	it("keeps the same note ids in every locale", () => {
		expectStableIds((lang) => buildApplianceCostGuide(lang).notes, "appliance-cost-note")
	})

	it.each(SUPPORTED_LANGS)("takes both worked examples from the calculator in %s", (lang) => {
		const guide = buildApplianceCostGuide(lang)
		const power = applianceGuideResult(APPLIANCE_GUIDE_EXAMPLES.power())
		const label = applianceGuideResult(APPLIANCE_GUIDE_EXAMPLES.label())
		const price = guide.values.price
		expect(guide.powerFlow.map((figure) => figure.value)).toEqual([formatKwh(lang, 6), formatKwh(lang, 182.5), price, formatEnergyCost(lang, power.month.cost)])
		expect(guide.labelFlow.map((figure) => figure.value)).toEqual([formatKwh(lang, 0.57), formatKwh(lang, label.month.kwh), price, formatEnergyCost(lang, label.month.cost)])
		expect(APPLIANCE_GUIDE_OPERATORS).toHaveLength(guide.powerFlow.length - 1)
		expect(guide.values.month).toBe(formatEnergyCost(lang, 39.29))
	})

	it("prints each label's unit, regulation and typical figure", () => {
		const { labels } = buildApplianceCostGuide("en")
		expect(labels.map((row) => [row.name, row.unit, row.regulation, row.typical, row.derived, row.use])).toEqual([
			["Fridge", "kWh/year", "Regulation (EU) 2019/2016", "181 kWh/year", false, "All year"],
			["Washing machine", "kWh/100 cycles", "Regulation (EU) 2019/2014", "57 kWh/100 cycles", true, "3 cycles a week"],
			["Dishwasher", "kWh/100 cycles", "Regulation (EU) 2019/2017", "80 kWh/100 cycles", false, "4 cycles a week"],
			["Tumble dryer", "kWh/100 cycles", "Regulation (EU) 2023/2534", "100 kWh/100 cycles", false, "2 cycles a week"],
			["TV", "kWh/1000 h", "Regulation (EU) 2019/2013", "83 kWh/1000 h", true, "4 h a day"],
		])
		for (const row of labels) {
			expect(row.regulationUrl).toMatch(/^https:\/\/eur-lex\.europa\.eu\/eli\/reg_del\//)
			expect(row.sourceUrl).toMatch(/^https:\/\/energy-efficient-products\.ec\.europa\.eu\//)
			expect(row.sourceUrl).toBe(LABEL_CATEGORY_DATA[row.category].sourceUrl)
		}
		expect(Math.round(tvScreenAreaDm2())).toBe(83)
	})
})
