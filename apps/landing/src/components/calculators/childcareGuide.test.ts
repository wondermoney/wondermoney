import { describe, expect, it } from "vitest";
import { CHILDCARE_2026, CHILDCARE_EXAMPLE, computeChildcare } from "@/lib/calculators/childcare";
import { formatMoney, formatNumber } from "@/lib/numberFormat";
import { SUPPORTED_LANGS } from "@/lib/routes";
import { getTranslations } from "@/lib/translations";
import { formulaHrefs } from "./guideBlocks";
import { expectFigures, expectFormulaLinks, expectStableIds, expectTerms } from "./guideTestUtils";
import { CHILDCARE_GUIDE_IDS, buildChildcareGuide } from "./childcareGuide";

const calculation = computeChildcare(CHILDCARE_EXAMPLE);
if (!calculation.ok) throw new Error("invalid example");
const result = calculation.result;

describe("childcare guide content", () => {
	it.each(SUPPORTED_LANGS)("builds every term, figure and formula in %s", (lang) => {
		const guide = buildChildcareGuide(lang);

		expectTerms([...guide.notes, ...guide.scope, ...guide.incomeTest]);
		expectFigures(guide.flow);
		expectFigures(guide.breakdown);
		expectFormulaLinks(guide.formulas, guide.notes);
		expect(guide.flowOperators).toHaveLength(guide.flow.length - 1);
		// The four formula lines link the notes they use: the age limit's stands on its own.
		expect(formulaHrefs(guide.formulas)).toHaveLength(7);
	});

	it("keeps the same note ids in every locale", () => {
		expectStableIds((lang) => buildChildcareGuide(lang).notes, "childcare");
		const guide = buildChildcareGuide("en");
		expect(guide.notes.map((note) => note.id)).toEqual(
			Object.values(CHILDCARE_GUIDE_IDS),
		);
	});

	it.each(SUPPORTED_LANGS)("takes the example's figures from the calculator in %s", (lang) => {
		const guide = buildChildcareGuide(lang);
		const money = (cents: number) => formatMoney(lang, cents / 100, { decimals: 2 });
		const firstMonth = result.months.find((month) => month.attendedDays > 0)!;

		expect(guide.flow.map((figure) => figure.value)).toEqual([
			money(result.quotedCents),
			money(firstMonth.costCents),
			money(result.totalCents),
		]);
		expect(guide.breakdown.map((figure) => figure.value)).toEqual([
			money(result.monthlyCents),
			money(result.supportCents),
			money(result.cfCents),
			money(result.coveredMonthlyCents),
		]);
		expect(guide.values.firstMonthDays).toBe(formatNumber(lang, firstMonth.attendedDays));
		expect(guide.values.firstMonthDaysInMonth).toBe(formatNumber(lang, firstMonth.daysInMonth));
	});

	it("labels the first year of attendance, not the civil year", () => {
		const guide = buildChildcareGuide("en");
		const first = result.months[0];
		const last = result.months[11];

		expect(first).toMatchObject({ year: 2027, month: 2 });
		expect(last).toMatchObject({ year: 2028, month: 1 });
		// February 2027 to January 2028: the twelve months from the start, in the label and the note.
		expect(guide.values.from).toBe("Feb 2027");
		expect(guide.values.to).toBe("Jan 2028");
		expect(guide.flow[2].label).toContain(guide.values.from);
		expect(guide.flow[2].label).toContain(guide.values.to);
	});

	it("works the example out the way the figures say", () => {
		const firstMonth = result.months.find((month) => month.attendedDays > 0)!;

		expect(firstMonth.costCents).toBe(
			Math.round((result.monthlyCents * firstMonth.attendedDays) / firstMonth.daysInMonth),
		);
		expect(result.months.reduce((sum, month) => sum + month.costCents, 0)).toBe(result.totalCents);
		expect(result.monthlyCents + result.supportCents).toBe(result.quotedCents);
		expect(result.averageCents).toBe(Math.round(result.totalCents / 12));
	});

	it("states the dated figures from the data itself", () => {
		const guide = buildChildcareGuide("en");

		expect(guide.values.stateValue).toBe(formatMoney("en", CHILDCARE_2026.stateValueCents / 100, { decimals: 2 }));
		expect(guide.values.rmmg).toBe("€970");
		expect(guide.values.ageLimit).toBe(String(CHILDCARE_2026.ageLimitYears));
		expect(guide.values.escalao).toBe(
			getTranslations("en")(`tools.childcare.result.escaloes.${result.escalao}`),
		);
	});
});
