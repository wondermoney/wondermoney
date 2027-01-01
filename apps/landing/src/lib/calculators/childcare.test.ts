import { describe, expect, it } from "vitest";
import {
	CHILDCARE_2026,
	CHILDCARE_EXAMPLE,
	CHILDCARE_INPUT_LIMITS,
	childcareBands,
	childcareEscalao,
	childcareMonths,
	childcareRmmgCents,
	computeChildcare,
	familyShareCents,
	parseIsoDay,
	programmeCovers,
	validateChildcare,
} from "./childcare";

/** The example moved back a year, to the 2026 minimum wage. */
const base = { ...CHILDCARE_EXAMPLE, birthDate: "2023-04-12", startDate: "2026-02-16" };

describe("the programme's figures", () => {
	it("keeps the minimum wage and the value of a free place from their official sources", () => {
		// Decreto-Lei n.º 139/2025, de 29 de dezembro, and Decreto-Lei n.º 236-B/2026, de 31 de dezembro.
		expect(childcareRmmgCents(2026)).toBe(92_000);
		expect(childcareRmmgCents(2027)).toBe(97_000);
		// Adenda de 14 de abril de 2026 ao Compromisso de Cooperação 2025-2026: 515,90 € → 551,50 €.
		expect(CHILDCARE_2026.stateValueCents).toBe(55_150);
		expect(CHILDCARE_2026.reviewed).toBe("2026-12-01");
	});

	it("keeps the six income bands at their share of the minimum wage", () => {
		expect(childcareBands(2026).map((band) => band.upToBp)).toEqual([3000, 5000, 7000, 10_000, 15_000, null]);
		expect(childcareBands(2026).map((band) => band.percentBp)).toEqual([1500, 2250, 2750, 3000, 3250, 3500]);
		expect(childcareBands(2026).slice(0, 5).map((band) => band.upToCents)).toEqual([
			27_600, 46_000, 64_400, 92_000, 138_000,
		]);
		expect(childcareBands(2027).slice(0, 5).map((band) => band.upToCents)).toEqual([
			29_100, 48_500, 67_900, 97_000, 145_500,
		]);
	});

	it("covers a child born on or after 1 September 2021 whatever the income", () => {
		expect(CHILDCARE_2026.freeFromBirthDate).toBe("2021-09-01");
		for (const escalao of [1, 2, 3, 4, 5, 6]) {
			expect(programmeCovers("2021-09-01", escalao)).toBe(true);
			expect(programmeCovers("2026-01-31", escalao)).toBe(true);
		}
	});

	it("covers a child born before 1 September 2021 only in the first two bands", () => {
		expect(programmeCovers("2021-08-31", 1)).toBe(true);
		expect(programmeCovers("2021-08-31", 2)).toBe(true);
		expect(programmeCovers("2021-08-31", 3)).toBe(false);
		expect(programmeCovers("2021-08-31", 6)).toBe(false);
	});

	it("takes the creche's age limit from the age the response takes children to", () => {
		expect(CHILDCARE_2026.ageLimitYears).toBe(3);
	});
});

describe("the income bands", () => {
	const at = (cents: number) => childcareEscalao(2026, cents);

	it("ends each band at its limit, and moves to the next one a cent after", () => {
		expect(at(0)).toBe(1);
		expect(at(27_600)).toBe(1);
		expect(at(27_601)).toBe(2);
		expect(at(46_000)).toBe(2);
		expect(at(46_001)).toBe(3);
		expect(at(64_400)).toBe(3);
		expect(at(64_401)).toBe(4);
		expect(at(92_000)).toBe(4);
		expect(at(92_001)).toBe(5);
		expect(at(138_000)).toBe(5);
		expect(at(138_001)).toBe(6);
		expect(at(1_000_000)).toBe(6);
	});

	it("applies the band's own percentage of the per-capita income", () => {
		expect(familyShareCents(27_600, 1, 500_000)).toBe(4_140);
		expect(familyShareCents(46_000, 2, 500_000)).toBe(10_350);
		expect(familyShareCents(64_400, 3, 500_000)).toBe(17_710);
		expect(familyShareCents(92_000, 4, 500_000)).toBe(27_600);
		expect(familyShareCents(138_000, 5, 500_000)).toBe(44_850);
		expect(familyShareCents(200_000, 6, 500_000)).toBe(70_000);
	});

	it("never charges more than the creche asks a month", () => {
		expect(familyShareCents(92_000, 4, 3_000)).toBe(3_000);
		expect(familyShareCents(92_000, 4, 3_001)).toBe(3_001);
		expect(familyShareCents(92_000, 4, 3_000_000)).toBe(27_600);
	});
});

describe("the household cases", () => {
	it("opens with a child who stays the whole first year, so the average is near the monthly fee", () => {
		const calculation = computeChildcare(CHILDCARE_EXAMPLE);
		if (!calculation.ok) throw new Error("the example should calculate");

		expect(calculation.result.attendedMonths).toBe(12);
		expect(calculation.result.ageLimitDate).toBe("2028-10-12");
		// 13 of February's 28 days, then eleven whole months.
		expect(calculation.result.totalCents).toBe(20_893 + 11 * 45_000);
		expect(calculation.result.averageCents).toBe(42_991);
	});

	it("works the example: a private creche with no agreement, started mid-month", () => {
		const calculation = computeChildcare(base);
		if (!calculation.ok) throw new Error("the example should calculate");

		const result = calculation.result;
		expect(result.escalao).toBe(2);
		expect(result.rcCents).toBe(45_000);
		expect(result.cfCents).toBe(10_125);
		expect(result.eligibility).toBe("noAgreement");
		expect(result.monthlyCents).toBe(45_000);
		expect(result.supportCents).toBe(0);
		expect(result.coveredMonthlyCents).toBe(0);
		expect(result.attendedMonths).toBe(3);
		expect(result.totalCents).toBe(82_393);
		expect(result.averageCents).toBe(6_866);
	});

	it("frees the whole month in a creche the programme covers", () => {
		const calculation = computeChildcare({ ...base, coverage: "programme" });
		if (!calculation.ok) throw new Error("the covered example should calculate");

		const result = calculation.result;
		expect(result.eligibility).toBe("bornFrom2021");
		expect(result.monthlyCents).toBe(0);
		expect(result.supportCents).toBe(45_000);
		expect(result.totalCents).toBe(0);
		expect(result.averageCents).toBe(0);
	});

	it("runs the twelve months from the start, the months after the age limit at zero", () => {
		const calculation = computeChildcare(base);
		if (!calculation.ok) throw new Error("the example should calculate");

		// February 2026 to January 2027: the first year of attendance, not the civil year.
		expect(calculation.result.months.map((month) => month.month)).toEqual([
			2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 1,
		]);
		expect(calculation.result.months.map((month) => month.year)).toEqual([
			2026, 2026, 2026, 2026, 2026, 2026, 2026, 2026, 2026, 2026, 2026, 2027,
		]);
		expect(calculation.result.months.map((month) => month.attendedDays)).toEqual([
			13, 31, 11, 0, 0, 0, 0, 0, 0, 0, 0, 0,
		]);
		expect(calculation.result.months.map((month) => month.costCents)).toEqual([
			20_893, 45_000, 16_500, 0, 0, 0, 0, 0, 0, 0, 0, 0,
		]);
		expect(calculation.result.months.filter((month) => month.partial).map((month) => month.month)).toEqual([2, 4]);
		expect(calculation.result.ageLimitDate).toBe("2026-04-12");
		expect(calculation.result.from).toEqual({ year: 2026, month: 2 });
		expect(calculation.result.to).toEqual({ year: 2027, month: 1 });
	});

	it("bills the whole month instead when the creche does", () => {
		const calculation = computeChildcare({ ...base, partMonth: "fullMonth" });
		if (!calculation.ok) throw new Error("the example should calculate");

		expect(calculation.result.months.map((month) => month.costCents)).toEqual([
			45_000, 45_000, 45_000, 0, 0, 0, 0, 0, 0, 0, 0, 0,
		]);
		expect(calculation.result.totalCents).toBe(135_000);
	});

	it("counts a start on the first day of a month as a whole month", () => {
		const calculation = computeChildcare({ ...base, startDate: "2026-01-01" });
		if (!calculation.ok) throw new Error("a January start should calculate");

		expect(calculation.result.months[0]).toMatchObject({ attendedDays: 31, partial: false, costCents: 45_000 });
		expect(calculation.result.months[3]).toMatchObject({ attendedDays: 11, partial: true, costCents: 16_500 });
	});

	it("counts the twelve months from a September start, not from January", () => {
		// A child born on 15 January 2025 is in the creche until 2028, so the whole window is paid.
		const calculation = computeChildcare({
			...base,
			birthDate: "2025-01-15",
			startDate: "2026-09-01",
		});
		if (!calculation.ok) throw new Error("a September start should calculate");

		const result = calculation.result;
		expect(result.from).toEqual({ year: 2026, month: 9 });
		expect(result.to).toEqual({ year: 2027, month: 8 });
		expect(result.months.map((month) => month.month)).toEqual([9, 10, 11, 12, 1, 2, 3, 4, 5, 6, 7, 8]);
		expect(result.months.every((month) => month.costCents === 45_000)).toBe(true);
		// Twelve months of 450,00 €: 5 400,00 €, not the four months a civil year would hold.
		expect(result.totalCents).toBe(540_000);
		expect(result.attendedMonths).toBe(12);
		expect(result.averageCents).toBe(45_000);
	});

	it("counts the twelve months of a December start into the next year", () => {
		const calculation = computeChildcare({
			...base,
			birthDate: "2025-06-01",
			startDate: "2026-12-20",
		});
		if (!calculation.ok) throw new Error("a December start should calculate");

		const result = calculation.result;
		expect(result.from).toEqual({ year: 2026, month: 12 });
		expect(result.to).toEqual({ year: 2027, month: 11 });
		// 12 of December's 31 days: 174,19 €; then eleven whole months.
		expect(result.months[0]).toMatchObject({ year: 2026, month: 12, attendedDays: 12, partial: true, costCents: 17_419 });
		expect(result.months[11]).toMatchObject({ year: 2027, month: 11, partial: false, costCents: 45_000 });
		expect(result.totalCents).toBe(17_419 + 11 * 45_000);
	});

	it("bills the last day of a month as one day", () => {
		const calculation = computeChildcare({
			...base,
			birthDate: "2025-01-15",
			startDate: "2026-01-31",
		});
		if (!calculation.ok) throw new Error("a last-day start should calculate");

		expect(calculation.result.months[0]).toMatchObject({ month: 1, attendedDays: 1, daysInMonth: 31, partial: true });
		expect(calculation.result.months[0].costCents).toBe(Math.round(45_000 / 31));
	});

	it("charges nothing in the month of a third birthday that falls on the 1st", () => {
		const calculation = computeChildcare({
			...base,
			birthDate: "2023-06-01",
			startDate: "2026-01-05",
		});
		if (!calculation.ok) throw new Error("a first-of-the-month birthday should calculate");

		const result = calculation.result;
		expect(result.ageLimitDate).toBe("2026-06-01");
		// May runs to the 31st, the day before the birthday: a whole month, then nothing in June.
		expect(result.months[4]).toMatchObject({ month: 5, attendedDays: 31, partial: false, costCents: 45_000 });
		expect(result.months[5]).toMatchObject({ month: 6, attendedDays: 0, costCents: 0 });
		expect(result.attendedMonths).toBe(5);
	});

	it("never deducts more housing than the income itself", () => {
		const calculation = computeChildcare({ ...base, income: 100, householdSize: 2, housing: 800 });
		if (!calculation.ok) throw new Error("a small income should calculate");

		expect(calculation.result.deductibleCents).toBe(10_000);
		expect(calculation.result.rcCents).toBe(0);
		expect(calculation.result.escalao).toBe(1);
	});

	it("puts the household in each band as its per-capita income moves", () => {
		const at = (income: number) => {
			const calculation = computeChildcare({ ...base, income, householdSize: 1, housing: 0 });
			if (!calculation.ok) throw new Error("a band should calculate");
			return calculation.result;
		};

		expect(at(276).escalao).toBe(1);
		expect(at(276).cfCents).toBe(4_140);
		expect(at(276.01).escalao).toBe(2);
		expect(at(460).cfCents).toBe(10_350);
		expect(at(460.01).escalao).toBe(3);
		expect(at(644).cfCents).toBe(17_710);
		expect(at(644.01).escalao).toBe(4);
		expect(at(920).cfCents).toBe(27_600);
		expect(at(920.01).escalao).toBe(5);
		expect(at(1380).cfCents).toBe(44_850);
		expect(at(1380.01).escalao).toBe(6);
		// The last band's 35 % of 5 000 € would be 1 750,00 €, capped at the creche's own price.
		expect(at(5000).escalao).toBe(6);
		expect(at(5000).cfCents).toBe(45_000);
	});

	it("divides the household's income by its people, after the housing cost", () => {
		const calculation = computeChildcare({ ...base, income: 2_600, householdSize: 4, housing: 600 });
		if (!calculation.ok) throw new Error("the household should calculate");

		expect(calculation.result.deductibleCents).toBe(60_000);
		expect(calculation.result.rcCents).toBe(50_000);
		expect(calculation.result.escalao).toBe(3);
	});

	it("caps the deductible housing cost at the minimum wage", () => {
		const calculation = computeChildcare({ ...base, income: 3_000, householdSize: 4, housing: 2_000 });
		if (!calculation.ok) throw new Error("the household should calculate");

		expect(calculation.result.deductibleCents).toBe(92_000);
		expect(calculation.result.rcCents).toBe(52_000);
	});

	it("lets housing empty, and reads it as no deduction", () => {
		const calculation = computeChildcare({ ...base, income: 900, householdSize: 2, housing: Number.NaN });
		if (!calculation.ok) throw new Error("an empty housing field should calculate");

		expect(calculation.result.deductibleCents).toBe(0);
		expect(calculation.result.rcCents).toBe(45_000);
	});

	it("places a household whose per-capita income is 350 euros in the second band", () => {
		const calculation = computeChildcare({ ...base, income: 700, householdSize: 2, housing: 0 });
		if (!calculation.ok) throw new Error("a zero income should calculate");

		expect(calculation.result.rcCents).toBe(35_000);
		expect(calculation.result.escalao).toBe(2);
	});
});

describe("the months of the first year", () => {
	const months = childcareMonths({
		startDate: "2026-11-20",
		ageLimitDate: "2029-12-31",
		monthlyCents: 30_000,
		partMonth: "proRata",
	});

	it("starts at the start month and runs twelve months, across the year", () => {
		expect(months).toHaveLength(12);
		expect(months.map((month) => `${month.year}-${month.month}`)).toEqual([
			"2026-11", "2026-12", "2027-1", "2027-2", "2027-3", "2027-4",
			"2027-5", "2027-6", "2027-7", "2027-8", "2027-9", "2027-10",
		]);
		expect(months[0]).toMatchObject({ attendedDays: 11, partial: true, costCents: 11_000 });
		expect(months[1]).toMatchObject({ attendedDays: 31, partial: false, costCents: 30_000 });
		expect(months.slice(2).every((month) => month.costCents === 30_000)).toBe(true);
	});

	it("stops on the day before the third birthday, pro-rating that month", () => {
		const [january] = childcareMonths({
			startDate: "2026-01-01",
			ageLimitDate: "2026-01-10",
			monthlyCents: 31_000,
			partMonth: "proRata",
		});

		expect(january).toMatchObject({ attendedDays: 9, daysInMonth: 31, partial: true, costCents: 9_000 });
	});

	it("charges nothing in the month of a birthday that falls on the 1st, and the month before it whole", () => {
		const counts = childcareMonths({
			startDate: "2026-01-01",
			ageLimitDate: "2026-03-01",
			monthlyCents: 31_000,
			partMonth: "proRata",
		});

		expect(counts[1]).toMatchObject({ month: 2, attendedDays: 28, partial: false, costCents: 31_000 });
		expect(counts[2]).toMatchObject({ month: 3, attendedDays: 0, costCents: 0 });
	});

	it("charges nothing in a month that begins after the age limit", () => {
		const after = childcareMonths({
			startDate: "2026-01-01",
			ageLimitDate: "2025-12-31",
			monthlyCents: 30_000,
			partMonth: "proRata",
		});

		expect(after.every((month) => month.costCents === 0 && month.attendedDays === 0)).toBe(true);
	});

	it("rounds each month to the cent", () => {
		const [february] = childcareMonths({
			startDate: "2026-02-16",
			ageLimitDate: "2029-12-31",
			monthlyCents: 45_000,
			partMonth: "proRata",
		});

		// 13 of February's 28 days on 450,00 €: 208,9285…, rounded to 208,93.
		expect(february.costCents).toBe(20_893);
	});
});

describe("what it refuses", () => {
	it("asks for a positive monthly cost", () => {
		expect(validateChildcare({ ...base, quote: 0 })).toMatchObject({ quote: "tooSmall" });
		expect(validateChildcare({ ...base, quote: -1 })).toMatchObject({ quote: "tooSmall" });
		expect(validateChildcare({ ...base, quote: Number.NaN })).toMatchObject({ quote: "required" });
		expect(validateChildcare({ ...base, quote: CHILDCARE_INPUT_LIMITS.quote + 1 })).toMatchObject({
			quote: "tooLarge",
		});
	});

	it("asks for a household of at least one person, in whole people", () => {
		expect(validateChildcare({ ...base, householdSize: 0 })).toMatchObject({ householdSize: "tooSmall" });
		expect(validateChildcare({ ...base, householdSize: 2.5 })).toMatchObject({ householdSize: "whole" });
		expect(validateChildcare({ ...base, householdSize: Number.NaN })).toMatchObject({ householdSize: "required" });
		expect(validateChildcare({ ...base, householdSize: 99 })).toMatchObject({ householdSize: "tooLarge" });
	});

	it("asks for an income that is not negative", () => {
		expect(validateChildcare({ ...base, income: -1 })).toMatchObject({ income: "tooSmall" });
		expect(validateChildcare({ ...base, income: Number.NaN })).toMatchObject({ income: "required" });
		expect(validateChildcare({ ...base, income: 100_000 })).toMatchObject({ income: "tooLarge" });
	});

	it("refuses a negative housing cost and a huge one", () => {
		expect(validateChildcare({ ...base, housing: -1 })).toMatchObject({ housing: "tooSmall" });
		expect(validateChildcare({ ...base, housing: 9_000 })).toMatchObject({ housing: "tooLarge" });
	});

	it("asks for dates it can read", () => {
		expect(validateChildcare({ ...base, birthDate: "" })).toMatchObject({ birthDate: "required" });
		expect(validateChildcare({ ...base, birthDate: "2024-13-01" })).toMatchObject({ birthDate: "invalidDate" });
		expect(validateChildcare({ ...base, startDate: "16-02-2026" })).toMatchObject({ startDate: "invalidDate" });
	});

	it("keeps the start inside the years its tables cover", () => {
		expect(validateChildcare({ ...base, startDate: "2028-01-01" })).toMatchObject({ startDate: "outOfYear" });
		expect(validateChildcare({ ...base, startDate: "2025-12-31" })).toMatchObject({ startDate: "outOfYear" });
		expect(validateChildcare({ ...base, startDate: "2026-12-31", birthDate: "2025-01-01" })).toEqual({});
		expect(validateChildcare({ ...base, startDate: "2027-01-01", birthDate: "2025-01-01" })).toEqual({});
	});

	it("takes the minimum wage of the year the child starts, on either side of the new year", () => {
		const on = (startDate: string) => {
			const calculation = computeChildcare({
				...base, birthDate: "2025-01-01", startDate, income: 4_000, householdSize: 4, housing: 2_000,
			});
			if (!calculation.ok) throw new Error("the household should calculate");
			return calculation.result;
		};
		expect(on("2026-12-31")).toMatchObject({ deductibleCents: 92_000, rcCents: 77_000, escalao: 4 });
		expect(on("2027-01-01")).toMatchObject({ deductibleCents: 97_000, rcCents: 75_750, escalao: 4 });
		// 470 euros a head: above half of 920 and below half of 970.
		const head = { ...base, birthDate: "2025-01-01", income: 470, householdSize: 1, housing: 0 };
		const december = computeChildcare({ ...head, startDate: "2026-12-31" });
		const january = computeChildcare({ ...head, startDate: "2027-01-01" });
		expect(december.ok && december.result.escalao).toBe(3);
		expect(january.ok && january.result.escalao).toBe(2);
	});

	it("starts the creche on or after the birth", () => {
		expect(validateChildcare({ ...base, birthDate: "2026-03-01", startDate: "2026-02-16" })).toMatchObject({
			startDate: "beforeBirth",
		});
	});

	it("stops at the age the creche takes children to", () => {
		expect(validateChildcare({ ...base, birthDate: "2023-02-16", startDate: "2026-02-16" })).toMatchObject({
			startDate: "tooOld",
		});
	});

	it("holds the dates it reads as UTC days", () => {
		expect(parseIsoDay("2026-02-16")?.toISOString()).toBe("2026-02-16T00:00:00.000Z");
		expect(parseIsoDay("2026-02-30")).toBeNull();
		expect(parseIsoDay("2026-2-6")).toBeNull();
	});
});
