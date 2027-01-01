import { describe, expect, it } from "vitest";
import {
	EARLIEST_LAST_UPDATE_YEAR,
	RENT_PAYMENTS_PER_YEAR,
	RENT_UPDATE_COEFFICIENTS,
	RENT_UPDATE_EXAMPLE,
	RENT_UPDATE_INPUT_LIMITS,
	RENT_UPDATE_LIMITS_2026,
	SUPPORTED_RENT_UPDATE_YEARS,
	computeRentUpdate,
	findRentUpdateCoefficient,
	roundUpCents,
	validateRentUpdate,
} from "./rentUpdate";

const base = { ...RENT_UPDATE_EXAMPLE, pre1990: false, vpt: 0 };

describe("rent update coefficients", () => {
	it("publishes one coefficient for every year from 1986, the oldest free-housing figure", () => {
		const years = RENT_UPDATE_COEFFICIENTS.map((entry) => entry.year);

		expect(Math.min(...years)).toBe(1986);
		expect(Math.max(...years)).toBe(2027);
		expect(new Set(years).size).toBe(years.length);
		expect(years).toEqual([...years].sort((a, b) => b - a));
		expect(SUPPORTED_RENT_UPDATE_YEARS).toEqual(years);
	});

	it.each(RENT_UPDATE_COEFFICIENTS)("states the act that set the $year coefficient", ({ year, act }) => {
		expect(year).toBeGreaterThanOrEqual(1986);
		expect(act.trim()).not.toBe("");
		expect(act).toMatch(/^(Aviso|Portaria|Lei)/);
	});

	it("keeps the figures the portal da habitação publishes", () => {
		const byYear = Object.fromEntries(RENT_UPDATE_COEFFICIENTS.map((entry) => [entry.year, entry.rateBp]));

		expect(byYear[2027]).toBe(256);
		expect(byYear[2026]).toBe(224);
		expect(byYear[2025]).toBe(216);
		expect(byYear[2024]).toBe(694);
		expect(byYear[2023]).toBe(200);
		expect(byYear[2022]).toBe(43);
		expect(byYear[2021]).toBe(-3);
		expect(byYear[2020]).toBe(51);
		expect(byYear[2019]).toBe(115);
		expect(byYear[2018]).toBe(112);
		expect(byYear[2017]).toBe(54);
		expect(byYear[2016]).toBe(16);
		expect(byYear[2015]).toBe(-31);
		expect(byYear[2014]).toBe(99);
		expect(byYear[2013]).toBe(336);
		expect(byYear[2012]).toBe(319);
		expect(byYear[2011]).toBe(30);
		expect(byYear[2010]).toBe(0);
		expect(byYear[2009]).toBe(280);
		expect(byYear[2008]).toBe(250);
		expect(byYear[2007]).toBe(310);
		expect(byYear[2006]).toBe(210);
		expect(byYear[2005]).toBe(250);
		expect(byYear[2004]).toBe(370);
		expect(byYear[2003]).toBe(360);
		expect(byYear[2002]).toBe(430);
		expect(byYear[2001]).toBe(280);
		expect(byYear[2000]).toBe(280);
		expect(byYear[1999]).toBe(230);
		expect(byYear[1998]).toBe(230);
		expect(byYear[1997]).toBe(270);
		expect(byYear[1996]).toBe(370);
		expect(byYear[1995]).toBe(450);
		expect(byYear[1994]).toBe(675);
		expect(byYear[1993]).toBe(800);
		expect(byYear[1992]).toBe(1150);
		expect(byYear[1991]).toBe(1100);
		expect(byYear[1990]).toBe(1000);
		expect(byYear[1989]).toBe(730);
		expect(byYear[1988]).toBe(740);
		expect(byYear[1987]).toBe(850);
		expect(byYear[1986]).toBe(1300);
	});

	it("finds a year's coefficient and nothing outside the series", () => {
		expect(findRentUpdateCoefficient(2026)?.rateBp).toBe(224);
		expect(findRentUpdateCoefficient(1986)?.act).toContain("Portaria");
		expect(findRentUpdateCoefficient(1985)).toBeNull();
		expect(findRentUpdateCoefficient(2030)).toBeNull();
		expect(findRentUpdateCoefficient(Number.NaN)).toBeNull();
	});
});

describe("rounding to the cent", () => {
	it("rounds up to the next whole cent, as NRAU article 25 requires", () => {
		expect(roundUpCents(81_792, 1)).toBe(81_792);
		expect(roundUpCents(81_802.224, 1)).toBe(81_803);
		expect(roundUpCents(75_315.795, 1)).toBe(75_316);
	});

	it("rounds a fraction of whole cents up once and leaves an exact one alone", () => {
		expect(roundUpCents(96_000, 12)).toBe(8_000);
		expect(roundUpCents(96_001, 12)).toBe(8_001);
	});
});

describe("annual rent update", () => {
	it("works the 2026 example out in cents", () => {
		const calculation = computeRentUpdate({ ...RENT_UPDATE_EXAMPLE, year: 2026 });
		if (!calculation.ok) throw new Error("The example must be valid");

		const result = calculation.result;
		expect(result.year).toBe(2026);
		expect(result.applied.map((entry) => entry.act)).toEqual(["Aviso n.º 23174/2025/2"]);
		expect(result.changeBp).toBe(224);
		expect(result.multiplier).toBeCloseTo(1.0224, 10);
		expect(result.rentCents).toBe(80_000);
		expect(result.newRentCents).toBe(81_792);
		expect(result.increaseCents).toBe(1_792);
		expect(result.monthlyRentCents).toBe(81_792);
		expect(result.annualIncreaseCents).toBe(21_504);
		expect(result.annualCostCents).toBe(981_504);
		expect(result.withholding).toBeNull();
		expect(result.accumulation).toBeNull();
	});

	it("starts from 2027 and works that example out in cents", () => {
		const calculation = computeRentUpdate(RENT_UPDATE_EXAMPLE);
		if (!calculation.ok) throw new Error("The example must be valid");

		// 800 × 1,0256 (Aviso n.º 24199/2026/2).
		expect(calculation.result).toMatchObject({
			year: 2027,
			changeBp: 256,
			newRentCents: 82_048,
			increaseCents: 2_048,
			annualIncreaseCents: 24_576,
			annualCostCents: 984_576,
		});
		expect(calculation.result.applied.map((entry) => entry.act)).toEqual(["Aviso n.º 24199/2026/2"]);
	});

	it.each(RENT_UPDATE_COEFFICIENTS)("applies the $year coefficient to the rent", ({ year, rateBp }) => {
		const calculation = computeRentUpdate({ ...base, rent: 850.55, year });
		if (!calculation.ok) throw new Error(`${year} must be supported`);

		const expected = roundUpCents((85_055 * (10_000 + rateBp)) / 10_000, 1);
		expect(calculation.result.changeBp).toBe(rateBp);
		expect(calculation.result.newRentCents).toBe(expected);
		expect(calculation.result.increaseCents).toBe(expected - 85_055);
		expect(calculation.result.annualIncreaseCents).toBe((expected - 85_055) * 12);
		expect(calculation.result.annualCostCents).toBe(expected * 12);
	});

	it("gives the figures a rent of 850,55 euros comes to in four of the years", () => {
		// Worked by hand from the coefficients: the cents the page must print.
		const rents = { 2026: 86_961, 2015: 84_792, 1992: 94_837, 1986: 96_113 };

		for (const [year, newRentCents] of Object.entries(rents)) {
			const calculation = computeRentUpdate({ ...base, rent: 850.55, year: Number(year) });
			if (!calculation.ok) throw new Error(`${year} must be supported`);

			expect(calculation.result.newRentCents, year).toBe(newRentCents);
		}
	});

	it("rounds the new rent up, never down, and leaves an exact figure alone", () => {
		const exact = computeRentUpdate({ ...base, rent: 800, year: 2026 });
		const thirdDecimal = computeRentUpdate({ ...base, rent: 800.1, year: 2026 });
		if (!exact.ok || !thirdDecimal.ok) throw new Error("Both must be valid");

		expect(exact.result.newRentCents).toBe(81_792);
		expect(thirdDecimal.result.newRentCents).toBe(81_803);
	});

	it("lowers the rent when the coefficient is below 1", () => {
		const calculation = computeRentUpdate({ ...base, rent: 755.5, year: 2015 });
		if (!calculation.ok) throw new Error("2015 must be supported");

		expect(calculation.result.changeBp).toBe(-31);
		expect(calculation.result.newRentCents).toBe(75_316);
		expect(calculation.result.increaseCents).toBe(-234);
		expect(calculation.result.annualIncreaseCents).toBe(-2_808);
	});

	it("leaves the rent as it is in 2010, the year of a zero coefficient", () => {
		const calculation = computeRentUpdate({ ...base, rent: 600, year: 2010 });
		if (!calculation.ok) throw new Error("2010 must be supported");

		expect(calculation.result.newRentCents).toBe(60_000);
		expect(calculation.result.increaseCents).toBe(0);
		expect(calculation.result.annualIncreaseCents).toBe(0);
	});

	it("applies the oldest coefficient in the series", () => {
		const calculation = computeRentUpdate({ ...base, rent: 100, year: 1986 });
		if (!calculation.ok) throw new Error("1986 must be supported");

		expect(calculation.result.newRentCents).toBe(11_300);
	});

	it("reports no old-rent figure without a pre-1990 lease and a property value", () => {
		const calculation = computeRentUpdate(base);
		if (!calculation.ok) throw new Error("The example must be valid");

		expect(calculation.result.oldRent).toBeNull();
	});
});

describe("rent periodicity", () => {
	it.each(Object.entries(RENT_PAYMENTS_PER_YEAR))("counts the payments of a %s rent", (periodicity, payments) => {
		const calculation = computeRentUpdate({
			...base,
			rent: 800,
			year: 2010,
			periodicity: periodicity as keyof typeof RENT_PAYMENTS_PER_YEAR,
		});
		if (!calculation.ok) throw new Error("2010 must be supported");

		expect(calculation.result.paymentsPerYear).toBe(payments);
		expect(calculation.result.annualCostCents).toBe(80_000 * payments);
	});

	it("keeps a quarterly rent quarterly and gives its monthly and yearly figures", () => {
		const calculation = computeRentUpdate({ ...base, rent: 800, year: 2026, periodicity: "quarterly" });
		if (!calculation.ok) throw new Error("2026 must be supported");

		expect(calculation.result.newRentCents).toBe(81_792);
		expect(calculation.result.monthlyRentCents).toBe(27_264);
		expect(calculation.result.annualCostCents).toBe(327_168);
		expect(calculation.result.annualIncreaseCents).toBe(7_168);
	});

	it("takes an annual rent to the same monthly figure the monthly rent gives", () => {
		const monthly = computeRentUpdate({ ...base, rent: 800, year: 2026 });
		const annual = computeRentUpdate({ ...base, rent: 9_600, year: 2026, periodicity: "annual" });
		if (!monthly.ok || !annual.ok) throw new Error("2026 must be supported");

		expect(annual.result.newRentCents).toBe(981_504);
		expect(annual.result.monthlyRentCents).toBe(monthly.result.monthlyRentCents);
	});
});

describe("catching up on years without an update", () => {
	it("multiplies the coefficients of every year since the last update", () => {
		const calculation = computeRentUpdate({ ...base, rent: 800, year: 2026, mode: "accumulated", lastUpdateYear: 2023 });
		if (!calculation.ok) throw new Error("The years must be supported");

		expect(calculation.result.applied.map((entry) => entry.year)).toEqual([2024, 2025, 2026]);
		expect(calculation.result.newRentCents).toBe(89_358);
		expect(calculation.result.changeBp).toBe(1_170);
		expect(calculation.result.accumulation).toEqual({ fromYear: 2024, years: 3, overThreeYears: false });
	});

	it("rounds the catch-up once at the end, so the rent is the legal one", () => {
		// Rounding each year up would quote 91 210 and 97 295 cents, two and three cents over what
		// NRAU article 25 allows on the product: the figures below are the single round-up's.
		const fourYears = computeRentUpdate({
			...base,
			rent: 800.55,
			year: 2026,
			mode: "accumulated",
			lastUpdateYear: 2022,
		});
		const sixYears = computeRentUpdate({
			...base,
			rent: 850.55,
			year: 2026,
			mode: "accumulated",
			lastUpdateYear: 2020,
		});
		if (!fourYears.ok || !sixYears.ok) throw new Error("The years must be supported");

		expect(fourYears.result.newRentCents).toBe(91_208);
		expect(sixYears.result.newRentCents).toBe(97_292);
	});

	it("prints a multiplier that reproduces the new rent to the cent", () => {
		const cases = [
			{ rent: 800, lastUpdateYear: 2023, newRentCents: 89_358 },
			{ rent: 850.55, lastUpdateYear: 2020, newRentCents: 97_292 },
			{ rent: 450, lastUpdateYear: 2015, newRentCents: 53_289 },
			{ rent: 233.33, lastUpdateYear: EARLIEST_LAST_UPDATE_YEAR, newRentCents: 103_481 },
		];

		for (const { rent, lastUpdateYear, newRentCents } of cases) {
			const calculation = computeRentUpdate({ ...base, rent, year: 2026, mode: "accumulated", lastUpdateYear });
			if (!calculation.ok) throw new Error("The years must be supported");

			expect(calculation.result.newRentCents).toBe(newRentCents);
			expect(calculation.result.multiplier).toBeGreaterThan(1);
			// The six decimals the page prints, times the rent, land on that rent.
			expect(Math.abs(Math.round(rent * 100) * calculation.result.multiplier - newRentCents)).toBeLessThan(1);
		}
	});

	it("counts three years from the first coefficient it applies, not from the last update", () => {
		// Last update 2022: 2023, 2024, 2025 and 2026 are within the three years the Civil Code allows.
		const three = computeRentUpdate({ ...base, rent: 800, year: 2026, mode: "accumulated", lastUpdateYear: 2022 });
		const four = computeRentUpdate({ ...base, rent: 800, year: 2026, mode: "accumulated", lastUpdateYear: 2021 });
		if (!three.ok || !four.ok) throw new Error("The years must be supported");

		expect(three.result.accumulation).toEqual({ fromYear: 2023, years: 4, overThreeYears: false });
		expect(four.result.accumulation).toEqual({ fromYear: 2022, years: 5, overThreeYears: true });
	});

	it("flags a catch-up longer than the three years the Civil Code allows", () => {
		const calculation = computeRentUpdate({ ...base, rent: 800, year: 2026, mode: "accumulated", lastUpdateYear: 2020 });
		if (!calculation.ok) throw new Error("The years must be supported");

		expect(calculation.result.applied).toHaveLength(6);
		expect(calculation.result.accumulation).toEqual({ fromYear: 2021, years: 6, overThreeYears: true });
	});

	it("applies the whole series when the rent was never updated", () => {
		const calculation = computeRentUpdate({
			...base,
			rent: 100,
			year: 2026,
			mode: "accumulated",
			lastUpdateYear: EARLIEST_LAST_UPDATE_YEAR,
		});
		if (!calculation.ok) throw new Error("The years must be supported");

		// 1986 to 2026: every year of the series up to the update.
		expect(calculation.result.applied).toHaveLength(SUPPORTED_RENT_UPDATE_YEARS.length - 1);
	});

	it("needs a last update before the year it updates to", () => {
		expect(validateRentUpdate({ ...base, year: 2026, mode: "accumulated", lastUpdateYear: 2026 })).toEqual({
			lastUpdateYear: "notBefore",
		});
		expect(computeRentUpdate({ ...base, year: 2026, mode: "accumulated", lastUpdateYear: 2026 }).ok).toBe(false);
	});
});

describe("the tenant's withholding", () => {
	it("withholds nothing when the landlord is an individual", () => {
		const calculation = computeRentUpdate({ ...base, rent: 800, year: 2026, tenant: "individual" });
		if (!calculation.ok) throw new Error("2026 must be supported");

		expect(calculation.result.withholding).toBeNull();
	});

	it("withholds the general 25% from a company's rent", () => {
		const calculation = computeRentUpdate({ ...base, rent: 800, year: 2026, tenant: "company" });
		if (!calculation.ok) throw new Error("2026 must be supported");

		expect(calculation.result.withholding).toEqual({
			rateBp: 2_500,
			chosenRateBp: 2_500,
			aboveModerateLimit: false,
			moderateRateRevoked: false,
			monthlyRentCents: 81_792,
			moderateLimitCents: 230_000,
			dispensed: false,
			rateAmountCents: 20_448,
			amountCents: 20_448,
			netCents: 61_344,
		});
	});

	it("withholds 10% on a moderate rent and 25% once the rent passes the ceiling", () => {
		const moderate = computeRentUpdate({ ...base, rent: 800, year: 2026, tenant: "companyModerate" });
		const above = computeRentUpdate({ ...base, rent: 3_000, year: 2010, tenant: "companyModerate" });
		if (!moderate.ok || !above.ok) throw new Error("Both must be valid");

		expect(moderate.result.withholding?.rateBp).toBe(1_000);
		expect(moderate.result.withholding?.amountCents).toBe(8_179);
		expect(moderate.result.withholding?.aboveModerateLimit).toBe(false);

		expect(above.result.newRentCents).toBe(300_000);
		expect(above.result.withholding?.chosenRateBp).toBe(1_000);
		expect(above.result.withholding?.rateBp).toBe(2_500);
		expect(above.result.withholding?.aboveModerateLimit).toBe(true);
		expect(above.result.withholding?.amountCents).toBe(75_000);
	});

	it("drops the 10% rate from 2027, when Lei n.º 71-D/2026 art. 106.º n.º 1 revokes it", () => {
		const last = computeRentUpdate({ ...base, rent: 800, year: 2026, tenant: "companyModerate" });
		const first = computeRentUpdate({ ...base, rent: 800, year: 2027, tenant: "companyModerate" });
		const general = computeRentUpdate({ ...base, rent: 800, year: 2027, tenant: "company" });
		const high = computeRentUpdate({ ...base, rent: 3_000, year: 2027, tenant: "companyModerate" });
		if (!last.ok || !first.ok || !general.ok || !high.ok) throw new Error("All must be valid");

		expect(last.result.withholding).toMatchObject({ rateBp: 1_000, moderateRateRevoked: false });
		// 25% of 820,48.
		expect(first.result.withholding).toMatchObject({
			rateBp: 2_500,
			moderateRateRevoked: true,
			aboveModerateLimit: false,
			amountCents: 20_512,
			netCents: 61_536,
		});
		expect(general.result.withholding).toEqual({ ...first.result.withholding, moderateRateRevoked: false });
		// There is no 10% left to lose, so the ceiling is not what sets the rate.
		expect(high.result.withholding).toMatchObject({ rateBp: 2_500, moderateRateRevoked: true, aboveModerateLimit: false });
	});

	it("compares the ceiling with the monthly rent, whatever the periodicity", () => {
		// 6 000 euros a quarter is 2 000 a month: still a moderate rent.
		const calculation = computeRentUpdate({
			...base,
			rent: 6_000,
			year: 2010,
			periodicity: "quarterly",
			tenant: "companyModerate",
		});
		if (!calculation.ok) throw new Error("2010 must be supported");

		expect(calculation.result.withholding?.monthlyRentCents).toBe(200_000);
		expect(calculation.result.withholding?.aboveModerateLimit).toBe(false);
	});

	it("keeps the 10% rate when an annual rent only looks higher once rounded", () => {
		// 27 600,05 euros a year is 2 300,004 a month: over the ceiling, though the rounded monthly
		// figure the result also prints is 2 300,00.
		const calculation = computeRentUpdate({
			...base,
			rent: 27_600.05,
			year: 2010,
			periodicity: "annual",
			tenant: "companyModerate",
		});
		if (!calculation.ok) throw new Error("2010 must be supported");

		expect(calculation.result.withholding?.monthlyRentCents).toBe(230_000);
		expect(calculation.result.withholding?.aboveModerateLimit).toBe(true);
		expect(calculation.result.withholding?.rateBp).toBe(2_500);
	});

	it("withholds nothing when each retention would be under 25 euros", () => {
		// CIRS art. 101.º-B n.º 1, alínea d): under 25 euros of retention there is none.
		const under = computeRentUpdate({ ...base, rent: 99.96, year: 2010, tenant: "company" });
		const at = computeRentUpdate({ ...base, rent: 100, year: 2010, tenant: "company" });
		const underModerate = computeRentUpdate({ ...base, rent: 249.9, year: 2010, tenant: "companyModerate" });
		const atModerate = computeRentUpdate({ ...base, rent: 250, year: 2010, tenant: "companyModerate" });

		for (const calculation of [under, at, underModerate, atModerate]) {
			if (!calculation.ok) throw new Error("2010 must be supported");
		}
		if (!under.ok || !at.ok || !underModerate.ok || !atModerate.ok) throw new Error("unreachable");

		expect(under.result.withholding).toMatchObject({
			dispensed: true,
			rateAmountCents: 2_499,
			amountCents: 0,
			netCents: 9_996,
		});
		expect(at.result.withholding).toMatchObject({
			dispensed: false,
			rateAmountCents: 2_500,
			amountCents: 2_500,
			netCents: 7_500,
		});
		expect(underModerate.result.withholding).toMatchObject({
			dispensed: true,
			rateAmountCents: 2_499,
			amountCents: 0,
			netCents: 24_990,
		});
		expect(atModerate.result.withholding).toMatchObject({
			dispensed: false,
			rateAmountCents: 2_500,
			amountCents: 2_500,
			netCents: 22_500,
		});
	});

	it("sets the 10% ceiling at 2,5 times the 2026 minimum wage", () => {
		expect(RENT_UPDATE_LIMITS_2026.moderateRentLimitCents).toBe(RENT_UPDATE_LIMITS_2026.rmmgCents * 2.5);
	});
});

describe("the old rent of a pre-1990 lease", () => {
	it("compares the rent in force with 1/15 of the property's value over 12 months", () => {
		const calculation = computeRentUpdate({ ...base, rent: 800, year: 2026, pre1990: true, vpt: 150_000 });
		if (!calculation.ok) throw new Error("The example must be valid");

		expect(calculation.result.oldRent).toEqual({
			vptCents: 15_000_000,
			referenceCents: 83_334,
			rentInForceCents: 80_000,
			belowReference: true,
			compensationCents: 3_334,
		});
	});

	it("keeps the compensation when the new rent alone would pass the reference", () => {
		// 820 euros this year comes to 838,37, over the 833,34 reference, but what Decreto-Lei
		// n.º 132/2023 measures is the rent in force, which is still under it.
		const calculation = computeRentUpdate({ ...base, rent: 820, year: 2026, pre1990: true, vpt: 150_000 });
		if (!calculation.ok) throw new Error("The example must be valid");

		expect(calculation.result.newRentCents).toBe(83_837);
		expect(calculation.result.oldRent?.belowReference).toBe(true);
		expect(calculation.result.oldRent?.compensationCents).toBe(1_334);
	});

	it("finds the rent in force above the 1/15 reference when it is high", () => {
		const calculation = computeRentUpdate({ ...base, rent: 2_000, year: 2026, pre1990: true, vpt: 150_000 });
		if (!calculation.ok) throw new Error("The example must be valid");

		expect(calculation.result.oldRent?.referenceCents).toBe(83_334);
		expect(calculation.result.oldRent?.belowReference).toBe(false);
		expect(calculation.result.oldRent?.compensationCents).toBe(0);
	});

	it("gives the rent in force a month, whatever the periodicity", () => {
		const quarterly = computeRentUpdate({
			...base,
			rent: 2_400,
			year: 2026,
			periodicity: "quarterly",
			pre1990: true,
			vpt: 150_000,
		});
		if (!quarterly.ok) throw new Error("The example must be valid");

		expect(quarterly.result.oldRent?.rentInForceCents).toBe(80_000);
		expect(quarterly.result.oldRent?.compensationCents).toBe(3_334);
	});

	it("leaves the old-rent figures out unless the lease dates from before 1990", () => {
		const calculation = computeRentUpdate({ ...base, rent: 800, year: 2026, pre1990: false, vpt: 150_000 });
		if (!calculation.ok) throw new Error("The example must be valid");

		expect(calculation.result.oldRent).toBeNull();
	});
});

describe("input checks", () => {
	it("takes the example unchanged", () => {
		expect(validateRentUpdate(RENT_UPDATE_EXAMPLE)).toEqual({});
	});

	it("asks for a rent, and rejects a zero or negative one", () => {
		expect(validateRentUpdate({ ...base, rent: Number.NaN })).toEqual({ rent: "required" });
		expect(validateRentUpdate({ ...base, rent: 0 })).toEqual({ rent: "tooSmall" });
		expect(validateRentUpdate({ ...base, rent: -800 })).toEqual({ rent: "tooSmall" });
	});

	it("keeps the rent under the calculator's ceiling", () => {
		expect(validateRentUpdate({ ...base, rent: RENT_UPDATE_INPUT_LIMITS.rent + 1 })).toEqual({ rent: "tooLarge" });
		expect(validateRentUpdate({ ...base, rent: RENT_UPDATE_INPUT_LIMITS.rent })).toEqual({});
	});

	it("takes only the years the series covers", () => {
		expect(validateRentUpdate({ ...base, year: 2026 })).toEqual({});
		expect(validateRentUpdate({ ...base, year: 1985 })).toEqual({ year: "unknownYear" });
		expect(validateRentUpdate({ ...base, year: 2030 })).toEqual({ year: "unknownYear" });
		expect(validateRentUpdate({ ...base, year: Number.NaN })).toEqual({ year: "unknownYear" });
	});

	it("lets the property value stay empty at zero and reads it only for a pre-1990 lease", () => {
		expect(validateRentUpdate({ ...base, pre1990: true, vpt: 0 })).toEqual({});
		expect(validateRentUpdate({ ...base, pre1990: true, vpt: -1 })).toEqual({ vpt: "tooSmall" });
		expect(validateRentUpdate({ ...base, pre1990: true, vpt: Number.NaN })).toEqual({ vpt: "tooSmall" });
		expect(validateRentUpdate({ ...base, pre1990: true, vpt: RENT_UPDATE_INPUT_LIMITS.vpt + 1 })).toEqual({
			vpt: "tooLarge",
		});
		// The field is not on screen for a newer lease, so a stale value is not an error.
		expect(validateRentUpdate({ ...base, pre1990: false, vpt: -1 })).toEqual({});
	});

	it("does not compute with an invalid rent or year", () => {
		expect(computeRentUpdate({ ...base, rent: 0 }).ok).toBe(false);
		expect(computeRentUpdate({ ...base, year: 1985 }).ok).toBe(false);
	});

	it("keeps every amount a whole number of cents", () => {
		const calculation = computeRentUpdate({ ...RENT_UPDATE_EXAMPLE, rent: 1234.57 });
		if (!calculation.ok) throw new Error("The example must be valid");

		for (const cents of [
			calculation.result.rentCents,
			calculation.result.newRentCents,
			calculation.result.increaseCents,
			calculation.result.monthlyRentCents,
			calculation.result.annualIncreaseCents,
			calculation.result.annualCostCents,
			calculation.result.oldRent?.referenceCents,
			calculation.result.oldRent?.compensationCents,
		]) {
			expect(Number.isInteger(cents)).toBe(true);
		}
	});
});
