import { describe, expect, it } from "vitest";
import {
	FAMILY_ALLOWANCE_EXAMPLE,
	FAMILY_ALLOWANCE_TABLES,
	PAYMENTS_PER_YEAR,
	bandLimitsCents,
	computeFamilyAllowance,
} from "@/lib/calculators/familyAllowance";
import { formatMoney } from "@/lib/numberFormat";
import { SUPPORTED_LANGS } from "@/lib/routes";
import { formulaHrefs } from "./guideBlocks";
import { expectFigures, expectFormulaLinks, expectStableIds, expectTerms } from "./guideTestUtils";
import { FAMILY_ALLOWANCE_GUIDE_IDS, buildFamilyAllowanceGuide } from "./familyAllowanceGuide";

const calculation = computeFamilyAllowance(FAMILY_ALLOWANCE_EXAMPLE);
if (!calculation.ok) throw new Error("invalid example");
const result = calculation.result;
const table = FAMILY_ALLOWANCE_TABLES[2027];
const MONTHLY_AMOUNTS_CENTS = table.amounts;
const SECOND_CHILD_INCREASE_CENTS = table.secondChildIncrease;

describe("family allowance guide content", () => {
	it.each(SUPPORTED_LANGS)("builds every term, figure and formula in %s", (lang) => {
		const guide = buildFamilyAllowanceGuide(lang);

		expectTerms([...guide.notes, ...guide.scope]);
		expectFigures(guide.flow);
		expectFigures(guide.breakdown);
		expectFormulaLinks(guide.formulas, [...guide.notes, ...guide.scope]);
		expect(formulaHrefs(guide.formulas)).toHaveLength(7);
		expect(guide.flowOperators).toHaveLength(guide.flow.length - 1);
	});

	it("keeps the same note ids in every locale", () => {
		expectStableIds((lang) => buildFamilyAllowanceGuide(lang).notes, "family-allowance");
		const guide = buildFamilyAllowanceGuide("en");
		expect(guide.notes.map((note) => note.id)).toEqual([
			FAMILY_ALLOWANCE_GUIDE_IDS.reference,
			FAMILY_ALLOWANCE_GUIDE_IDS.incomes,
			FAMILY_ALLOWANCE_GUIDE_IDS.bands,
			FAMILY_ALLOWANCE_GUIDE_IDS.amounts,
			FAMILY_ALLOWANCE_GUIDE_IDS.secondChild,
			FAMILY_ALLOWANCE_GUIDE_IDS.singleParent,
			FAMILY_ALLOWANCE_GUIDE_IDS.annual,
		]);
	});

	it.each(SUPPORTED_LANGS)("takes the example's figures from the calculator in %s", (lang) => {
		const guide = buildFamilyAllowanceGuide(lang);
		const money = (cents: number, decimals = 2) => formatMoney(lang, cents / 100, { decimals });

		expect(guide.flow.map((figure) => figure.value)).toEqual([
			money(result.incomeCents, 0),
			String(result.childrenCount + 1),
			money(result.referenceIncomeCents, 0),
		]);
		expect(guide.breakdown.map((figure) => figure.value)).toEqual([
			...result.children.map((child) => money(child.monthlyCents)),
			money(result.monthlyTotalCents),
			money(result.annualTotalCents),
		]);
	});

	it.each(SUPPORTED_LANGS)("prints the amount tables from the calculator's own data in %s", (lang) => {
		const guide = buildFamilyAllowanceGuide(lang);
		const money = (cents: number) => formatMoney(lang, cents / 100, { decimals: 2 });

		expect(guide.amountRows).toHaveLength(3);
		expect(guide.amountRows.map((row) => row.first)).toEqual([
			money(MONTHLY_AMOUNTS_CENTS[0].upTo36),
			money(MONTHLY_AMOUNTS_CENTS[0].from36To72),
			money(MONTHLY_AMOUNTS_CENTS[0].over72),
		]);
		expect(guide.amountRows.map((row) => row.second)).toEqual([
			money(MONTHLY_AMOUNTS_CENTS[1].upTo36),
			money(MONTHLY_AMOUNTS_CENTS[1].from36To72),
			money(MONTHLY_AMOUNTS_CENTS[1].over72),
		]);
		// The fourth band has no amount for a child over 72 months, and the guide says so in words.
		expect(MONTHLY_AMOUNTS_CENTS[3].over72).toBe(0);
		expect(guide.amountRows[2].fourth).toMatch(/\S/);
		expect(guide.amountRows[2].fourth).not.toBe(money(0));

		expect(guide.increaseRows).toHaveLength(4);
		expect(guide.increaseRows.map((row) => row.twoChildren)).toEqual(
			SECOND_CHILD_INCREASE_CENTS.twoChildren.map((cents) => money(cents)),
		);
		expect(guide.increaseRows.map((row) => row.moreThanTwo)).toEqual(
			SECOND_CHILD_INCREASE_CENTS.moreThanTwo.map((cents) => money(cents)),
		);
	});

	it("states the bands and the IAS the page models, from the data", () => {
		const limits = bandLimitsCents(table.iasCents);
		const guide = buildFamilyAllowanceGuide("en");

		expect(guide.values.firstLimit).toBe(formatMoney("en", limits[0] / 100, { decimals: 2 }));
		expect(guide.values.fourthLimit).toBe(formatMoney("en", limits[3] / 100, { decimals: 2 }));
		expect(guide.values.ias).toBe(formatMoney("en", table.iasCents / 100, { decimals: 2 }));
		// The review date the sources end with, and the income year in the bands' formula.
		expect(guide.values.date).toBe("January 1, 2027");
		expect(JSON.stringify(guide.formulas)).toContain("2026 IAS");
		expect(guide.values.receivingYear).toBe("2025");
		expect(guide.values.receivingIas).toBe("€522.50");
		expect([guide.values.receivingFirstLimit, guide.values.receivingFourthLimit]).toEqual(["€3,657.50", "€18,287.50"]);
		expect(guide.values.guarantee).toBe("€1,572.16");
		expect(guide.values.patrimony).toBe("€133,293.60");
		expect(guide.values.incomeYear).toBe("2026");
		expect(guide.values.year).toBe("2027");
	});

	it.each(SUPPORTED_LANGS)("says which incomes count in both cases, and from when, in %s", (lang) => {
		const guide = buildFamilyAllowanceGuide(lang);
		const body = (id: string) => guide.notes.find((note) => note.id === id)?.body;

		for (const text of ["2027", "2026", "2025", "176/2003"]) expect(body(FAMILY_ALLOWANCE_GUIDE_IDS.incomes)).toContain(text);
		for (const text of [guide.values.ias, guide.values.fourthLimit, guide.values.receivingIas, guide.values.receivingFourthLimit]) {
			expect(body(FAMILY_ALLOWANCE_GUIDE_IDS.bands)).toContain(text);
		}
	});

	it("works the example out the way the figures say", () => {
		expect(result.referenceIncomeCents).toBe(Math.round(result.incomeCents / (result.childrenCount + 1)));
		expect(result.children.reduce((total, child) => total + child.monthlyCents, 0)).toBe(result.monthlyTotalCents);
		expect(result.monthlyTotalCents * PAYMENTS_PER_YEAR).toBe(result.annualTotalCents);
	});
});
