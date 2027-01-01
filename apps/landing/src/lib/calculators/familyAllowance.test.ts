import { describe, expect, it } from "vitest";
import {
	BAND_LIMIT_RATIO_BP,
	FAMILY_ALLOWANCE_EXAMPLE,
	FAMILY_ALLOWANCE_LIMITS,
	FAMILY_ALLOWANCE_SOURCES,
	FAMILY_ALLOWANCE_TABLES,
	FAMILY_ALLOWANCE_YEAR,
	FAMILY_ALLOWANCE_YEARS,
	PATRIMONY_IAS_MULTIPLE,
	PAYMENTS_PER_YEAR,
	ageGroupOf,
	bandLimitsCents,
	bandOf,
	computeFamilyAllowance,
	incomeBasisOf,
	validateFamilyAllowance,
	type Band,
	type FamilyAllowanceInput,
} from "./familyAllowance";

// The cases below were written for 2026 and keep its figures; 2027 has its own block at the end.
const TABLE_2026 = FAMILY_ALLOWANCE_TABLES[2026];
const MONTHLY_AMOUNTS_CENTS = TABLE_2026.amounts;
const SECOND_CHILD_INCREASE_CENTS = TABLE_2026.secondChildIncrease;

type Household = Omit<FamilyAllowanceInput, "year" | "situation"> & Partial<Pick<FamilyAllowanceInput, "year" | "situation">>;

function result(household: Household) {
	const calculation = computeFamilyAllowance({ year: 2026, situation: "firstRequest", ...household });
	if (!calculation.ok) throw new Error(`invalid input: ${JSON.stringify(calculation.validation)}`);
	return calculation.result;
}

/** The annual income that lands a household of `children` children on `reference` euros of reference income. */
function incomeFor(reference: number, children: number) {
	return reference * (children + 1);
}

describe("family allowance table", () => {
	it("models 2026, on the previous year's incomes and that year's IAS", () => {
		expect(TABLE_2026).toMatchObject({
			year: 2026,
			effectiveFrom: "2026-01-01",
			incomeYear: 2025,
			iasCents: 52_250,
			iasOfYearCents: 53_713,
			receivingIncomeYear: 2024,
			receivingIasCents: 50_926,
			guaranteeReferenceCents: 152_800,
			reviewed: "2026-12-01",
		});
		expect(PAYMENTS_PER_YEAR).toBe(12);
	});

	it("links only official sources, over https", () => {
		for (const url of Object.values(FAMILY_ALLOWANCE_SOURCES)) {
			expect(url).toMatch(/^https:\/\//);
			expect(url).toMatch(/diariodarepublica\.pt|seg-social\.pt/);
		}
	});

	it("keeps the 2026 amounts of Portaria n.º 60/2026/1, article 2.º", () => {
		expect(MONTHLY_AMOUNTS_CENTS).toEqual([
			{ band: 1, upTo36: 19_098, from36To72: 7_513, over72: 7_513 },
			{ band: 2, upTo36: 16_165, from36To72: 7_513, over72: 7_513 },
			{ band: 3, upTo36: 13_207, from36To72: 5_933, over72: 5_435 },
			{ band: 4, upTo36: 8_843, from36To72: 4_477, over72: 0 },
			{ band: 5, upTo36: 0, from36To72: 0, over72: 0 },
		]);
	});

	it("keeps the second child's increase of article 3.º, up to four bands", () => {
		expect(SECOND_CHILD_INCREASE_CENTS.twoChildren).toEqual([6_496, 5_764, 5_435, 3_928]);
		expect(SECOND_CHILD_INCREASE_CENTS.moreThanTwo).toEqual([10_696, 9_232, 8_576, 5_570]);
	});

	it("pays nothing in the fifth band and nothing for a child over 72 months in the fourth", () => {
		expect(MONTHLY_AMOUNTS_CENTS[4]).toEqual({ band: 5, upTo36: 0, from36To72: 0, over72: 0 });
		expect(MONTHLY_AMOUNTS_CENTS[3].over72).toBe(0);
	});
});

describe("bands", () => {
	it("builds the four band limits from 0,5, 1, 1,7 and 2,5 times the IAS times fourteen", () => {
		expect(BAND_LIMIT_RATIO_BP).toEqual([5_000, 10_000, 17_000, 25_000]);
		// The five bands of the Instituto's 2026 guide, on the 2025 incomes' IAS of 522,50 euros.
		expect(bandLimitsCents(TABLE_2026.iasCents)).toEqual([365_750, 731_500, 1_243_550, 1_828_750]);
	});

	it("scales with the IAS it is given", () => {
		// The 2024 column of the same guide (which prints 12 120,36 for the third band).
		expect(bandLimitsCents(50_926)).toEqual([356_482, 712_964, 1_212_039, 1_782_410]);
	});

	it("puts the last cent of a band inside it and the next one above", () => {
		const limits = bandLimitsCents(TABLE_2026.iasCents);
		const band = (cents: number) => bandOf(cents, TABLE_2026.iasCents);

		expect(band(0)).toBe(1);
		expect(band(limits[0])).toBe(1);
		expect(band(limits[0] + 1)).toBe(2);
		expect(band(limits[1])).toBe(2);
		expect(band(limits[1] + 1)).toBe(3);
		expect(band(limits[2])).toBe(3);
		expect(band(limits[2] + 1)).toBe(4);
		expect(band(limits[3])).toBe(4);
		expect(band(limits[3] + 1)).toBe(5);
		expect(band(10_000_000)).toBe(5);
	});

	it("reads the household's reference income as its income over the children plus one", () => {
		const one = result({ income: incomeFor(3_000, 1), childrenMonths: [24], singleParent: false });
		expect(one.referenceIncomeCents).toBe(300_000);

		const three = result({ income: incomeFor(3_000, 3), childrenMonths: [24, 60, 96], singleParent: false });
		expect(three.referenceIncomeCents).toBe(300_000);
	});

	it("rounds the reference income to the nearest cent", () => {
		// 10 000 euros over three children plus one is 2 500,00 exactly; 10 000,01 is not.
		expect(result({ income: 10_000, childrenMonths: [12, 24, 36], singleParent: false }).referenceIncomeCents).toBe(250_000);
		expect(result({ income: 10_000.01, childrenMonths: [12, 24, 36], singleParent: false }).referenceIncomeCents).toBe(250_000);
		expect(result({ income: 10_000.02, childrenMonths: [12, 24, 36], singleParent: false }).referenceIncomeCents).toBe(250_001);
	});
});

describe("age groups", () => {
	it("holds each boundary on the law's side of the line", () => {
		expect(ageGroupOf(0)).toBe("upTo36");
		expect(ageGroupOf(36)).toBe("upTo36");
		expect(ageGroupOf(37)).toBe("from36To72");
		expect(ageGroupOf(72)).toBe("from36To72");
		expect(ageGroupOf(73)).toBe("over72");
	});

	it("pays the amount of the child's group in each band", () => {
		// The reference income that lands one child in each band, and that band's amounts.
		const perBand: ReadonlyArray<[Band, number]> = [
			[1, 1_000],
			[2, 5_000],
			[3, 10_000],
			[4, 15_000],
			[5, 20_000],
		];

		for (const [band, reference] of perBand) {
			const amounts = MONTHLY_AMOUNTS_CENTS[band - 1];
			// One child only, so no second-child increase: the band's own amount by age group.
			for (const [months, expected] of [
				[36, amounts.upTo36],
				[37, amounts.from36To72],
				[72, amounts.from36To72],
				[73, amounts.over72],
			] as const) {
				const paid = result({
					income: incomeFor(reference, 1),
					childrenMonths: [months],
					singleParent: false,
				});
				expect(paid.band, `${band}/${months}`).toBe(band);
				expect(paid.monthlyTotalCents, `${band}/${months}`).toBe(expected);
			}
		}
	});
});

describe("the second child and the following ones", () => {
	const inFirstBand = (childrenMonths: number[]) =>
		result({ income: incomeFor(3_000, childrenMonths.length), childrenMonths, singleParent: false });

	it("adds nothing to an only child", () => {
		expect(inFirstBand([24]).children[0].secondChildCents).toBe(0);
		expect(inFirstBand([24]).monthlyTotalCents).toBe(19_098);
	});

	it("adds the two-children amount to the younger one", () => {
		const household = inFirstBand([96, 30]);
		const youngest = household.children[1];
		const eldest = household.children[0];

		expect(eldest.firstTitular).toBe(true);
		expect(eldest.secondChildCents).toBe(0);
		expect(youngest.firstTitular).toBe(false);
		expect(youngest.secondChildCents).toBe(6_496);
		expect(youngest.monthlyCents).toBe(19_098 + 6_496);
		expect(household.monthlyTotalCents).toBe(7_513 + 19_098 + 6_496);
	});

	it("reads the same household whatever order the children come in", () => {
		expect(inFirstBand([96, 30]).monthlyTotalCents).toBe(inFirstBand([30, 96]).monthlyTotalCents);
		expect(inFirstBand([96, 30]).children.map((child) => child.monthlyCents)).toEqual(
			inFirstBand([30, 96]).children.map((child) => child.monthlyCents).reverse(),
		);
	});

	it("gives nothing to a second child over 36 months", () => {
		const household = inFirstBand([96, 60]);

		expect(household.children.every((child) => child.secondChildCents === 0)).toBe(true);
		expect(household.monthlyTotalCents).toBe(7_513 + 7_513);
	});

	it("pays the larger amount in a household with more than two children", () => {
		const household = inFirstBand([96, 30, 12]);

		expect(household.children.map((child) => child.secondChildCents)).toEqual([0, 10_696, 10_696]);
		expect(household.monthlyTotalCents).toBe(7_513 + 2 * (19_098 + 10_696));
	});

	it("gives the first titular's place to the eldest, so a younger child takes the increase", () => {
		// The eldest is over 36 months, so the increase goes to the younger one, not to nobody.
		const household = inFirstBand([96, 24]);
		expect(household.children[0].secondChildCents).toBe(0);
		expect(household.children[1].secondChildCents).toBe(6_496);
	});

	it("pays it in the second, third and fourth bands, and never in the fifth", () => {
		const byBand = (reference: number) =>
			result({ income: incomeFor(reference, 2), childrenMonths: [96, 24], singleParent: false }).children[1]
				.secondChildCents;

		expect(byBand(1_000)).toBe(6_496);
		expect(byBand(5_000)).toBe(5_764);
		expect(byBand(10_000)).toBe(5_435);
		expect(byBand(15_000)).toBe(3_928);
		expect(byBand(20_000)).toBe(0);
	});
});

describe("a single-parent household", () => {
	it("adds 50% to the child's amount", () => {
		const household = result({ income: incomeFor(1_000, 1), childrenMonths: [24], singleParent: true });
		expect(household.children[0].singleParentCents).toBe(9_549);
		expect(household.children[0].monthlyCents).toBe(19_098 + 9_549);
		expect(household.monthlyTotalCents).toBe(28_647);
	});

	it("adds 50% to the second child's increase too, rounded to the cent", () => {
		// 5 435 euros of increase is an odd number of cents, so the half is rounded.
		const household = result({
			income: incomeFor(10_000, 2),
			childrenMonths: [96, 24],
			singleParent: true,
		});
		const youngest = household.children[1];

		expect(youngest.secondChildCents).toBe(5_435);
		expect(youngest.singleParentCents).toBe(Math.round(((13_207 + 5_435) * 5_000) / 10_000));
		expect(youngest.singleParentCents).toBe(9_321);
		expect(youngest.monthlyCents).toBe(13_207 + 5_435 + 9_321);
	});

	it("pays nothing extra where the band pays nothing", () => {
		const household = result({ income: incomeFor(20_000, 2), childrenMonths: [96, 24], singleParent: true });
		expect(household.monthlyTotalCents).toBe(0);
	});
});

describe("household totals", () => {
	it("multiplies the month by twelve for the year", () => {
		const household = result({ ...FAMILY_ALLOWANCE_EXAMPLE, year: 2026 });
		expect(household.annualTotalCents).toBe(household.monthlyTotalCents * 12);
	});

	it("adds every child's amount, and nothing else", () => {
		const household = result({ income: 15_000, childrenMonths: [12, 48, 120], singleParent: false });
		const sum = household.children.reduce((total, child) => total + child.monthlyCents, 0);

		expect(household.monthlyTotalCents).toBe(sum);
		expect(household.children.map((child) => child.group)).toEqual(["upTo36", "from36To72", "over72"]);
	});

	it("pays nothing to a household in the fifth band", () => {
		const household = result({ income: incomeFor(20_000, 2), childrenMonths: [12, 24], singleParent: false });

		expect(household.band).toBe(5);
		expect(household.withinBands).toBe(false);
		expect(household.monthlyTotalCents).toBe(0);
		expect(household.annualTotalCents).toBe(0);
	});

	it("works the example the page shows", () => {
		const household = result({ ...FAMILY_ALLOWANCE_EXAMPLE, year: 2026 });

		expect(FAMILY_ALLOWANCE_EXAMPLE.income).toBe(21_000);
		expect(household.referenceIncomeCents).toBe(700_000);
		expect(household.band).toBe(2);
		expect(household.children.map((child) => child.monthlyCents)).toEqual([16_165 + 5_764, 7_513]);
		expect(household.monthlyTotalCents).toBe(29_442);
		expect(household.annualTotalCents).toBe(353_304);
	});
});

describe("inputs it refuses", () => {
	const base: FamilyAllowanceInput = { year: 2026, situation: "firstRequest", income: 21_000, childrenMonths: [30], singleParent: false };

	it("asks for an income", () => {
		expect(validateFamilyAllowance({ ...base, income: Number.NaN }).income).toBe("required");
	});

	it("refuses a negative or an absurd income", () => {
		expect(validateFamilyAllowance({ ...base, income: -1 }).income).toBe("negative");
		expect(validateFamilyAllowance({ ...base, income: FAMILY_ALLOWANCE_LIMITS.income + 1 }).income).toBe("tooLarge");
		expect(validateFamilyAllowance({ ...base, income: FAMILY_ALLOWANCE_LIMITS.income }).income).toBeUndefined();
	});

	it("accepts a household with no income at all", () => {
		const household = result({ ...base, income: 0 });

		expect(household.band).toBe(1);
		expect(household.monthlyTotalCents).toBe(19_098);
	});

	it("asks for at least one child and caps the list", () => {
		expect(validateFamilyAllowance({ ...base, childrenMonths: [] }).children).toBe("required");
		expect(
			validateFamilyAllowance({ ...base, childrenMonths: Array(FAMILY_ALLOWANCE_LIMITS.children + 1).fill(24) })
				.children,
		).toBe("tooMany");
		expect(
			validateFamilyAllowance({ ...base, childrenMonths: Array(FAMILY_ALLOWANCE_LIMITS.children).fill(24) }).children,
		).toBeUndefined();
	});

	it("checks each child's age", () => {
		const ages = (childrenMonths: number[]) => validateFamilyAllowance({ ...base, childrenMonths }).ages;

		expect(ages([Number.NaN])).toEqual({ 0: "required" });
		expect(ages([-1])).toEqual({ 0: "negative" });
		expect(ages([FAMILY_ALLOWANCE_LIMITS.ageMonths + 1])).toEqual({ 0: "tooLarge" });
		expect(ages([24.5])).toEqual({ 0: "whole" });
		expect(ages([0])).toEqual({});
		expect(ages([FAMILY_ALLOWANCE_LIMITS.ageMonths])).toEqual({});
		expect(ages([24, -2])).toEqual({ 1: "negative" });
	});

	it("returns no result while an input is missing", () => {
		const calculation = computeFamilyAllowance({ ...base, income: Number.NaN });

		expect(calculation.ok).toBe(false);
		if (!calculation.ok) expect(calculation.validation).toEqual({ income: "required", ages: {} });
	});

	it("reads a child of no months as a newborn", () => {
		expect(result({ ...base, childrenMonths: [0] }).children[0].group).toBe("upTo36");
	});

	it("keeps the whole household in whole cents", () => {
		const household = result({ ...base, income: 12_345.67, childrenMonths: [7, 40] });

		for (const child of household.children) {
			expect(Number.isInteger(child.baseCents)).toBe(true);
			expect(Number.isInteger(child.secondChildCents)).toBe(true);
			expect(Number.isInteger(child.singleParentCents)).toBe(true);
			expect(Number.isInteger(child.monthlyCents)).toBe(true);
		}
		expect(Number.isInteger(household.monthlyTotalCents)).toBe(true);
		expect(Number.isInteger(household.annualTotalCents)).toBe(true);
	});
});

describe("2027", () => {
	const table = FAMILY_ALLOWANCE_TABLES[2027];

	it("is the year the calculator starts from", () => {
		expect(FAMILY_ALLOWANCE_YEARS).toEqual([2026, 2027]);
		expect(FAMILY_ALLOWANCE_YEAR).toBe(2027);
		expect(FAMILY_ALLOWANCE_EXAMPLE.year).toBe(2027);
	});

	it("keeps the amounts of Portaria n.º 620-F/2026/1, articles 2.º, 3.º and 5.º", () => {
		expect(table.amounts).toEqual([
			{ band: 1, upTo36: 19_650, from36To72: 7_730, over72: 7_730 },
			{ band: 2, upTo36: 16_632, from36To72: 7_730, over72: 7_730 },
			{ band: 3, upTo36: 13_589, from36To72: 6_104, over72: 5_592 },
			{ band: 4, upTo36: 9_099, from36To72: 4_606, over72: 0 },
			{ band: 5, upTo36: 0, from36To72: 0, over72: 0 },
		]);
		expect(table.secondChildIncrease.twoChildren).toEqual([6_684, 5_931, 5_592, 4_042]);
		expect(table.secondChildIncrease.moreThanTwo).toEqual([11_005, 9_499, 8_824, 5_731]);
		expect(table.guaranteeReferenceCents).toBe(157_216);
	});

	it("raises every 2026 amount by the 2,89% the Portaria states, to the cent", () => {
		const raised = (cents: number) => Math.round((cents * 10_289) / 10_000);
		for (const [index, row] of table.amounts.entries()) {
			const before = TABLE_2026.amounts[index];
			for (const group of ["upTo36", "from36To72", "over72"] as const) {
				expect(Math.abs(row[group] - raised(before[group])), `${row.band}/${group}`).toBeLessThanOrEqual(1);
			}
		}
		for (const size of ["twoChildren", "moreThanTwo"] as const) {
			table.secondChildIncrease[size].forEach((cents, index) =>
				expect(Math.abs(cents - raised(TABLE_2026.secondChildIncrease[size][index]))).toBeLessThanOrEqual(1),
			);
		}
		expect(Math.abs(table.guaranteeReferenceCents - raised(TABLE_2026.guaranteeReferenceCents))).toBeLessThanOrEqual(1);
	});

	it("builds the bands from the IAS of the incomes' year, not of the request's", () => {
		expect(table).toMatchObject({
			effectiveFrom: "2027-01-01",
			incomeYear: 2026,
			iasCents: 53_713,
			iasOfYearCents: 55_539,
			receivingIncomeYear: 2025,
			receivingIasCents: 52_250,
		});
		// The limits guide 4001 (v4.82) tabulates for the 2026 incomes and their IAS.
		expect(bandLimitsCents(table.iasCents)).toEqual([375_991, 751_982, 1_278_369, 1_879_955]);
		const limits = bandLimitsCents(table.iasCents);
		limits.forEach((limit, index) => {
			expect(bandOf(limit, table.iasCents)).toBe(index + 1);
			expect(bandOf(limit + 1, table.iasCents)).toBe(index + 2);
		});
	});

	it("bases the movable property limit on the IAS of the year of the request", () => {
		expect(PATRIMONY_IAS_MULTIPLE * table.iasOfYearCents).toBe(13_329_360);
		expect(PATRIMONY_IAS_MULTIPLE * TABLE_2026.iasOfYearCents).toBe(12_891_120);
	});

	it("gives a request of the last day of 2026 that year's figures, and one of the next day 2027's", () => {
		const household = { income: 21_000, childrenMonths: [30, 96], singleParent: false };
		const on = (date: string) => {
			const year = [...FAMILY_ALLOWANCE_YEARS].reverse().find((option) => FAMILY_ALLOWANCE_TABLES[option].effectiveFrom <= date);
			return result({ ...household, year });
		};

		expect(on("2026-12-31")).toMatchObject({ year: 2026, band: 2, monthlyTotalCents: 29_442, annualTotalCents: 353_304 });
		expect(on("2027-01-01")).toMatchObject({ year: 2027, band: 2, monthlyTotalCents: 30_293, annualTotalCents: 363_516 });
		// 7 400 euros of reference income is above the 2026 second band (7 315,00) and inside the 2027 one (7 519,82).
		expect(result({ ...household, year: 2026, income: 22_200 }).band).toBe(3);
		expect(result({ ...household, year: 2027, income: 22_200 }).band).toBe(2);
	});

	it("adds the 2027 increases", () => {
		// Band 1, two children: 196,50 + 66,84 for the younger and 77,30 for the eldest, and half more with one adult.
		const two = { year: 2027, income: 3_000, childrenMonths: [96, 24] } as const;
		expect(result({ ...two, singleParent: false }).monthlyTotalCents).toBe(7_730 + 19_650 + 6_684);
		expect(result({ ...two, singleParent: true }).monthlyTotalCents).toBe(11_595 + 39_501);
		// More than two children, band 4: nothing over 72 months, 90,99 + 57,31 for each of the young ones.
		expect(result({ year: 2027, income: 60_000, childrenMonths: [96, 24, 12], singleParent: false }).children.map((child) => child.monthlyCents)).toEqual([0, 14_830, 14_830]);
	});
});

describe("a household that already receives the allowance", () => {
	// Decreto-Lei n.º 176/2003, article 40.º n.º 5: the proof made in October is on the year before, and counts from 1 January.
	it("counts the incomes of two years before, and that year's IAS", () => {
		expect(incomeBasisOf(2026, "receiving")).toEqual({ incomeYear: 2024, iasCents: 50_926 });
		expect(incomeBasisOf(2027, "receiving")).toEqual({ incomeYear: 2025, iasCents: 52_250 });
		expect(incomeBasisOf(2026, "firstRequest")).toEqual({ incomeYear: 2025, iasCents: 52_250 });
		expect(incomeBasisOf(2027, "firstRequest")).toEqual({ incomeYear: 2026, iasCents: 53_713 });
	});

	// The limits guide 4001 (v4.82, section D2) prints for the incomes of 2024 and of 2025, the last cent of each band.
	// It prints 12 120,36 for the third band of 2024: article 14.º's 1,7 times 14 times 509,26 is 12 120,39.
	it.each([
		[2026, 2024, [3_564.82, 7_129.64, 12_120.39, 17_824.1]],
		[2027, 2025, [3_657.5, 7_315, 12_435.5, 18_287.5]],
	] as const)("puts the guide's limits in their band in %i, on the incomes of %i", (year, incomeYear, limits) => {
		limits.forEach((limit, index) => {
			const at = (reference: number) =>
				result({ year, situation: "receiving", income: incomeFor(reference, 1), childrenMonths: [24], singleParent: false });
			expect(at(limit)).toMatchObject({ incomeYear, band: index + 1 });
			expect(at(limit + 0.03).band).toBe(index + 2);
		});
	});

	it("pays the year's own amounts, in the band those incomes give", () => {
		// 7 400 euros of reference income: inside the second band of the 2026 IAS (7 519,82), above the one of 2025 (7 315,00).
		const household = { year: 2027, income: 22_200, childrenMonths: [30, 96], singleParent: false } as const;
		expect(result(household)).toMatchObject({ band: 2, monthlyTotalCents: 16_632 + 5_931 + 7_730 });
		expect(result({ ...household, situation: "receiving" })).toMatchObject({ band: 3, monthlyTotalCents: 13_589 + 5_592 + 5_592 });
	});
});
