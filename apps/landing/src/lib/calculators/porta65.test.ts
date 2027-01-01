import { describe, expect, it } from "vitest";
import {
	PORTA65_REFERENCE_RENTS,
	PORTA65_REFERENCE_RENTS_SOURCE,
	PORTA65_REFERENCE_TYPOLOGIES,
} from "./data/porta65ReferenceRents";
import {
	PORTA65_EXAMPLE,
	PORTA65_LIMITS,
	PORTA65_SUPPORT_BANDS,
	classifyHousehold,
	computePorta65,
	municipalReferenceRentCents,
	validatePorta65,
} from "./porta65";
import { RMMG_CENTS } from "./data/minimumWage";

const base = { ...PORTA65_EXAMPLE, year: 2026 as const };

/** A single applicant whose figures make each score criterion land where the test wants it. */
const single = (overrides: Partial<typeof PORTA65_EXAMPLE> = {}) => ({
	...base,
	applicantAge: 28,
	otherAges: [],
	monthlyIncome: 1000,
	municipality: "Abrantes",
	typology: 2,
	rent: 200,
	manualReferenceRent: 0,
	...overrides,
});

describe("municipal reference rents", () => {
	it("publishes the official 2026 table, 308 municipalities, alphabetical and unique", () => {
		const names = PORTA65_REFERENCE_RENTS.map((row) => row.municipality);
		expect(names).toHaveLength(308);
		expect(new Set(names).size).toBe(names.length);
		expect([...names].sort((a, b) => a.localeCompare(b, "pt"))).toEqual(names);
		expect(PORTA65_REFERENCE_RENTS_SOURCE.year).toBe(2026);
		expect(PORTA65_REFERENCE_RENTS_SOURCE.readOn).toMatch(/^\d{4}-\d{2}-\d{2}$/);
		// The RSAA limits of Portaria n.º 454/2026/1: in force on 14 October, from 1 September.
		expect(PORTA65_REFERENCE_RENTS_SOURCE.inForceOn).toBe("2026-10-14");
		expect(PORTA65_REFERENCE_RENTS_SOURCE.effectsFrom).toBe("2026-09-01");
		for (const row of PORTA65_REFERENCE_RENTS) {
			expect([50, 75, 100, 150], row.municipality).toContain(row.aboveFiveStepEuros);
		}
	});

	it("spells every municipality out, the two alike names included", () => {
		const names = PORTA65_REFERENCE_RENTS.map((row) => row.municipality);

		// The portaria prints these six in full; a truncated table would not find them.
		for (const name of [
			"Figueira de Castelo Rodrigo",
			"Santa Marta de Penaguião",
			"São Brás de Alportel",
			"São João da Madeira",
			"São João da Pesqueira",
			"São Pedro do Sul",
		]) {
			expect(names, name).toContain(name);
		}
		// Calheta and Lagoa exist twice: the Azores and Madeira ones carry their region.
		for (const name of ["Calheta (R.A.A.)", "Calheta (R.A.M.)", "Lagoa", "Lagoa (R.A.A.)"]) {
			expect(names, name).toContain(name);
		}
		// Nothing abbreviated or cut short reaches the picker.
		for (const name of names) {
			expect(name, name).not.toMatch(/(?:^|\s)S\.|\sDe$|\sDa$|\sDo$/);
		}
	});

	it("keeps every row a ceiling that never falls as the typology grows", () => {
		for (const { municipality, rents } of PORTA65_REFERENCE_RENTS) {
			expect(rents, municipality).toHaveLength(PORTA65_REFERENCE_TYPOLOGIES.length);
			for (const rent of rents) expect(rent, municipality).toBeGreaterThan(0);
			for (let index = 1; index < rents.length; index += 1) {
				expect(rents[index], `${municipality} T${index}`).toBeGreaterThanOrEqual(rents[index - 1]);
			}
		}
	});

	it("keeps the figures the portaria prints", () => {
		expect(municipalReferenceRentCents(2026, "Lisboa", 2)).toBe(1_309_00);
		expect(municipalReferenceRentCents(2026, "Porto", 2)).toBe(1_118_00);
		expect(municipalReferenceRentCents(2026, "Abrantes", 2)).toBe(442_00);
		expect(municipalReferenceRentCents(2026, "Faro", 2)).toBe(745_00);
		expect(municipalReferenceRentCents(2026, "Ponta Delgada", 2)).toBe(603_00);
		expect(municipalReferenceRentCents(2026, "Não Existe", 2)).toBeNull();
	});

	it("raises the 2026 table by the rent update coefficient in 2027", () => {
		expect(municipalReferenceRentCents(2027, "Lisboa", 2)).toBe(1_342_51); // 1 309 x 1,0256 = 1 342,5104
		expect(municipalReferenceRentCents(2027, "Abrantes", 2)).toBe(453_32); // 442 x 1,0256 = 453,3152
		expect(municipalReferenceRentCents(2027, "Lisboa", 6)).toBe(2_272_73); // (2 066 + 150) x 1,0256 = 2 272,7296
		expect(municipalReferenceRentCents(2027, "Não Existe", 2)).toBeNull();
	});

	it("gives T6 the increment the portaria prints above T5", () => {
		// Lisboa: T5 2 066 plus 150 per bedroom above five; Porto 1 715 plus 100; Abrantes 698 plus 50.
		expect(municipalReferenceRentCents(2026, "Lisboa", 6)).toBe((2066 + 150) * 100);
		expect(municipalReferenceRentCents(2026, "Porto", 6)).toBe((1715 + 100) * 100);
		expect(municipalReferenceRentCents(2026, "Abrantes", 6)).toBe((698 + 50) * 100);
		expect(municipalReferenceRentCents(2026, "Lisboa", 7)).toBeNull();
	});
});

describe("household", () => {
	it("counts the young applicants, their dependents and the adults the program leaves out", () => {
		expect(classifyHousehold(28, [26, 4, 2])).toMatchObject({
			youngCandidates: 2,
			dependents: 2,
			otherAdults: 0,
			members: 4,
		});
		expect(classifyHousehold(30, [])).toMatchObject({ youngCandidates: 1, dependents: 0, otherAdults: 0, members: 1 });
		expect(classifyHousehold(30, [41])).toMatchObject({ youngCandidates: 1, dependents: 0, otherAdults: 1, members: 2 });
	});

	it.each([
		// One young person alone: A = 1, and 30 points.
		[28, [], 1, 30],
		// A couple: A = 1 + 0,7.
		[28, [27], 1.7, 51],
		// Two adults and one child.
		[28, [27, 5], 1.95, 58.5],
		// Six people reach neither the cap nor the table's last typology.
		[28, [27, 6, 4, 2, 1], 2.7, 81],
	] as const)("scores the household %# as A = %s and %s points", (applicantAge, otherAges, scale, points) => {
		const calculation = computePorta65(single({ applicantAge, otherAges }));

		expect(calculation.ok).toBe(true);
		if (!calculation.ok) return;
		expect(calculation.result.scale).toBeCloseTo(scale, 10);
		expect(calculation.result.score.householdPoints).toBeCloseTo(points, 10);
	});

	it("leaves the single-parent 0,25 out of the scale and keeps it in the score", () => {
		// One adult and a child: art. 5.º n.º 3 gives a scale of 1 + 0,25 = 1,25; Quadro V's
		// criterion A adds its own 0,25, so 1,5 points of A, at 30 points each.
		const calculation = computePorta65(single({ applicantAge: 30, otherAges: [3] }));

		expect(calculation.ok).toBe(true);
		if (!calculation.ok) return;
		expect(calculation.result.scale).toBeCloseTo(1.25, 10);
		expect(calculation.result.score.householdPoints).toBeCloseTo(45, 10);
	});
});

describe("conditions", () => {
	it.each([
		[17, [], "unmet"],
		[18, [], "met"],
		[35, [], "met"],
		[36, [], "unmet"],
		// One half of a couple may be up to 37.
		[37, [30], "met"],
		[36, [34], "met"],
		[38, [30], "unmet"],
		// The tolerance is a couple's, not a shared flat's.
		[36, [30, 29], "unmet"],
		[35, [35, 35], "met"],
	] as const)("checks the age window for an applicant of %s with %s", (applicantAge, otherAges, status) => {
		const calculation = computePorta65(single({ applicantAge, otherAges }));
		expect(calculation.ok).toBe(true);
		if (!calculation.ok) return;
		expect(conditionStatus(calculation.result, "age")).toBe(status);
	});

	it("holds the rent to 60% of the gross monthly income, to the cent", () => {
		const atCap = computePorta65(single({ monthlyIncome: 1000, rent: 600 }));
		const overCap = computePorta65(single({ monthlyIncome: 1000, rent: 600.01 }));

		expect(atCap.ok && conditionStatus(atCap.result, "effortRate")).toBe("met");
		expect(atCap.ok && atCap.result.effortRateBp).toBe(6000);
		expect(overCap.ok && conditionStatus(overCap.result, "effortRate")).toBe("unmet");
		expect(overCap.ok && overCap.result.eligible).toBe(false);
	});

	it("holds the corrected income to four times the minimum wage, to the cent", () => {
		const limit = 4 * RMMG_CENTS[2026];
		expect(limit).toBe(3_680_00);

		const at = computePorta65(single({ monthlyIncome: 3680 }));
		const over = computePorta65(single({ monthlyIncome: 3680.01 }));

		expect(at.ok && at.result.correctedIncomeCents).toBe(limit);
		expect(at.ok && conditionStatus(at.result, "incomeRmmg")).toBe("met");
		expect(over.ok && conditionStatus(over.result, "incomeRmmg")).toBe("unmet");
	});

	it("holds the income to four times the reference rent of the municipality and typology", () => {
		// Abrantes T2 is 442 euros: four times it is 1 768.
		const at = computePorta65(single({ monthlyIncome: 1768, rent: 200 }));
		const over = computePorta65(single({ monthlyIncome: 1768.01, rent: 200 }));

		expect(at.ok && at.result.incomeLimitReferenceCents).toBe(1_768_00);
		expect(at.ok && conditionStatus(at.result, "incomeReference")).toBe("met");
		expect(over.ok && conditionStatus(over.result, "incomeReference")).toBe("unmet");
	});

	it("tests that ceiling on the income before the equivalence scale, as the article writes it", () => {
		// A couple: the scale is 1,7, so a 1 768,01 income corrects to 1 040,00 and passes the
		// minimum-wage ceiling while the uncorrected income is a cent over the reference one.
		const at = computePorta65(single({ otherAges: [27], monthlyIncome: 1768, rent: 200 }));
		const over = computePorta65(single({ otherAges: [27], monthlyIncome: 1768.01, rent: 200 }));

		expect(at.ok && at.result.scale).toBeCloseTo(1.7, 10);
		expect(at.ok && at.result.correctedIncomeCents).toBe(Math.round(176_800 / 1.7));
		expect(at.ok && conditionStatus(at.result, "incomeReference")).toBe("met");
		expect(over.ok && conditionStatus(over.result, "incomeRmmg")).toBe("met");
		expect(over.ok && conditionStatus(over.result, "incomeReference")).toBe("unmet");
		expect(over.ok && over.result.eligible).toBe(false);
	});

	it("keeps the typology to the one the household's size allows (Quadro III)", () => {
		const householdOfTwo = [27];
		const householdOfThree = [27, 5];

		expect(computePorta65(single({ otherAges: householdOfTwo, typology: 2 })).ok).toBe(true);
		const tooBig = computePorta65(single({ otherAges: householdOfTwo, typology: 3 }));
		const threeAllowed = computePorta65(single({ otherAges: householdOfThree, typology: 3 }));

		expect(tooBig.ok && conditionStatus(tooBig.result, "typology")).toBe("unmet");
		expect(tooBig.ok && tooBig.result.maxTypology).toBe(2);
		expect(threeAllowed.ok && conditionStatus(threeAllowed.result, "typology")).toBe("met");
	});

	it.each([
		[1, 2],
		[2, 2],
		[3, 3],
		[4, 4],
		[5, 5],
		[6, 6],
		[7, 6],
	] as const)("gives a household of %s the typology up to T%s", (members, maxTypology) => {
		const otherAges = Array.from({ length: members - 1 }, (_, index) => (index === 0 ? 27 : 4));
		const calculation = computePorta65(single({ otherAges }));

		expect(calculation.ok && calculation.result.maxTypology).toBe(maxTypology);
	});

	it("uses four times the 2027 minimum wage for an application made in 2027", () => {
		const application = { monthlyIncome: 3880, municipality: null, manualReferenceRent: 1000, rent: 900 };
		const december = computePorta65(single({ ...application, year: 2026 }));
		const january = computePorta65(single({ ...application, year: 2027 }));
		expect(december.ok && conditionStatus(december.result, "incomeRmmg")).toBe("unmet");
		expect(january.ok && conditionStatus(january.result, "incomeRmmg")).toBe("met");
		expect(january.ok && january.result.incomeLimitRmmgCents).toBe(3_880_00);
	});

	it("gives a household of six or more the T6 the table's increment pays for", () => {
		const otherAges = [27, 6, 4, 2, 1];
		const calculation = computePorta65(single({ otherAges, typology: 6 }));

		expect(calculation.ok).toBe(true);
		if (!calculation.ok) return;
		expect(calculation.result.maxTypology).toBe(6);
		expect(conditionStatus(calculation.result, "typology")).toBe("met");
		expect(calculation.result.referenceRentCents).toBe(municipalReferenceRentCents(2026, "Abrantes", 6));
	});

	it("warns, without failing, when the rent goes above the reference rent", () => {
		const calculation = computePorta65(single({ rent: 900, monthlyIncome: 1700 }));

		expect(calculation.ok).toBe(true);
		if (!calculation.ok) return;
		expect(conditionStatus(calculation.result, "rentReference")).toBe("warning");
		// The grant is a percentage of the reference rent, not of the rent.
		expect(calculation.result.subsidyBaseCents).toBe(municipalReferenceRentCents(2026, "Abrantes", 2));
		expect(calculation.result.eligible).toBe(true);
	});

	it("leaves the conditions this estimate cannot check for the visitor to confirm", () => {
		const calculation = computePorta65(single());

		expect(calculation.ok && conditionStatus(calculation.result, "otherHome")).toBe("check");
		expect(calculation.ok && conditionStatus(calculation.result, "landlord")).toBe("check");
		// A check is not a failure: the estimate is still made.
		expect(calculation.ok && calculation.result.eligible).toBe(true);
	});
});

describe("support", () => {
	it("takes the percentage from the score band and the reference rent for the base", () => {
		// One applicant, 30 + 30 + 30 points from the household, the income and the rent, and
		// (200 / 1 000) / 60% × 90 = 30 points from the effort rate: 120 points is band 1.
		const calculation = computePorta65(single({ monthlyIncome: 1000, rent: 200 }));

		expect(calculation.ok).toBe(true);
		if (!calculation.ok) return;
		expect(calculation.result.score.totalPoints).toBe(120);
		expect(calculation.result.band).toBe(1);
		expect(calculation.result.percentageBp).toBe(5000);
		expect(calculation.result.subsidyCents).toBe(100_00);
		expect(calculation.result.outOfPocketCents).toBe(100_00);
	});

	it.each([
		// One applicant, no dependents: 30 points each from the household, the income and the rent,
		// plus the effort rate's points, so the band starts at 90 points and the fourth case falls
		// to the third band through the income and the rent.
		["band 1, 120 points", { monthlyIncome: 1000, rent: 200 }, 1_200, 5_000],
		["band 2 just under the first band, 119.7 points", { monthlyIncome: 1000, rent: 198 }, 1_197, 4_000],
		// A rent of one euro is as low as the input goes, and still 90.2 points: the band starts at 90.
		["band 2 just above its floor, 90.2 points", { monthlyIncome: 1000, rent: 1 }, 902, 4_000],
		["band 3, 81.3 points", { monthlyIncome: 2000, rent: 550 }, 813, 3_000],
	] as const)("puts %s", (_name, overrides, totalTenths, percentageBp) => {
		const calculation = computePorta65(single(overrides));

		expect(calculation.ok).toBe(true);
		if (!calculation.ok) return;
		expect(calculation.result.score.totalTenths).toBe(totalTenths);
		expect(calculation.result.percentageBp).toBe(percentageBp);
	});

	it("stops the rent criterion at zero when the rent passes the reference rent", () => {
		const calculation = computePorta65(single({ rent: 1200, monthlyIncome: 4000 }));

		expect(calculation.ok && calculation.result.score.rentPoints).toBe(0);
	});

	it("pays nothing while a condition the program requires fails", () => {
		const calculation = computePorta65(single({ rent: 700 }));

		expect(calculation.ok).toBe(true);
		if (!calculation.ok) return;
		expect(conditionStatus(calculation.result, "effortRate")).toBe("unmet");
		expect(calculation.result.subsidyCents).toBeNull();
		expect(calculation.result.outOfPocketCents).toBe(700_00);
	});

	it("lists the support percentages of the three bands and the three periods", () => {
		expect(PORTA65_SUPPORT_BANDS.map((band) => band.minimumPointsTenths)).toEqual([1200, 900, 0]);
		expect(PORTA65_SUPPORT_BANDS.map((band) => band.percentagesBp[0])).toEqual([5000, 4000, 3000]);
		expect(PORTA65_SUPPORT_BANDS.every((band) => band.percentagesBp.length === 3)).toBe(true);
		expect(PORTA65_LIMITS.maxMonths).toBe(60);
	});

	it("uses the reference rent the visitor enters for a municipality the table does not have", () => {
		const calculation = computePorta65(
			single({ municipality: null, manualReferenceRent: 900, rent: 700, monthlyIncome: 2000 }),
		);

		expect(calculation.ok).toBe(true);
		if (!calculation.ok) return;
		expect(calculation.result.referenceSource).toBe("manual");
		expect(calculation.result.referenceRentCents).toBe(900_00);
		expect(calculation.result.subsidyBaseCents).toBe(700_00);
	});

	it("works through the example the page starts from", () => {
		const calculation = computePorta65(PORTA65_EXAMPLE);

		expect(calculation.ok).toBe(true);
		if (!calculation.ok) return;
		const { result } = calculation;
		expect(result.eligible).toBe(true);
		// 1 118 euros in the 2026 table, times 1,0256.
		expect(result.referenceRentCents).toBe(1_146_62);
		expect(result.scale).toBeCloseTo(1.95, 10);
		expect(result.correctedIncomeCents).toBe(Math.round(180_000 / 1.95));
		expect(result.effortRateBp).toBe(5000);
		expect(result.score.totalPoints).toBeCloseTo(176.4, 10);
		expect(result.band).toBe(1);
		expect(result.subsidyCents).toBe(450_00);
		expect(result.outOfPocketCents).toBe(450_00);
	});
});

describe("input", () => {
	it.each([
		[{ applicantAge: Number.NaN }, "applicantAge", "required"],
		[{ applicantAge: 0 }, "applicantAge", "tooSmall"],
		[{ applicantAge: 121 }, "applicantAge", "tooLarge"],
		[{ otherAges: [Number.NaN] }, "otherAges", "required"],
		[{ otherAges: [-1] }, "otherAges", "tooSmall"],
		[{ otherAges: [121] }, "otherAges", "tooLarge"],
		[{ monthlyIncome: Number.NaN }, "monthlyIncome", "required"],
		[{ monthlyIncome: -1 }, "monthlyIncome", "negative"],
		[{ monthlyIncome: 100_001 }, "monthlyIncome", "tooLarge"],
		[{ rent: Number.NaN }, "rent", "required"],
		[{ rent: -1 }, "rent", "negative"],
		// Nothing to support: the grant is a share of a rent that has to exist.
		[{ rent: 0 }, "rent", "rentRequired"],
		[{ rent: 0.001 }, "rent", "rentRequired"],
		[{ rent: 10_001 }, "rent", "tooLarge"],
		[{ typology: 7 }, "typology", "unknown"],
		[{ municipality: null, manualReferenceRent: 0 }, "manualReferenceRent", "required"],
		[{ municipality: "Não Existe" }, "municipality", "unknown"],
	] as const)("rejects %o on %s", (overrides, field, error) => {
		const input = single({ ...overrides });
		expect(validatePorta65(input)[field]).toBe(error);
		expect(computePorta65(input).ok).toBe(false);
	});

	it("accepts a household with no income to report while a rent is entered", () => {
		const calculation = computePorta65(single({ monthlyIncome: 0, rent: 200 }));

		expect(calculation.ok).toBe(true);
		if (!calculation.ok) return;
		expect(conditionStatus(calculation.result, "effortRate")).toBe("unmet");
		expect(calculation.result.subsidyCents).toBeNull();
		expect(calculation.result.outOfPocketCents).toBe(200_00);
	});

	it("keeps the 60% ceiling to the cent in euros, so a rent a cent over it fails", () => {
		const at = computePorta65(single({ monthlyIncome: 1200, rent: 720 }));
		const over = computePorta65(single({ monthlyIncome: 1200, rent: 720.01 }));

		expect(at.ok && at.result.effortLimitCents).toBe(720_00);
		expect(at.ok && conditionStatus(at.result, "effortRate")).toBe("met");
		expect(over.ok && over.result.effortLimitCents).toBe(720_00);
		expect(over.ok && conditionStatus(over.result, "effortRate")).toBe("unmet");
	});

	it("reads the reviewer's single-parent household through the scale of the article", () => {
		// 30 and a 3-year-old in Lisboa, 5 000 a month and a 1 000 rent: the scale is 1,25, so the
		// corrected income is 4 000, above the four minimum wages of 3 680, and there is no grant.
		const calculation = computePorta65({
			year: 2026,
			applicantAge: 30,
			otherAges: [3],
			monthlyIncome: 5000,
			municipality: "Lisboa",
			manualReferenceRent: 0,
			typology: 2,
			rent: 1000,
		});

		expect(calculation.ok).toBe(true);
		if (!calculation.ok) return;
		expect(calculation.result.scale).toBeCloseTo(1.25, 10);
		expect(calculation.result.score.householdPoints).toBeCloseTo(45, 10);
		expect(calculation.result.correctedIncomeCents).toBe(4_000_00);
		expect(conditionStatus(calculation.result, "incomeRmmg")).toBe("unmet");
		expect(calculation.result.subsidyCents).toBeNull();
	});
});

function conditionStatus(
	result: { conditions: ReadonlyArray<{ id: string; status: string }> },
	id: string,
): string | undefined {
	return result.conditions.find((condition) => condition.id === id)?.status;
}
