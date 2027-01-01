import { describe, expect, it } from "vitest";
import {
  PENSION_HORIZON_AGE_MONTHS,
  STATE_PENSION_COMPARISON_EXAMPLE,
  STATE_PENSION_EXAMPLE,
  STATE_PENSION_RULES,
  STATE_PENSION_SOURCES,
  compareStatePension,
  computeStatePension,
  hadFortyYearsAt60,
  lateBonusBp,
  minimumPensionCents,
  personalAgeMonths,
  statutoryPensionCents,
  validateComparisonDate,
  validateStatePension,
  type StatePensionInput,
} from "./statePension";
import { PUBLISHED_RETIREMENT_AGES } from "./data/retirementAges";

/** A pension that starts in 2026 after 38 years, at the normal age. */
const BASE: StatePensionInput = {
  year: 2026, grossMonthly: 1800, years: 38, ageYears: 66, ageMonths: 9, fortyYearsAt60: null,
};

function run(overrides: Partial<StatePensionInput> = {}) {
  const outcome = computeStatePension({ ...BASE, ...overrides });
  if (!outcome.ok) throw new Error(`expected a valid input: ${JSON.stringify(outcome.errors)}`);
  return outcome.result;
}

describe("values by year", () => {
  it("has the published figures of 2026 and 2027", () => {
    expect(STATE_PENSION_RULES[2026]).toMatchObject({ normalAgeMonths: 801, sustainabilityFactorBp: 8237, iasCents: 53_713 });
    expect(STATE_PENSION_RULES[2027]).toMatchObject({ normalAgeMonths: 803, sustainabilityFactorBp: 8196, iasCents: 55_539 });
  });

  it("reads the normal ages and their portarias from the dated table the retirement date tool uses", () => {
    const row = (year: number) => PUBLISHED_RETIREMENT_AGES.find((entry) => entry.year === year);
    expect(STATE_PENSION_RULES[2026].normalAgeMonths).toBe(row(2026)?.months);
    expect(STATE_PENSION_RULES[2027].normalAgeMonths).toBe(row(2027)?.months);
    expect(STATE_PENSION_SOURCES.ages).toBe(row(2027)?.url);
    expect(row(2027)?.act).toBe("Portaria n.º 476/2025/1");
    expect(row(2028)?.act).toBe("Portaria n.º 583/2026/1");
    expect(STATE_PENSION_SOURCES.factor2027).toBe(row(2028)?.url);
  });

  it("lets the year the pension starts decide: the same person in December 2026 and January 2027", () => {
    // 66 years and 9 months is the normal age on 31 December 2026 and not yet on 1 January 2027.
    expect(run({ years: 30 }).adjustment).toBe("none");
    expect(computeStatePension({ ...BASE, years: 30, year: 2027 })).toMatchObject({ ok: false, notOpen: true });
    expect(run({ years: 30, year: 2027, ageMonths: 11 }).adjustment).toBe("none");
    // The accrual bands follow the IAS of the year.
    expect(run({ year: 2026, ageMonths: 11 }).statutoryCents).toBe(153_644);
    expect(run({ year: 2027, ageMonths: 11 }).statutoryCents).toBeGreaterThan(153_644);
  });
});

describe("statutory pension (P2 whole-career formula)", () => {
  it("reproduces the published 40-year example: 1 500 EUR gives a 90.22% rate and 1 353.30", () => {
    const result = run({ grossMonthly: 1500, years: 40, ageYears: 66, ageMonths: 9 });
    expect(result.globalRateBp).toBe(9022);
    expect(result.statutoryCents).toBe(135_330);
    expect(result.monthlyCents).toBe(135_330);
  });

  it("applies each rate to its slice of the reference remuneration", () => {
    const iasHundredths = (n: number) => (STATE_PENSION_RULES[2026].iasCents * n) / 100;
    // Entirely in the first band: 2.3% a year.
    expect(statutoryPensionCents(2026, 50_000, 30)).toBe(Math.round(50_000 * 0.023 * 30));
    // Up to 1.1 IAS at 2.3% and the rest at 2.25%.
    const reference = Math.round(iasHundredths(150));
    const expected = (iasHundredths(110) * 0.023 + (reference - iasHundredths(110)) * 0.0225) * 25;
    expect(statutoryPensionCents(2026, reference, 25)).toBe(Math.round(expected));
  });

  it("uses a flat 2% a year up to 20 years and counts at most 40 years", () => {
    expect(statutoryPensionCents(2026, 100_000, 20)).toBe(40_000);
    expect(statutoryPensionCents(2026, 100_000, 21)).toBeGreaterThan(Math.round(100_000 * 0.02 * 21));
    expect(statutoryPensionCents(2026, 150_000, 45)).toBe(statutoryPensionCents(2026, 150_000, 40));
  });

  it("pays 2% on the slice above 8 IAS", () => {
    const high = 1_000_000;
    expect(statutoryPensionCents(2026, high, 40) / high / 40).toBeGreaterThan(0.02);
    expect(statutoryPensionCents(2026, high, 40) / high / 40).toBeLessThan(0.0225);
  });
});

describe("age without penalty", () => {
  it("is the normal age up to 40 years and falls 4 months for each year above, never below 60", () => {
    expect([15, 39, 40].map((years) => personalAgeMonths(2026, years))).toEqual([801, 801, 801]);
    expect([41, 44, 46].map((years) => personalAgeMonths(2026, years))).toEqual([797, 785, 777]);
    expect(personalAgeMonths(2027, 44)).toBe(803 - 16);
    expect(personalAgeMonths(2027, 62)).toBe(720);
  });

  it("has no penalty and no factor once the personal age is reached", () => {
    // 44 years of contributions in 2026: 66y9m less 16 months is 65y5m.
    const result = run({ years: 44, ageYears: 65, ageMonths: 5 });
    expect(result).toMatchObject({ adjustment: "none", earlyRoute: null, referenceAgeMonths: 785, adjustmentMonths: 0 });
    expect(result.monthlyCents).toBe(result.statutoryCents);
  });

  it("counts the penalty and the bonus from the personal age", () => {
    expect(run({ years: 44, ageYears: 64, ageMonths: 5 })).toMatchObject({ adjustment: "early", adjustmentMonths: 12, penaltyBp: 600 });
    const late = run({ grossMonthly: 9000, years: 44, ageYears: 65, ageMonths: 7 });
    expect(late).toMatchObject({ adjustment: "late", adjustmentMonths: 2, bonusBp: 200 });
    expect(late.monthlyCents).toBe(Math.round(late.statutoryCents * 1.02));
  });
});

describe("early retirement", () => {
  const early = { grossMonthly: 1500, years: 40, ageYears: 60, ageMonths: 0 };

  it("takes off 0.5% a month without the sustainability factor with 40 years exactly at 60", () => {
    const result = run(early);
    expect(result).toMatchObject({ adjustment: "early", earlyRoute: "current", adjustmentMonths: 81, penaltyBp: 4050 });
    expect(result.monthlyCents).toBe(Math.round(135_330 * 0.595));
  });

  it("is not open with 39 years at 60, nor with 38 at 65", () => {
    for (const overrides of [{ ...early, years: 39 }, { years: 38, ageYears: 65, ageMonths: 0 }]) {
      const outcome = computeStatePension({ ...BASE, ...overrides });
      expect(outcome).toEqual({ ok: false, errors: {}, notOpen: true });
    }
  });

  it("keeps the former regime, with the factor of the starting year, for 40 years reached after 60", () => {
    // 39 years at 60, 40 at 61 and a half: outside the current regime.
    const former = { ...early, ageYears: 61, ageMonths: 6 };
    const result2026 = run(former);
    expect(result2026).toMatchObject({ earlyRoute: "former", adjustmentMonths: 63, penaltyBp: 3150 });
    expect(result2026.monthlyCents).toBe(Math.round(135_330 * 0.685 * 0.8237));
    const result2027 = run({ ...former, year: 2027 });
    expect(result2027.penaltyBp).toBe(3250);
    expect(result2027.monthlyCents).toBe(Math.round(result2027.statutoryCents * 0.675 * 0.8196));
  });

  it("counts the same months in both regimes, so only the factor separates them", () => {
    const person = { years: 43, ageYears: 64, ageMonths: 0 };
    const current = run({ ...person, fortyYearsAt60: true });
    const former = run({ ...person, fortyYearsAt60: false });
    expect([current.adjustmentMonths, former.adjustmentMonths]).toEqual([21, 21]);
    expect(former.monthlyCents).toBe(Math.round(current.statutoryCents * 0.895 * 0.8237));
    expect(current.monthlyCents).toBeGreaterThan(former.monthlyCents);
  });

  it("works out the 40 years at 60 from a career without breaks, unless told otherwise", () => {
    const at = (years: number, ageYears: number, ageMonths: number, fortyYearsAt60: boolean | null = null) =>
      hadFortyYearsAt60({ years, ageYears, ageMonths, fortyYearsAt60 });
    expect(at(39, 60, 0)).toBe(false);
    expect(at(40, 60, 0)).toBe(true);
    expect(at(40, 60, 11)).toBe(true);
    expect(at(40, 61, 0)).toBe(true);
    expect(at(40, 61, 1)).toBe(false);
    expect(at(41, 61, 1)).toBe(true);
    expect(at(43, 64, 0)).toBe(true);
    expect(at(42, 64, 0)).toBe(false);
    expect(at(43, 64, 0, false)).toBe(false);
    expect(at(42, 64, 0, true)).toBe(true);
    // Someone still 60 has the years or not, and nobody had 40 of them with 39 in all.
    expect(at(40, 60, 6, false)).toBe(true);
    expect(at(39, 64, 0, true)).toBe(false);
  });

  it("does not apply the minimum pension", () => {
    const result = run({ ...early, grossMonthly: 500 });
    expect(result.monthlyCents).toBeLessThan(minimumPensionCents(2026, 40));
    expect(result.floor).toBe("none");
  });
});

describe("normal age and later", () => {
  it("does not adjust at the normal age", () => {
    const result = run();
    expect(result.adjustment).toBe("none");
    expect(result.monthlyCents).toBe(result.statutoryCents);
  });

  it("adds the monthly bonus after the normal age, capped at 92% of the reference pay", () => {
    const capped = run({ grossMonthly: 1800, years: 38, ageYears: 68, ageMonths: 0 });
    expect(capped.adjustment).toBe("late");
    expect(capped.adjustmentMonths).toBe(15);
    expect(capped.bonusCapped).toBe(true);
    expect(capped.monthlyCents).toBe(165_600);
    const uncapped = run({ grossMonthly: 1800, years: 38, ageYears: 67, ageMonths: 0 });
    // 3 months x 0.65%.
    expect(uncapped.bonusBp).toBe(195);
    expect(uncapped.monthlyCents).toBe(Math.round((153_644 * 10_195) / 10_000));
  });

  it("never lowers a pension that is already above the cap", () => {
    const result = run({ grossMonthly: 1000, years: 40, ageYears: 69, ageMonths: 0 });
    expect(result.monthlyCents).toBeGreaterThanOrEqual(result.statutoryCents);
  });
});

describe("minimum pensions", () => {
  it("looks up the amounts by year and years of contributions", () => {
    const careers = [15, 20, 21, 30, 31, 40];
    expect(careers.map((years) => minimumPensionCents(2026, years))).toEqual([35_780, 35_780, 39_482, 39_482, 49_352, 49_352]);
    expect(careers.map((years) => minimumPensionCents(2027, years))).toEqual([36_997, 36_997, 40_824, 40_824, 51_030, 51_030]);
  });

  it("raises a low pension to the floor at the normal age", () => {
    const result = run({ grossMonthly: 600, years: 16, ageYears: 67, ageMonths: 0 });
    expect(result.floor).toBe("minimum");
    expect(result.monthlyCents).toBe(35_780);
    expect(run({ year: 2027, grossMonthly: 600, years: 16, ageYears: 67, ageMonths: 0 }).monthlyCents).toBe(36_997);
  });
});

describe("bonus table", () => {
  it("steps with the years of contributions", () => {
    expect([15, 24, 25, 34, 35, 39, 40].map(lateBonusBp)).toEqual([33, 33, 50, 50, 65, 65, 100]);
  });
});

describe("replacement rate and gap", () => {
  it("compares the net pension (IRS withheld, no Social Security) with today's net pay", () => {
    const result = run({ grossMonthly: 1256, years: 40 });
    expect(result.replacementBp).toBe(Math.round((result.monthlyCents / 125_600) * 10_000));
    expect(run().netPayCents).toBe(136_153);
    // Pension 1138.58: table VIII, 21.2% x 1138.58 - 174.02 = 67.36.
    expect(result.monthlyCents).toBe(113_858);
    expect(result.pensionWithholdingCents).toBe(6736);
    expect(result.netPensionCents).toBe(113_858 - 6736);
    const short = run({ years: 25 });
    expect(short.gapCents).toBeGreaterThan(0);
    expect(short.gapCents).toBe(short.netPayCents - short.netPensionCents);
  });

  it("does not tax a pension of up to 920 euros", () => {
    const result = run({ grossMonthly: 700, years: 38, ageYears: 66, ageMonths: 9 });
    expect(result.monthlyCents).toBeLessThanOrEqual(92_000);
    expect(result.pensionWithholdingCents).toBe(0);
    expect(result.netPensionCents).toBe(result.monthlyCents);
  });

  it("reports no gap when the net pension exceeds net pay", () => {
    expect(run({ grossMonthly: 1500, years: 40, ageYears: 66, ageMonths: 9 }).gapCents).toBe(0);
  });
});

describe("validation", () => {
  const errors = (overrides: Partial<StatePensionInput>) => validateStatePension({ ...STATE_PENSION_EXAMPLE, ...overrides });

  it("rejects careers under 15 years, impossible careers and ages outside 60 to 70", () => {
    expect(errors({ years: 12 }).years).toBe("belowMinimum");
    expect(errors({ years: 50, ageYears: 62 }).years).toBe("tooLongForAge");
    expect(errors({ ageYears: 58 }).ageYears).toBe("tooSmall");
    expect(errors({ ageYears: 71 }).ageYears).toBe("tooLarge");
    expect(errors({ ageYears: 70, ageMonths: 4 }).ageMonths).toBe("tooLarge");
    expect(errors({ grossMonthly: Number.NaN }).grossMonthly).toBe("required");
    expect(errors({ grossMonthly: 0 }).grossMonthly).toBe("tooSmall");
    expect(errors({ years: 20.5 }).years).toBe("whole");
  });

  it("returns errors instead of a result", () => {
    expect(computeStatePension({ ...STATE_PENSION_EXAMPLE, years: 5 }).ok).toBe(false);
  });
});

describe("sources", () => {
  it("links the Diário da República act behind pension table VIII", () => {
    expect(STATE_PENSION_SOURCES.withholding).toBe("https://diariodarepublica.pt/dr/detalhe/despacho/233-a-2026-998488151");
  });

  it("links Segurança Social pages that still exist", () => {
    // www.seg-social.pt/pensao-de-velhice and /reforma now redirect to the portal home page.
    expect(STATE_PENSION_SOURCES.guide).toMatch(/^https:\/\/www\.seg-social\.pt\/ptss\/pssd\/documento\//);
    expect(STATE_PENSION_SOURCES.simulator).toBe("https://www.seg-social.pt/ptss/pssd/menu/simuladores/simulador-pensoes");
  });
});

describe("two retirement dates side by side", () => {
  const normal = { ageYears: 65, ageMonths: 11 };
  const compare = (overrides: Partial<StatePensionInput> = {}, age = normal) =>
    compareStatePension({ ...STATE_PENSION_EXAMPLE, ...overrides }, age);

  it("starts the comparison at the example's age without penalty", () => {
    // 2027 with 43 years: 66y11m less 12 months.
    expect(STATE_PENSION_COMPARISON_EXAMPLE).toEqual({ ageYears: 65, ageMonths: 11 });
    expect(PENSION_HORIZON_AGE_MONTHS).toBe(1020);
  });

  it("prices both dates on the same salary and the same years of contributions", () => {
    const outcome = compare();
    if (!outcome.ok) throw new Error("the example must compare");
    const { entered, alternative } = outcome.result;
    expect(entered.result.monthlyCents).toBe(run(STATE_PENSION_EXAMPLE).monthlyCents);
    expect(alternative.result.monthlyCents).toBe(run({ ...STATE_PENSION_EXAMPLE, ageYears: 65, ageMonths: 11 }).monthlyCents);
    expect(outcome.result.earlier).toBe("entered");
  });

  it("adds the 14 yearly payments from each date to age 85", () => {
    const outcome = compare();
    if (!outcome.ok) throw new Error("the example must compare");
    const { entered, alternative } = outcome.result;
    // The example retires at 64, so it receives 21 years of pension; the personal age, 19 years and a month.
    expect(entered.receivingMonths).toBe(252);
    expect(alternative.receivingMonths).toBe(229);
    expect(entered.cumulativeCents).toBe(Math.round((entered.result.monthlyCents * 14 * 252) / 12));
    expect(alternative.cumulativeCents).toBe(
      Math.round((alternative.result.monthlyCents * 14 * 229) / 12),
    );
  });

  it("finds the age at which the later date has paid out as much as the earlier one", () => {
    const outcome = compare();
    if (!outcome.ok || outcome.result.breakEvenAgeMonths === null) {
      throw new Error("the example must break even");
    }
    const { entered, alternative, breakEvenAgeMonths } = outcome.result;
    const total = (side: typeof entered, ageMonths: number) =>
      side.result.monthlyCents * (ageMonths - side.ageInMonths);
    expect(total(alternative, breakEvenAgeMonths)).toBeGreaterThanOrEqual(total(entered, breakEvenAgeMonths));
    expect(total(alternative, breakEvenAgeMonths - 1)).toBeLessThan(total(entered, breakEvenAgeMonths - 1));
    // 23 months of an 88.5% pension take about 15 years to work off at 11.5% a month.
    expect(Math.floor(breakEvenAgeMonths / 12)).toBe(80);
    expect(outcome.result.ahead).toBe("alternative");
  });

  it("reports which date has paid out more by the horizon, either way round", () => {
    // A short career leaves room for the late bonus: waiting from 68 to 70 pays 11% more a month
    // but starts two years later, which 15 years of payments by 85 do not make up.
    const waited = compare({ grossMonthly: 1000, year: 2026, years: 25, ageYears: 68, ageMonths: 0 }, { ageYears: 70, ageMonths: 0 });
    if (!waited.ok) throw new Error("late dates must compare");
    expect(waited.result.alternative.result.monthlyCents).toBeGreaterThan(waited.result.entered.result.monthlyCents);
    expect(waited.result.ahead).toBe("entered");
    expect(waited.result.breakEvenAgeMonths).toBeNull();
  });

  it("has nothing to compare when both dates are the same", () => {
    const outcome = compare({ ...normal });
    if (!outcome.ok) throw new Error("the same date must still be valid");
    expect(outcome.result.earlier).toBeNull();
    expect(outcome.result.breakEvenAgeMonths).toBeNull();
    expect(outcome.result.ahead).toBe("tie");
    expect(outcome.result.entered.cumulativeCents).toBe(outcome.result.alternative.cumulativeCents);
  });

  it("never breaks even when waiting does not raise the pension", () => {
    // Above the 92% cap the bonus stops: both dates pay the reference pension, so the earlier one
    // stays ahead for good.
    const outcome = compare({ year: 2026, grossMonthly: 1800, years: 40, ageYears: 67, ageMonths: 0 }, { ageYears: 69, ageMonths: 6 });
    if (!outcome.ok) throw new Error("capped dates must compare");
    expect(outcome.result.alternative.result.monthlyCents).toBe(outcome.result.entered.result.monthlyCents);
    expect(outcome.result.breakEvenAgeMonths).toBeNull();
    expect(outcome.result.ahead).toBe("entered");
  });

  it("rejects a comparison date the career cannot reach, and ages outside 60 to 70", () => {
    const career = { ...STATE_PENSION_EXAMPLE, years: 45 };
    expect(validateComparisonDate({ ageYears: 60, ageMonths: 0 }, career).compareAgeYears).toBe("tooLongForAge");
    expect(validateComparisonDate({ ageYears: 58, ageMonths: 0 }, STATE_PENSION_EXAMPLE).compareAgeYears).toBe("tooSmall");
    expect(validateComparisonDate({ ageYears: 71, ageMonths: 0 }, STATE_PENSION_EXAMPLE).compareAgeYears).toBe("tooLarge");
    expect(validateComparisonDate({ ageYears: 70, ageMonths: 4 }, STATE_PENSION_EXAMPLE).compareAgeMonths).toBe("tooLarge");
    expect(validateComparisonDate({ ageYears: Number.NaN, ageMonths: 0 }, STATE_PENSION_EXAMPLE).compareAgeYears).toBe("required");
    const outcome = compareStatePension(STATE_PENSION_EXAMPLE, { ageYears: 58, ageMonths: 0 });
    expect(outcome.ok).toBe(false);
    if (!outcome.ok) expect(outcome.errors.compareAgeYears).toBe("tooSmall");
  });

  it("says when early retirement is not open at the other date", () => {
    const outcome = compare({ years: 39, ageYears: 67, ageMonths: 0 }, { ageYears: 63, ageMonths: 0 });
    expect(outcome).toEqual({ ok: false, errors: { compareAgeYears: "notOpen" } });
  });

  it("uses the same 40-years-at-60 answer for both dates", () => {
    // At 64 with 42 years the 40 came at 62, so 61 is also priced with the factor.
    const outcome = compare({ years: 42, ageYears: 64, ageMonths: 0 }, { ageYears: 61, ageMonths: 6 });
    if (!outcome.ok) throw new Error("both dates must be open");
    expect(outcome.result.entered.result.earlyRoute).toBe("former");
    expect(outcome.result.alternative.result.earlyRoute).toBe("former");
  });
});
