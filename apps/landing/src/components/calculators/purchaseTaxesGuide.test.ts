import { describe, expect, it } from "vitest"
import { HOME_PURCHASE_COSTS, HOME_PURCHASE_EXAMPLE, computeHomePurchaseCash, imtBands } from "@/lib/calculators/purchaseTaxes"
import { formatMoney } from "@/lib/numberFormat"
import { SUPPORTED_LANGS } from "@/lib/routes"
import { formulaHrefs } from "./guideBlocks"
import { expectFigures, expectFormulaLinks, expectTerms } from "./guideTestUtils"
import { PURCHASE_TAXES_GUIDE_IDS, buildPurchaseTaxesGuide } from "./purchaseTaxesGuide"

const calculation = computeHomePurchaseCash(HOME_PURCHASE_EXAMPLE)
if (!calculation.ok) throw new Error("invalid example")
const result = calculation.result

describe("IMT, stamp duty and cash-at-closing guide content", () => {
	it.each(SUPPORTED_LANGS)("builds every term, figure and formula in %s", (lang) => {
		const guide = buildPurchaseTaxesGuide(lang)
		// The formulas link to the notes and to the IMT table, which carries its own id.
		const table = { term: "table", body: "table", id: PURCHASE_TAXES_GUIDE_IDS.table }
		expectTerms([...guide.notes, ...guide.assumptions, table])
		expectFigures(guide.expenses)
		expectFormulaLinks(guide.formulas, [...guide.notes, ...guide.assumptions, table])
		expect(formulaHrefs(guide.formulas)).toContain(`#${PURCHASE_TAXES_GUIDE_IDS.table}`)
	})

	it("keeps the same note ids in every locale", () => {
		const idsOf = (lang: (typeof SUPPORTED_LANGS)[number]) => {
			const guide = buildPurchaseTaxesGuide(lang)
			return [...guide.notes, ...guide.assumptions].map((note) => note.id)
		}
		const reference = idsOf("en")
		expect(new Set(reference).size).toBe(reference.length)
		for (const lang of SUPPORTED_LANGS) expect(idsOf(lang)).toEqual(reference)
	})

	it.each(SUPPORTED_LANGS)("takes the example's figures and the table from the calculator in %s", (lang) => {
		const guide = buildPurchaseTaxesGuide(lang)
		const money = (value: number) => formatMoney(lang, value, { decimals: 2 })

		expect(guide.expenses.map((figure) => figure.value)).toEqual(
			[
				result.downPayment,
				result.imt,
				result.stampPurchase,
				result.stampLoan,
				result.registration,
				result.mortgageRegistration,
				result.dossier + result.appraisalFee + result.otherCharges,
				result.stampOnCommissions,
				result.totalFinanced,
			].map(money),
		)
		expect(guide.rows).toHaveLength(imtBands("ownPermanent", "mainland", HOME_PURCHASE_EXAMPLE.year).length)
	})

		it.each(SUPPORTED_LANGS)("quotes the published emoluments and charge defaults in %s", (lang) => {
		const guide = buildPurchaseTaxesGuide(lang)
		const euros = (value: number) => formatMoney(lang, value, { decimals: 0 })
		const body = (id: string) => [...guide.notes, ...guide.assumptions].find((entry) => entry.id === id)?.body ?? ""
		const charges = body(PURCHASE_TAXES_GUIDE_IDS.charges)
		// The prose names the defaults, so a new price list cannot leave the copy behind.
		expect(charges).toContain(euros(HOME_PURCHASE_COSTS.bankCharges.dossier))
		expect(charges).toContain(euros(HOME_PURCHASE_COSTS.bankCharges.appraisal))
		expect(charges).toContain(euros(HOME_PURCHASE_COSTS.bankCharges.other))
		expect(charges).toContain(euros(HOME_PURCHASE_COSTS.millenniumAppraisal))
		const registration = body(PURCHASE_TAXES_GUIDE_IDS.registration)
		expect(registration).toContain(euros(HOME_PURCHASE_COSTS.registration.purchase))
		expect(registration).toContain(
			euros(HOME_PURCHASE_COSTS.registration.purchase + HOME_PURCHASE_COSTS.registration.mortgage),
		)
	})

	it("adds the down payment and every cost up to the deed-day total", () => {
		const cents = (value: number) => Math.round(value * 100)
		expect(
			cents(result.downPayment) + cents(result.imt) + cents(result.stampPurchase) +
				cents(result.stampLoan) + cents(result.registration) + cents(result.mortgageRegistration) +
				cents(result.dossier) + cents(result.appraisalFee) + cents(result.otherCharges) +
				cents(result.stampOnCommissions),
		).toBe(cents(result.totalFinanced))
	})
})
