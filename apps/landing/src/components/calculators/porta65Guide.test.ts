import { describe, expect, it } from "vitest";
import {
	PORTA65_EXAMPLE,
	PORTA65_LIMITS,
	PORTA65_SUPPORT_BANDS,
	computePorta65,
} from "@/lib/calculators/porta65";
import { formatMoney, formatNumber, formatPercent } from "@/lib/numberFormat";
import { SUPPORTED_LANGS } from "@/lib/routes";
import { formulaHrefs } from "./guideBlocks";
import { expectFigures, expectFormulaLinks, expectStableIds, expectTerms } from "./guideTestUtils";
import { PORTA65_GUIDE_IDS, buildPorta65Guide } from "./porta65Guide";

const calculation = computePorta65(PORTA65_EXAMPLE);
if (!calculation.ok) throw new Error("invalid example");
const result = calculation.result;

describe("Porta 65 Jovem guide content", () => {
	it.each(SUPPORTED_LANGS)("builds every term, figure and formula in %s", (lang) => {
		const guide = buildPorta65Guide(lang);

		expectTerms([...guide.notes, ...guide.scope]);
		expectFigures(guide.flow);
		expectFigures(guide.breakdown);
		expectFormulaLinks(guide.formulas, guide.notes);
		expect(new Set(formulaHrefs(guide.formulas)).size).toBeGreaterThan(5);
		expect(guide.flowOperators).toHaveLength(guide.flow.length - 1);
		expect(guide.bandRows).toHaveLength(PORTA65_SUPPORT_BANDS.length);
		expect(guide.sources.length).toBeGreaterThan(3);
		for (const source of guide.sources) expect(source.href).toMatch(/^https:\/\//);
	});

	it("keeps the same note ids in every locale", () => {
		expectStableIds((lang) => buildPorta65Guide(lang).notes, "porta65");
		expect(buildPorta65Guide("en").notes.map((note) => note.id)).toEqual(
			Object.values(PORTA65_GUIDE_IDS),
		);
	});

	it.each(SUPPORTED_LANGS)("takes the example's figures from the calculator in %s", (lang) => {
		const guide = buildPorta65Guide(lang);
		const money = (cents: number) => formatMoney(lang, cents / 100, { decimals: 0 });

		expect(guide.flow.map((figure) => figure.value)).toEqual([
			money(result.subsidyBaseCents),
			formatPercent(lang, result.percentageBp / 100, { decimals: 0 }),
			money(result.subsidyCents ?? 0),
		]);
		expect(guide.breakdown.map((figure) => figure.value)).toEqual([
			formatPercent(lang, (result.effortRateBp ?? 0) / 100, { decimals: 1 }),
			formatNumber(lang, result.score.totalPoints, 1),
			money(result.outOfPocketCents),
		]);
		expect(guide.values.reviewed).toBe(
			new Intl.DateTimeFormat(lang, { dateStyle: "long", timeZone: "UTC" }).format(
				new Date(PORTA65_LIMITS.reviewed),
			),
		);
		expect(guide.values.year).toBe(String(PORTA65_EXAMPLE.year));
	});

	it("works the example out the way the figures say", () => {
		expect(result.subsidyBaseCents).toBe(Math.min(result.rentCents, result.referenceRentCents));
		expect(result.subsidyCents).toBe(
			Math.round((result.subsidyBaseCents * result.percentageBp) / 10_000),
		);
		expect(result.outOfPocketCents).toBe(result.rentCents - (result.subsidyCents ?? 0));
		expect(
			result.score.householdPoints +
				result.score.effortPoints +
				result.score.incomePoints +
				result.score.rentPoints,
		).toBeCloseTo(result.score.totalPoints, 10);
	});

	it("states the periods the support can last and the year the table is from", () => {
		for (const lang of SUPPORTED_LANGS) {
			const guide = buildPorta65Guide(lang);

			expect(guide.values.maxMonths).toBe(String(PORTA65_LIMITS.maxMonths));
			expect(guide.values.year).toBe(String(PORTA65_EXAMPLE.year));
			expect(guide.bandRows.map((row) => row.percentages.length)).toEqual(
				PORTA65_SUPPORT_BANDS.map((band) => band.percentagesBp.length),
			);
		}
	});
});
