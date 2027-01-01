import { describe, expect, it } from "vitest";
import { PARENTAL_LEAVE_EXAMPLE, computeParentalLeave } from "@/lib/calculators/parentalLeave";
import { formatMoney } from "@/lib/numberFormat";
import { SUPPORTED_LANGS, type Lang } from "@/lib/routes";
import { buildParentalLeaveGuide, PARENTAL_LEAVE_GUIDE_IDS } from "./parentalLeaveGuide";
import { expectFigures, expectFormulaLinks, expectStableIds, expectTerms } from "./guideTestUtils";

const euros = (lang: Lang, cents: number) => formatMoney(lang, cents / 100, { decimals: 2 });

describe("parental leave guide content", () => {
	it.each(SUPPORTED_LANGS)("has a term for every method note and links every formula variable in %s", (lang) => {
		const guide = buildParentalLeaveGuide(lang);

		expectTerms(guide.notes);
		expectTerms(guide.scope);
		expectFigures(guide.flow);
		expectFigures(guide.grid);
		expectFormulaLinks(guide.formulas, guide.notes);
		expect(guide.flowOperators).toHaveLength(guide.flow.length - 1);
	});

	it("keeps the same note ids in every locale", () => {
		expectStableIds((lang) => buildParentalLeaveGuide(lang).notes, "parental-leave");
		expect(Object.values(PARENTAL_LEAVE_GUIDE_IDS).every((id) => id.startsWith("parental-leave-note-"))).toBe(true);
	});

	it.each(SUPPORTED_LANGS)("states the household as the sum of the table's rows in %s", (lang) => {
		const guide = buildParentalLeaveGuide(lang);
		const household = guide.formulas.find((line) => line.result.href === `#${PARENTAL_LEAVE_GUIDE_IDS.household}`);
		if (!household) throw new Error("the household formula must be there");
		// One addend: the benefit of each month, summed from the first to the last of the table.
		expect(household.expression).toHaveLength(1);
		const [term] = household.expression;
		if (term.kind !== "sum") throw new Error("the household must be a sum over the table's months");
		expect(term.to).toEqual([{ kind: "number", value: guide.values.months }]);
		// The note the formula links to says what a month adds up to.
		expect(guide.notes.some((note) => note.id === PARENTAL_LEAVE_GUIDE_IDS.monthly)).toBe(true);
	});

	it.each(SUPPORTED_LANGS)("gives the household the total its month rows add up to in %s", (lang) => {
		const outcome = computeParentalLeave(PARENTAL_LEAVE_EXAMPLE);
		if (!outcome.ok) throw new Error("example must be valid");
		const rows = outcome.result.months.reduce((total, row) => total + row.benefitCents, 0);
		expect(buildParentalLeaveGuide(lang).values.household).toBe(euros(lang, rows));
	});

	it.each(SUPPORTED_LANGS)("takes the worked example from the calculator in %s", (lang) => {
		const outcome = computeParentalLeave(PARENTAL_LEAVE_EXAMPLE);
		if (!outcome.ok) throw new Error("example must be valid");
		const { result } = outcome;
		const guide = buildParentalLeaveGuide(lang);

		// Her days at her day's rate, then her total: the flow of the worked example.
		expect(guide.flow[0].value).toContain(String(result.mother.leaveDays));
		expect(guide.flow[1].value).toBe(guide.values.rate);
		expect(guide.flow[2].value).toBe(euros(lang, result.mother.benefitCents));
		expect(guide.grid.map((figure) => figure.value)).toEqual([
			euros(lang, result.father.benefitCents),
			euros(lang, result.householdBenefitCents),
			euros(lang, result.normalMonthlyCents),
			guide.values.lowestChange,
		]);
		expect(result.lowestChangeCents).toBe(
			result.months[result.lowestChangeMonth - 1].changeCents,
		);
		expect(result.months[result.lowestChangeMonth - 1].changeCents).toBe(
			Math.min(...result.months.map((row) => row.changeCents)),
		);
	});

	it.each(SUPPORTED_LANGS)("describes the 2027 rules and what a 2026 leave keeps in %s", (lang) => {
		const guide = buildParentalLeaveGuide(lang);
		const body = (id: string) => guide.notes.find((note) => note.id === id)?.body ?? "";

		expect(guide.values.year).toBe("2027");
		expect(body(PARENTAL_LEAVE_GUIDE_IDS.rate)).toContain("28 + 14");
		expect(body(PARENTAL_LEAVE_GUIDE_IDS.floor)).toContain(euros(lang, 1_481));
		expect(body(PARENTAL_LEAVE_GUIDE_IDS.year)).toContain("28 + 7");
		expect(body(PARENTAL_LEAVE_GUIDE_IDS.year)).toContain(euros(lang, 1_432));
	});
});
