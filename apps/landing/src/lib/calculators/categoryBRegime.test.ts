import { describe, expect, it } from "vitest";
import {
  CATEGORY_B_INCOME_YEARS,
  CATEGORY_B_REGIME_EXAMPLE,
  CATEGORY_B_RULES,
  computeCategoryBRegime,
  effectiveCoefficientBp,
  organisedContributionsCents,
  simplifiedContributionsCents,
  type CategoryBRegimeInput,
} from "./categoryBRegime";
import { IAS_2026_CENTS, IAS_2027_CENTS } from "./data/ias";
import { ANNUAL_IRS_BRACKETS_2027, annualBracketTaxCents, specificDeductionCents } from "./payroll";

// The cases below were worked out by hand on the 2026 rules; the last block covers 2027.
const input = (overrides: Partial<CategoryBRegimeInput> = {}): CategoryBRegimeInput => ({
  ...CATEGORY_B_REGIME_EXAMPLE,
  incomeYear: 2026,
  ...overrides,
});

function compute(overrides: Partial<CategoryBRegimeInput> = {}) {
  const outcome = computeCategoryBRegime(input(overrides));
  if (!outcome.ok) throw new Error(`invalid input: ${JSON.stringify(outcome.errors)}`);
  return outcome.result;
}

describe("Category B regime rules", () => {
  it("reads 8,54 × IAS as 4 587,09 EUR, so the 15 % rule needs over 30 580,60 EUR of revenue", () => {
    expect(IAS_2026_CENTS).toBe(53_713);
    expect(specificDeductionCents(IAS_2026_CENTS, 0)).toBe(458_709);
    expect(Math.round((458_709 * 10_000) / CATEGORY_B_RULES[2026].justifiedShareBp)).toBe(3_058_060);
  });

  it("cuts the b) and c) coefficients in the first two years only without employment or pension income", () => {
    expect(effectiveCoefficientBp("professional", "first", false)).toEqual({ coefficientBp: 3750, startCutApplies: true });
    expect(effectiveCoefficientBp("professional", "second", false)).toEqual({ coefficientBp: 5625, startCutApplies: true });
    expect(effectiveCoefficientBp("services", "first", false)).toEqual({ coefficientBp: 1750, startCutApplies: true });
    expect(effectiveCoefficientBp("professional", "first", true)).toEqual({ coefficientBp: 7500, startCutApplies: false });
    expect(effectiveCoefficientBp("professional", "later", false)).toEqual({ coefficientBp: 7500, startCutApplies: false });
    // n.º 10 names alíneas b), c) and f): sales and hospitality (a)) keep 0,15.
    expect(effectiveCoefficientBp("sales", "first", false)).toEqual({ coefficientBp: 1500, startCutApplies: false });
  });

  it("charges 21,4 % of 70 % of services, 20 % for sales, within 20 EUR and 12 × IAS a month", () => {
    // 30 000 / 4 = 7 500 a quarter; 70 % = 5 250; / 3 = 1 750 a month; × 21,4 % = 374,50.
    expect(simplifiedContributionsCents(3_000_000, "professional", 2026)).toBe(37_450 * 12);
    // 20 % of 7 500 = 1 500; / 3 = 500; × 21,4 % = 107,00.
    expect(simplifiedContributionsCents(3_000_000, "sales", 2026)).toBe(10_700 * 12);
    // The cap: 12 × 537,13 = 6 445,56 × 21,4 % = 1 379,35 (1 379,3498).
    expect(simplifiedContributionsCents(100_000_000, "professional", 2026)).toBe(137_935 * 12);
    expect(simplifiedContributionsCents(10_000, "professional", 2026)).toBe(2_000 * 12);
  });

  it("charges organised accounting on a twelfth of the profit, at least 1,5 × IAS a month", () => {
    expect(CATEGORY_B_RULES[2026].organisedMinimumBaseCents).toBe(80_570);
    // 805,70 × 21,4 % = 172,42 (172,4198).
    expect(organisedContributionsCents(0, 2026)).toBe(17_242 * 12);
    expect(organisedContributionsCents(-500_000, 2026)).toBe(17_242 * 12);
    // 27 000 / 12 = 2 250 × 21,4 % = 481,50.
    expect(organisedContributionsCents(2_700_000, 2026)).toBe(48_150 * 12);
    expect(organisedContributionsCents(1_000_000_000, 2026)).toBe(137_935 * 12);
  });
});

describe("simplified regime against organised accounting", () => {
  it("a 30 000 EUR professional at 0,75 with 3 000 EUR of expenses: the 15 % rule adds nothing", () => {
    const result = compute({ revenue: 30_000, activity: "professional", expenses: 3_000 });
    const { simplified, organised } = result;
    // Contributions 4 494,00; 10 % of revenue 3 000,00, so n.º 2 deducts 1 494,00.
    expect(simplified.socialSecurityCents).toBe(449_400);
    expect(simplified.contributionsDeductionCents).toBe(149_400);
    // 15 % = 4 500 < 4 587,09 + 3 000.
    expect(simplified.addBackCents).toBe(0);
    // 30 000 × 0,75 − 1 494 = 21 006.
    expect(simplified.taxableCents).toBe(2_100_600);
    expect(simplified.minimumExistenceCents).toBe(0);
    // 8 342 × 12,2 % + 4 245 × 15,2 % + 5 251 × 20,7 % + 3 168 × 23,6 % = 3 497,569.
    expect(simplified.irsCents).toBe(349_757);
    expect(simplified.totalCents).toBe(799_157);

    // 30 000 − 3 000 = 27 000; SS 481,50 × 12 = 5 778; IRS 5 185,923.
    expect(organised.taxableCents).toBe(2_700_000);
    expect(organised.socialSecurityCents).toBe(577_800);
    expect(organised.irsCents).toBe(518_592);
    expect(organised.accountantCents).toBe(0);
    expect(organised.totalCents).toBe(1_096_392);

    expect(result.verdict).toBe("simplified");
    expect(result.differenceCents).toBe(1_096_392 - 799_157);
    expect(result.accountantEntered).toBe(false);
    expect(result.startCutApplies).toBe(false);
    expect(result.contributionsDeferred).toBe(false);
  });

  it("a 60 000 EUR professional with 5 000 EUR of expenses: the contributions keep the 15 % rule inactive", () => {
    const { simplified } = compute({ revenue: 60_000, expenses: 5_000 });
    // SS 749 × 12 = 8 988; n.º 2: 8 988 − 6 000 = 2 988; the 6 000 left over beats 4 587,09.
    expect(simplified.socialSecurityCents).toBe(898_800);
    expect(simplified.contributionsDeductionCents).toBe(298_800);
    // 9 000 − 6 000 − 5 000 < 0.
    expect(simplified.addBackCents).toBe(0);
    expect(simplified.taxableCents).toBe(4_201_200);
  });

  it("a 60 000 EUR professional with 1 000 EUR of expenses: the 15 % rule adds 2 000 EUR", () => {
    const { simplified } = compute({ revenue: 60_000, expenses: 1_000 });
    // 9 000 − max(4 587,09; 6 000) − 1 000 = 2 000.
    expect(simplified.addBackCents).toBe(200_000);
    // 45 000 − 2 988 + 2 000 = 44 012.
    expect(simplified.taxableCents).toBe(4_401_200);
    expect(simplified.irsCents).toBe(annualBracketTaxCents(4_401_200));
  });

  it("applies the 15 % rule to 0,35 services too (n.º 13 names alíneas b) and c))", () => {
    const quiet = compute({ revenue: 30_000, activity: "services", expenses: 3_000 });
    // 30 000 × 0,35 − 1 494 = 9 006; IRS 8 342 × 12,2 % + 664 × 15,2 % = 1 118,652.
    expect(quiet.simplified.addBackCents).toBe(0);
    expect(quiet.simplified.taxableCents).toBe(900_600);
    expect(quiet.simplified.irsCents).toBe(111_865);
    expect(quiet.simplified.minimumExistenceCents).toBe(0);
    expect(quiet.simplified.totalCents).toBe(111_865 + 449_400);
    expect(quiet.verdict).toBe("simplified");

    const active = compute({ revenue: 40_000, activity: "services", expenses: 0 });
    // SS: 10 000 × 70 % / 3 = 2 333,33 × 21,4 % = 499,33 a month, 5 991,96 a year.
    expect(active.simplified.socialSecurityCents).toBe(599_196);
    // n.º 2: 5 991,96 − 4 000 = 1 991,96; add back 6 000 − 4 587,09 = 1 412,91.
    expect(active.simplified.contributionsDeductionCents).toBe(199_196);
    expect(active.simplified.addBackCents).toBe(141_291);
    // 14 000 − 1 991,96 + 1 412,91 = 13 420,95.
    expect(active.simplified.taxableCents).toBe(1_342_095);
  });

  it("leaves sales and hospitality at 0,15 with no n.º 2 deduction and no 15 % rule", () => {
    const { simplified } = compute({ revenue: 100_000, activity: "sales", expenses: 0 });
    expect(simplified.contributionsDeductionCents).toBe(0);
    expect(simplified.addBackCents).toBe(0);
    expect(simplified.taxableCents).toBe(1_500_000);
  });

  it("a first year without employment or pension income halves the coefficient and owes no contributions", () => {
    const result = compute({ revenue: 30_000, expenses: 3_000, year: "first", otherIncome: false });
    expect(result.coefficientBp).toBe(3750);
    expect(result.startCutApplies).toBe(true);
    expect(result.contributionsDeferred).toBe(true);
    // 30 000 × 0,375 = 11 250; no contributions, so no n.º 2 deduction and a) stays 4 587,09.
    expect(result.simplified.socialSecurityCents).toBe(0);
    expect(result.simplified.contributionsDeductionCents).toBe(0);
    expect(result.simplified.addBackCents).toBe(0);
    expect(result.simplified.taxableCents).toBe(1_125_000);
    // 8 342 × 12,2 % + 2 908 × 15,2 % = 1 459,74.
    expect(result.simplified.irsCents).toBe(145_974);
    expect(result.organised.socialSecurityCents).toBe(0);
    expect(result.organised.totalCents).toBe(518_592);
    expect(result.verdict).toBe("simplified");
    expect(result.differenceCents).toBe(518_592 - 145_974);
  });

  it("a first year with employment or pension income keeps 0,75 and still owes no contributions", () => {
    const result = compute({ revenue: 30_000, expenses: 3_000, year: "first", otherIncome: true });
    expect(result.coefficientBp).toBe(7500);
    expect(result.startCutApplies).toBe(false);
    expect(result.simplified.socialSecurityCents).toBe(0);
    // 22 500: 8 342 × 12,2 % + 4 245 × 15,2 % + 5 251 × 20,7 % + 4 662 × 23,6 % = 3 850,153.
    expect(result.simplified.taxableCents).toBe(2_250_000);
    expect(result.simplified.irsCents).toBe(385_015);
    expect(result.differenceCents).toBe(518_592 - 385_015);
  });

  it("a second year takes a quarter off the coefficient", () => {
    const result = compute({ revenue: 30_000, expenses: 3_000, year: "second" });
    expect(result.coefficientBp).toBe(5625);
    expect(result.contributionsDeferred).toBe(false);
    // 30 000 × 0,5625 = 16 875, less the n.º 2 deduction of 1 494.
    expect(result.simplified.taxableCents).toBe(1_687_500 - 149_400);
  });

  it("organised accounting wins with high expenses, after the accountant's fee", () => {
    const result = compute({ revenue: 30_000, expenses: 15_000, accountant: 1_200 });
    // 30 000 − 15 000 − 1 200 = 13 800; SS 1 150 × 21,4 % = 246,10 a month.
    expect(result.organised.taxableCents).toBe(1_380_000);
    expect(result.organised.socialSecurityCents).toBe(24_610 * 12);
    expect(result.organised.irsCents).toBe(annualBracketTaxCents(1_380_000));
    expect(result.organised.accountantCents).toBe(120_000);
    expect(result.organised.totalCents).toBe(annualBracketTaxCents(1_380_000) + 295_320 + 120_000);
    expect(result.simplified.totalCents).toBe(799_157);
    expect(result.verdict).toBe("organised");
    expect(result.differenceCents).toBe(799_157 - result.organised.totalCents);
    expect(result.accountantEntered).toBe(true);
  });

  it("finds the expenses at which organised accounting starts to win", () => {
    // Without a fee: a profit of 21 003,05 EUR costs 7 991,57 EUR, as the simplified regime does.
    expect(compute({ revenue: 30_000, expenses: 3_000 }).breakEvenExpensesCents).toBe(899_695);
    const result = compute({ revenue: 30_000, expenses: 3_000, accountant: 1_000 });
    const breakEven = result.breakEvenExpensesCents;
    // Each euro of fee costs a euro and, deducted, saves 23,6 % + 21,4 %: about 2,22 EUR of expenses.
    expect(breakEven).toBe(1_021_911);
    const at = compute({ revenue: 30_000, expenses: breakEven! / 100, accountant: 1_000 });
    const before = compute({ revenue: 30_000, expenses: (breakEven! - 1) / 100, accountant: 1_000 });
    expect(at.organised.totalCents).toBeLessThanOrEqual(at.simplified.totalCents);
    expect(before.organised.totalCents).toBeGreaterThan(before.simplified.totalCents);
    // The level does not depend on the expenses entered.
    expect(compute({ revenue: 30_000, expenses: 20_000, accountant: 1_000 }).breakEvenExpensesCents).toBe(breakEven);
  });

  it("says null when organised accounting does not win even with expenses equal to the revenue", () => {
    // First year, low revenue: the halved coefficient leaves nothing to win back.
    expect(compute({ revenue: 10_000, expenses: 0, year: "first", accountant: 2_000 }).breakEvenExpensesCents).toBeNull();
  });

  it("applies the mínimo de existência to the art. 151.º professions only", () => {
    const professional = compute({ revenue: 14_000, activity: "professional", expenses: 0, year: "later" });
    expect(professional.simplified.minimumExistenceCents).toBeGreaterThan(0);
    expect(professional.simplified.irsCents).toBe(annualBracketTaxCents(professional.simplified.coletavelCents));
    const services = compute({ revenue: 14_000, activity: "services", expenses: 0, year: "later" });
    expect(services.simplified.minimumExistenceCents).toBe(0);
    // Above 2,2 × 14 × IAS (16 543,60) there is none.
    expect(compute({ revenue: 16_544, expenses: 0 }).simplified.minimumExistenceCents).toBe(0);
  });

  it("adds the solidarity surcharge above 80 000 EUR of taxable income", () => {
    const { organised } = compute({ revenue: 150_000, expenses: 10_000 });
    // 140 000 taxable: 2,5 % of 60 000 = 1 500 on top of the brackets.
    expect(organised.irsCents).toBe(annualBracketTaxCents(14_000_000) + 150_000);
  });

  it("flags revenue above the simplified regime's 200 000 EUR ceiling", () => {
    expect(compute({ revenue: 200_000 }).aboveSimplifiedLimit).toBe(false);
    expect(compute({ revenue: 200_001 }).aboveSimplifiedLimit).toBe(true);
  });

  it("asks for revenue, and counts empty expenses and fees as none", () => {
    expect(computeCategoryBRegime(input({ revenue: Number.NaN }))).toEqual({ ok: false, errors: { revenue: "required" } });
    expect(computeCategoryBRegime(input({ revenue: 0 }))).toEqual({ ok: false, errors: { revenue: "zero" } });
    expect(computeCategoryBRegime(input({ expenses: -1, accountant: 2_000_000 }))).toEqual({
      ok: false,
      errors: { expenses: "negative", accountant: "tooLarge" },
    });
    const empty = compute({ expenses: Number.NaN, accountant: Number.NaN });
    expect(empty.organised.taxableCents).toBe(3_000_000);
    expect(empty.organised.accountantCents).toBe(0);
    expect(empty.accountantEntered).toBe(false);
  });
});

describe("the income of 2027", () => {
  const for2027 = (overrides: Partial<CategoryBRegimeInput> = {}) => compute({ incomeYear: 2027, ...overrides });

  it("starts on 2027 and changes only what the year changes", () => {
    expect(CATEGORY_B_INCOME_YEARS).toEqual([2026, 2027]);
    expect(CATEGORY_B_REGIME_EXAMPLE.incomeYear).toBe(2027);
    const { iasCents, maximumBaseCents, irs, ...fixed } = CATEGORY_B_RULES[2027];
    const { iasCents: ias2026, maximumBaseCents: max2026, irs: irs2026, ...fixed2026 } = CATEGORY_B_RULES[2026];
    expect(fixed).toEqual(fixed2026);
    // 12 × 537,13 and 12 × 555,39.
    expect([ias2026, max2026]).toEqual([53_713, 644_556]);
    expect([iasCents, maximumBaseCents]).toEqual([55_539, 666_468]);
    // Arts. 68.º-A and 70.º, n.º 1 as the 2027 budget writes them; 2,2 × 14 × 555,39 = 17 106,01.
    expect(irs.solidarity).toEqual({ ...irs2026.solidarity, fromCents: 8_999_500 });
    expect(irs.minimumExistence).toEqual({ referenceCents: 1_358_000, exclusionPerTaxpayerCents: 1_710_601 });
  });

  it("reads 8,54 × IAS as 4 743,03 EUR, so the 15 % rule needs over 31 620,20 EUR of revenue", () => {
    expect(specificDeductionCents(IAS_2027_CENTS, 0)).toBe(474_303);
    expect(Math.round((474_303 * 10_000) / CATEGORY_B_RULES[2027].justifiedShareBp)).toBe(3_162_020);
    // First year, no contributions: 40 000 × 15 % = 6 000; less 4 743,03 in 2027 and 4 587,09 in 2026.
    const revenue = { revenue: 40_000, expenses: 0, year: "first" } as const;
    expect(for2027(revenue).simplified.addBackCents).toBe(125_697);
    expect(compute(revenue).simplified.addBackCents).toBe(141_291);
  });

  it("caps contributions at 12 × the IAS of 2027 and keeps the 20 EUR minimum", () => {
    // 6 664,68 × 21,4 % = 1 426,24 (1 426,2415).
    expect(simplifiedContributionsCents(100_000_000, "professional", 2027)).toBe(142_624 * 12);
    expect(organisedContributionsCents(1_000_000_000, 2027)).toBe(142_624 * 12);
    expect(simplifiedContributionsCents(3_000_000, "professional", 2027)).toBe(37_450 * 12);
    expect(simplifiedContributionsCents(10_000, "professional", 2027)).toBe(2_000 * 12);
  });

  it("keeps the smallest organised base on the 2026 IAS: it was set in October 2026", () => {
    expect(CATEGORY_B_RULES[2027].organisedMinimumBaseCents).toBe(80_570);
    expect(organisedContributionsCents(0, 2027)).toBe(17_242 * 12);
  });

  it("taxes the 30 000 EUR professional on the 2027 brackets", () => {
    const { simplified, organised, breakEvenExpensesCents } = for2027({ revenue: 30_000, expenses: 3_000 });
    expect(simplified.socialSecurityCents).toBe(449_400);
    expect(simplified.taxableCents).toBe(2_100_600);
    // 8 666 × 12,2 % + 4 409 × 15,2 % + 5 455 × 20,7 % + 2 476 × 23,6 % = 3 440,941.
    expect(simplified.irsCents).toBe(344_094);
    expect(simplified.totalCents).toBe(793_494);
    // 8 666 × 12,2 % + 4 409 × 15,2 % + 5 455 × 20,7 % + 5 455 × 23,6 % + 3 015 × 30,6 % = 5 066,575.
    expect(organised.taxableCents).toBe(2_700_000);
    expect(organised.irsCents).toBe(506_658);
    expect(organised.totalCents).toBe(506_658 + 577_800);
    expect(breakEvenExpensesCents).toBeGreaterThan(0);
  });

  it("applies the 2027 mínimo de existência", () => {
    // Up to 13 580: 13 580 − (specific + 250 / 12,2 %). 13 000 × 25 % = 3 250 specific plus the n.º 2
    // deduction: 1 947,36 − 1 300 = 647,36. Abatement: 13 580 − 3 897,36 − 2 049,18 = 7 633,46.
    const { simplified } = for2027({ revenue: 13_000, expenses: 0 });
    expect(simplified.socialSecurityCents).toBe(194_736);
    expect(simplified.minimumExistenceCents).toBe(763_346);
    expect(simplified.taxableCents).toBe(910_264);
    // 1 469,18 × 12,2 %.
    expect(simplified.irsCents).toBe(17_924);
    // None above 2,2 × 14 × IAS: 17 106,01 in 2027, 16 543,60 in 2026.
    expect(for2027({ revenue: 17_107, expenses: 0 }).simplified.minimumExistenceCents).toBe(0);
  });

  it("starts the solidarity surcharge at 89 995 EUR", () => {
    const { organised } = for2027({ revenue: 150_000, expenses: 10_000 });
    // 140 000 taxable: 2,5 % of 50 005 = 1 250,13.
    expect(organised.irsCents).toBe(annualBracketTaxCents(14_000_000, ANNUAL_IRS_BRACKETS_2027) + 125_013);
    const below = for2027({ revenue: 89_995, expenses: 0 }).organised;
    expect(below.irsCents).toBe(annualBracketTaxCents(8_999_500, ANNUAL_IRS_BRACKETS_2027));
  });
});
