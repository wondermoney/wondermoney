import { EMPLOYEE_SOCIAL_SECURITY_BP, computePensionWithholdingCents, computeWithholdingCents } from "./payroll";
import { IAS_CENTS } from "./data/ias";
import { RETIREMENT_AGE_LAW } from "./data/retirementAges";
import { publishedNormalAgeMonths, publishedRetirementAge } from "./retirementDate";

/** Date the rules and values below were checked against the sources. */
export const STATE_PENSION_REVIEWED = "2027-01-01";

/** Sources the page links. The old www.seg-social.pt/pensao-de-velhice and /reforma addresses redirect to the home page. */
export const STATE_PENSION_SOURCES = {
  guide: "https://www.seg-social.pt/ptss/pssd/documento/cmc1zt9ae00lskl2ye2zwphdb",
  /** Decreto-Lei n.º 187/2007, consolidated. */
  law: RETIREMENT_AGE_LAW.decreeLaw,
  /** Decreto-Lei n.º 119/2018: art. 4.º keeps the former early-retirement regime for those outside the current one. */
  formerRegime: "https://diariodarepublica.pt/dr/detalhe/decreto-lei/119-2018-117503935",
  /** Portaria n.º 476/2025/1 (the 2027 age and the 2026 factor), from the ages table (`data/retirementAges.ts`). */
  ages: publishedRetirementAge(2027).url,
  /** Portaria n.º 583/2026/1: the 2027 factor (and the 2028 age). */
  factor2027: publishedRetirementAge(2028).url,
  minimum: "https://data.dre.pt/eli/port/480-B/2025/12/30/p/dre/pt/html",
  /** Portaria n.º 620-C/2026/1: the 2027 minimum pensions and the update of pensions already being paid. */
  minimum2027: "https://diariodarepublica.pt/dr/detalhe/portaria/620-c-2026-1208661862",
  /** Despacho n.º 233-A/2026: the 2026 withholding tables, including pension table VIII. */
  withholding: "https://diariodarepublica.pt/dr/detalhe/despacho/233-a-2026-998488151",
  simulator: "https://www.seg-social.pt/ptss/pssd/menu/simuladores/simulador-pensoes",
} as const;

/** Years a pension can start in: its year sets the normal age, the factor, the IAS and the minimum pension. */
export const STATE_PENSION_YEARS = [2026, 2027] as const;
export type StatePensionYear = (typeof STATE_PENSION_YEARS)[number];

interface StatePensionYearRules {
  /** Normal age, in months, from the dated ages table shared with the retirement date tool (`data/retirementAges.ts`). */
  readonly normalAgeMonths: number;
  /** Sustainability factor for pensions that start in the year, in basis points (art. 35.º, n.º 1). */
  readonly sustainabilityFactorBp: number;
  readonly iasCents: number;
  /** Minimum monthly old-age pension by years of contributions, in cents, longest career first. */
  readonly minimumPensions: readonly { readonly minYears: number; readonly cents: number }[];
}

export const STATE_PENSION_RULES: Record<StatePensionYear, StatePensionYearRules> = {
  2026: {
    normalAgeMonths: publishedNormalAgeMonths(2026),
    sustainabilityFactorBp: 8237, // Portaria n.º 476/2025/1, art. 2.º
    iasCents: IAS_CENTS[2026],
    // Portaria n.º 480-B/2025/1
    minimumPensions: [
      { minYears: 31, cents: 49_352 },
      { minYears: 21, cents: 39_482 },
      { minYears: 15, cents: 35_780 },
    ],
  },
  2027: {
    normalAgeMonths: publishedNormalAgeMonths(2027),
    sustainabilityFactorBp: 8196, // Portaria n.º 583/2026/1, art. 2.º
    iasCents: IAS_CENTS[2027],
    // Portaria n.º 620-C/2026/1, art. 4.º, n.º 2
    minimumPensions: [
      { minYears: 31, cents: 51_030 },
      { minYears: 21, cents: 40_824 },
      { minYears: 15, cents: 36_997 },
    ],
  },
};

/** Years of contributions early retirement needs in the general regime, and where the personal age starts to fall. */
export const EARLY_MIN_CONTRIBUTION_YEARS = 40;
/** Months each year of contributions above 40 takes off the normal age (arts. 20.º, n.º 8, and former 36.º, n.º 5). */
export const PERSONAL_AGE_MONTHS_PER_YEAR = 4;
/** From 46 years the very long career regime (art. 21.º-A) may apply: no penalty. Named on the page, not calculated. */
export const VERY_LONG_CAREER_YEARS = 46;
/** Penalty for each month of retirement before the normal age, in basis points (0.5%). */
export const EARLY_PENALTY_PER_MONTH_BP = 50;
export const EARLIEST_AGE_MONTHS = 60 * 12;
export const LATEST_AGE_MONTHS = 70 * 12;
export const MIN_CONTRIBUTION_YEARS = 15;
export const MAX_COUNTED_YEARS = 40;
/** Pension with the late-retirement bonus cannot exceed 92% of the reference remuneration. */
export const BONUS_CAP_PERCENT = 92;

/** Annual accrual rate (basis points) by slice of the reference remuneration, in hundredths of the IAS. Above 20 years of contributions. */
export const ACCRUAL_BANDS = [
  { upToIasHundredths: 110, rateBp: 230 },
  { upToIasHundredths: 200, rateBp: 225 },
  { upToIasHundredths: 400, rateBp: 220 },
  { upToIasHundredths: 800, rateBp: 210 },
  { upToIasHundredths: Number.POSITIVE_INFINITY, rateBp: 200 },
] as const;
/** Flat annual rate for careers of up to 20 years. */
export const SHORT_CAREER_RATE_BP = 200;
export const SHORT_CAREER_MAX_YEARS = 20;

/**
 * Bonus per month worked after the personal or normal age, in basis points, by years of contributions
 * (annex II, in the wording of Decreto-Lei n.º 79/2019). The annex has "35 a 39" and then "superior a 40":
 * exactly 40 is in neither row and gets the higher one here.
 */
export const LATE_BONUS_BP_BY_YEARS = [
  { minYears: 40, bp: 100 },
  { minYears: 35, bp: 65 },
  { minYears: 25, bp: 50 },
  { minYears: 15, bp: 33 },
] as const;

export const STATE_PENSION_LIMITS = { grossMonthly: 100_000, yearsMax: 50 } as const;

/**
 * Age the two dates are compared up to, in months: the cumulative pension adds the payments
 * from each retirement date to this age, and the break-even is the age at which the later
 * date's total reaches the earlier one's. 85 is a round planning age, a little above life
 * expectancy at 65 in Portugal.
 */
export const PENSION_HORIZON_AGE_MONTHS = 85 * 12;
/** Old-age pensions are paid 14 times a year: 12 months plus the holiday and Christmas allowances. */
export const PENSION_PAYMENTS_PER_YEAR = 14;

export type StatePensionField = "grossMonthly" | "years" | "ageYears" | "ageMonths";
type FieldError = "required" | "tooSmall" | "tooLarge" | "whole" | "belowMinimum" | "tooLongForAge" | "notOpen";

export interface StatePensionInput {
  /** Year the pension starts in. */
  year: StatePensionYear;
  /** Average gross monthly salary over the career, in today's euros, paid 14 times a year. */
  grossMonthly: number;
  /** Years of contributions at retirement. */
  years: number;
  /** Retirement age: whole years and extra months. */
  ageYears: number;
  ageMonths: number;
  /** Whether 40 years of contributions were reached while aged 60; null works it out from a career without breaks. */
  fortyYearsAt60: boolean | null;
}

export const STATE_PENSION_EXAMPLE: StatePensionInput = {
  year: 2027, grossMonthly: 1800, years: 43, ageYears: 64, ageMonths: 0, fortyYearsAt60: null,
};

/**
 * The age without penalty, in months: the normal age of the year, less 4 months for each year of
 * contributions above 40 when the pension is requested, and never below 60 (art. 20.º, n.º 8).
 */
export function personalAgeMonths(year: StatePensionYear, years: number): number {
  const extraYears = Math.max(0, years - EARLY_MIN_CONTRIBUTION_YEARS);
  return Math.max(EARLIEST_AGE_MONTHS, STATE_PENSION_RULES[year].normalAgeMonths - extraYears * PERSONAL_AGE_MONTHS_PER_YEAR);
}

/**
 * Whether the 40 years were there while the person was 60 (art. 21.º, n.º 2), which picks the
 * early-retirement regime. Someone not yet 61 at retirement has them or not already. After that it
 * depends on the career: without an answer, one without breaks loses a year for each year or part
 * of a year since the 61st birthday.
 */
export function hadFortyYearsAt60(input: Pick<StatePensionInput, "years" | "ageYears" | "ageMonths" | "fortyYearsAt60">): boolean {
  if (input.years < EARLY_MIN_CONTRIBUTION_YEARS) return false;
  const monthsSince61 = input.ageYears * 12 + input.ageMonths - 61 * 12;
  if (monthsSince61 < 0) return true;
  return input.fortyYearsAt60 ?? input.years - Math.ceil(monthsSince61 / 12) >= EARLY_MIN_CONTRIBUTION_YEARS;
}

export function validateStatePension(input: StatePensionInput): Partial<Record<StatePensionField, FieldError>> {
  const errors: Partial<Record<StatePensionField, FieldError>> = {};
  const check = (field: StatePensionField, value: number, min: number, max: number, whole = false) => {
    if (Number.isNaN(value)) errors[field] = "required";
    else if (value < min) errors[field] = field === "years" ? "belowMinimum" : "tooSmall";
    else if (value > max) errors[field] = "tooLarge";
    else if (whole && !Number.isInteger(value)) errors[field] = "whole";
  };
  check("grossMonthly", input.grossMonthly, 0.01, STATE_PENSION_LIMITS.grossMonthly);
  check("years", input.years, MIN_CONTRIBUTION_YEARS, STATE_PENSION_LIMITS.yearsMax, true);
  check("ageYears", input.ageYears, EARLIEST_AGE_MONTHS / 12, LATEST_AGE_MONTHS / 12, true);
  check("ageMonths", input.ageMonths, 0, 11, true);
  if (!errors.ageYears && !errors.ageMonths && input.ageYears * 12 + input.ageMonths > LATEST_AGE_MONTHS) {
    errors.ageMonths = "tooLarge";
  }
  // Contributions start at 16 at the earliest.
  if (!errors.years && !errors.ageYears && input.years > input.ageYears - 16) errors.years = "tooLongForAge";
  return errors;
}

export function minimumPensionCents(year: StatePensionYear, years: number): number {
  return STATE_PENSION_RULES[year].minimumPensions.find((row) => years >= row.minYears)?.cents ?? 0;
}

/** Statutory monthly pension before any early or late adjustment, in cents (P2 whole-career formula). */
export function statutoryPensionCents(year: StatePensionYear, referenceCents: number, years: number): number {
  const counted = Math.min(years, MAX_COUNTED_YEARS);
  if (years <= SHORT_CAREER_MAX_YEARS) return Math.round((referenceCents * SHORT_CAREER_RATE_BP * counted) / 10_000);
  let accrued = 0; // cents x basis points of one year
  let lower = 0;
  for (const band of ACCRUAL_BANDS) {
    const upper = band.upToIasHundredths * STATE_PENSION_RULES[year].iasCents / 100;
    const slice = Math.max(0, Math.min(referenceCents, upper) - lower);
    accrued += slice * band.rateBp;
    lower = upper;
    if (referenceCents <= upper) break;
  }
  return Math.round((accrued * counted) / 10_000);
}

export function lateBonusBp(years: number): number {
  return LATE_BONUS_BP_BY_YEARS.find((row) => years >= row.minYears)?.bp ?? 0;
}

export type PensionAdjustment = "none" | "early" | "late";
export type PensionFloor = "none" | "minimum";
/**
 * The early-retirement regime that applies: `current` is art. 21.º, for 40 years of contributions while aged
 * 60, without the sustainability factor (art. 35.º, n.º 5, d). `former` is the one in force on 31 December 2018,
 * which art. 4.º of Decreto-Lei n.º 119/2018 keeps for everyone else: 60 years of age and 40 of contributions at
 * the request (Decreto-Lei n.º 8/2015, art. 4.º, as amended by Decreto-Lei n.º 10/2016), with the factor.
 */
export type EarlyRoute = "current" | "former";

export interface StatePensionResult {
  referenceCents: number;
  /** Global formation rate in percent x 100 (for example 9022 is 90.22%). */
  globalRateBp: number;
  statutoryCents: number;
  adjustment: PensionAdjustment;
  /** Set for early retirement only. */
  earlyRoute: EarlyRoute | null;
  /** The age without penalty the months are counted from: the personal age, which is the normal one up to 40 years. */
  referenceAgeMonths: number;
  /** Months before (early) or after (late) that age; 0 when none. */
  adjustmentMonths: number;
  /** Total reduction from the monthly penalty, in basis points (early only). */
  penaltyBp: number;
  /** Late bonus in basis points (late only), after the 92% cap. */
  bonusBp: number;
  bonusCapped: boolean;
  floor: PensionFloor;
  /** Estimated monthly gross pension, per payment, 14 payments a year. */
  monthlyCents: number;
  /** Pension as a share of the average gross salary, in basis points. */
  replacementBp: number;
  /** Net pay today per payment (Social Security and estimated IRS deducted). */
  netPayCents: number;
  /** IRS withheld on the pension per payment (2026 pension table VIII for both years; no Social Security on pensions). */
  pensionWithholdingCents: number;
  /** Pension per payment after IRS withholding. */
  netPensionCents: number;
  /** Monthly shortfall of the net pension against net pay, never negative. */
  gapCents: number;
}

const toCents = (euros: number) => Math.round(euros * 100);

export function computeStatePension(input: StatePensionInput) {
  const errors = validateStatePension(input);
  if (Object.keys(errors).length > 0) return { ok: false as const, errors, notOpen: false };

  const rules = STATE_PENSION_RULES[input.year];
  const ageMonths = input.ageYears * 12 + input.ageMonths;
  const referenceAgeMonths = personalAgeMonths(input.year, input.years);
  // Both early-retirement regimes ask for 40 years. Other routes (long-term unemployment, demanding
  // professions, disability) have their own rules and are named on the page, not calculated.
  if (ageMonths < referenceAgeMonths && input.years < EARLY_MIN_CONTRIBUTION_YEARS) {
    return { ok: false as const, errors, notOpen: true };
  }

  const referenceCents = toCents(input.grossMonthly);
  const statutoryCents = statutoryPensionCents(input.year, referenceCents, input.years);
  const globalRateBp = Math.round((statutoryCents / referenceCents) * 10_000);

  let adjustment: PensionAdjustment = "none";
  let earlyRoute: EarlyRoute | null = null;
  let adjustmentMonths = 0;
  let penaltyBp = 0;
  let bonusBp = 0;
  let bonusCapped = false;
  let floor: PensionFloor = "none";
  let monthlyCents = statutoryCents;

  if (ageMonths < referenceAgeMonths) {
    adjustment = "early";
    earlyRoute = hadFortyYearsAt60(input) ? "current" : "former";
    // The former regime counts from the normal age and then takes off 4 months for each year above 40
    // at the request (art. 36.º, n.os 4 and 5, in force until the end of 2018): the same months.
    adjustmentMonths = referenceAgeMonths - ageMonths;
    penaltyBp = adjustmentMonths * EARLY_PENALTY_PER_MONTH_BP;
    const factorBp = earlyRoute === "former" ? rules.sustainabilityFactorBp : 10_000;
    monthlyCents = Math.round((statutoryCents * (10_000 - penaltyBp) * factorBp) / 100_000_000);
  } else {
    if (ageMonths > referenceAgeMonths) {
      adjustment = "late";
      // The bonus counts from the month of the personal age (art. 37.º, n.º 3).
      adjustmentMonths = ageMonths - referenceAgeMonths;
      bonusBp = adjustmentMonths * lateBonusBp(input.years);
      const cap = Math.round((referenceCents * BONUS_CAP_PERCENT) / 100);
      const bonused = Math.round((statutoryCents * (10_000 + bonusBp)) / 10_000);
      // The cap never lowers a pension that is already above it.
      monthlyCents = Math.max(statutoryCents, Math.min(bonused, cap));
      bonusCapped = bonused > monthlyCents;
      bonusBp = Math.round(((monthlyCents / statutoryCents) - 1) * 10_000);
    }
    // The minimum does not apply to early retirement through the flexibilisation regime.
    const minimum = minimumPensionCents(input.year, input.years);
    if (monthlyCents < minimum) {
      monthlyCents = minimum;
      floor = "minimum";
    }
  }

  const withholdingCents = computeWithholdingCents(referenceCents, { region: "mainland", status: "single", dependants: 0 });
  const netPayCents = Math.max(
    0,
    Math.round(referenceCents * (1 - EMPLOYEE_SOCIAL_SECURITY_BP / 10_000)) - withholdingCents,
  );

  // Net against net: a pension pays IRS (pension table VIII) but no Social Security.
  const pensionWithholdingCents = computePensionWithholdingCents(monthlyCents);
  const netPensionCents = monthlyCents - pensionWithholdingCents;

  return {
    ok: true as const,
    result: {
      referenceCents, globalRateBp, statutoryCents, adjustment, earlyRoute, referenceAgeMonths, adjustmentMonths, penaltyBp, bonusBp, bonusCapped, floor,
      monthlyCents,
      replacementBp: Math.round((monthlyCents / referenceCents) * 10_000),
      netPayCents,
      pensionWithholdingCents,
      netPensionCents,
      gapCents: Math.max(0, netPayCents - netPensionCents),
    } satisfies StatePensionResult,
  };
}

/** The date the calculator sets against the one in the form: another retirement age. */
export interface StatePensionComparisonDate {
  ageYears: number;
  ageMonths: number;
}

/** The second date's own fields, so its messages never land on the form's age fields. */
export type StatePensionComparisonField = "compareAgeYears" | "compareAgeMonths";
export type StatePensionComparisonErrors = Partial<Record<StatePensionComparisonField, FieldError>>;

const EXAMPLE_PERSONAL_AGE = personalAgeMonths(STATE_PENSION_EXAMPLE.year, STATE_PENSION_EXAMPLE.years);

/** The example's own age without penalty, as the comparison date the page starts from. */
export const STATE_PENSION_COMPARISON_EXAMPLE: StatePensionComparisonDate = {
  ageYears: Math.floor(EXAMPLE_PERSONAL_AGE / 12),
  ageMonths: EXAMPLE_PERSONAL_AGE % 12,
};

export type ComparisonSide = "entered" | "alternative";

export interface StatePensionScenario {
  ageYears: number;
  ageMonths: number;
  /** The same age in months, which the break-even and the horizon work in. */
  ageInMonths: number;
  result: StatePensionResult;
  /** Months of pension received from this date to the horizon. */
  receivingMonths: number;
  /** Gross pension received from this date to the horizon, in cents of today's euros. */
  cumulativeCents: number;
}

export interface StatePensionComparison {
  /** The date in the form. */
  entered: StatePensionScenario;
  /** The date compared against it. */
  alternative: StatePensionScenario;
  /** The date that starts first; null when both dates are the same. */
  earlier: ComparisonSide | null;
  /**
   * Age, in months, at which the later date's cumulative pension reaches the earlier one's, so
   * that from then on it has paid out more in total; null when the two dates are the same or
   * that never happens before the horizon.
   */
  breakEvenAgeMonths: number | null;
  /** The date that has paid out more gross pension by the horizon. */
  ahead: ComparisonSide | "tie";
}

/**
 * Validates the comparison date on its own (the form's age has its own fields): 60 to 70, whole
 * months, and never more years of contributions than the age allows — the same career, claimed
 * at a different date, has to be reachable.
 */
export function validateComparisonDate(
  alternative: StatePensionComparisonDate,
  input: StatePensionInput,
): StatePensionComparisonErrors {
  const errors: StatePensionComparisonErrors = {};
  if (Number.isNaN(alternative.ageYears)) errors.compareAgeYears = "required";
  else if (alternative.ageYears < EARLIEST_AGE_MONTHS / 12) errors.compareAgeYears = "tooSmall";
  else if (alternative.ageYears > LATEST_AGE_MONTHS / 12) errors.compareAgeYears = "tooLarge";
  else if (!Number.isInteger(alternative.ageYears)) errors.compareAgeYears = "whole";
  else if (!Number.isNaN(input.years) && input.years > alternative.ageYears - 16) {
    errors.compareAgeYears = "tooLongForAge";
  }
  if (Number.isNaN(alternative.ageMonths)) errors.compareAgeMonths = "required";
  else if (alternative.ageMonths < 0) errors.compareAgeMonths = "tooSmall";
  else if (alternative.ageMonths > 11) errors.compareAgeMonths = "tooLarge";
  else if (!Number.isInteger(alternative.ageMonths)) errors.compareAgeMonths = "whole";
  else if (
    !errors.compareAgeYears &&
    alternative.ageYears * 12 + alternative.ageMonths > LATEST_AGE_MONTHS
  ) {
    errors.compareAgeMonths = "tooLarge";
  }
  return errors;
}

function scenario(result: StatePensionResult, date: StatePensionComparisonDate): StatePensionScenario {
  const ageInMonths = date.ageYears * 12 + date.ageMonths;
  const receivingMonths = Math.max(0, PENSION_HORIZON_AGE_MONTHS - ageInMonths);
  return {
    ageYears: date.ageYears,
    ageMonths: date.ageMonths,
    ageInMonths,
    result,
    receivingMonths,
    cumulativeCents: Math.round((result.monthlyCents * PENSION_PAYMENTS_PER_YEAR * receivingMonths) / 12),
  };
}

/**
 * Compares the form's retirement date with another one on the same salary and the same years of
 * contributions, so the two dates differ only in when the pension starts. Assumes the form's own
 * input is valid (computeStatePension reported no errors): an impossible comparison date is
 * returned under its own fields.
 */
export function compareStatePension(
  input: StatePensionInput,
  alternative: StatePensionComparisonDate,
): { ok: true; result: StatePensionComparison } | { ok: false; errors: StatePensionComparisonErrors } {
  const enteredOutcome = computeStatePension(input);
  if (!enteredOutcome.ok) return { ok: false as const, errors: {} };
  const errors = validateComparisonDate(alternative, input);
  if (Object.keys(errors).length > 0) return { ok: false as const, errors };
  // Whether the 40 years were there at 60 is a fact about the person: both dates share the form's answer.
  const alternativeOutcome = computeStatePension({ ...input, ...alternative, fortyYearsAt60: hadFortyYearsAt60(input) });
  if (!alternativeOutcome.ok) {
    return { ok: false as const, errors: alternativeOutcome.notOpen ? { compareAgeYears: "notOpen" } : errors };
  }

  const entered = scenario(enteredOutcome.result, input);
  const other = scenario(alternativeOutcome.result, alternative);
  if (entered.ageInMonths === other.ageInMonths) {
    return {
      ok: true as const,
      result: { entered, alternative: other, earlier: null, breakEvenAgeMonths: null, ahead: "tie" },
    };
  }

  const [earlier, later] =
    entered.ageInMonths < other.ageInMonths ? [entered, other] : [other, entered];
  // Payments per month cancel out of the comparison, so the totals are compared in 14ths of a
  // pension month: exact integers, no rounding along the way.
  const receivedBy = (side: StatePensionScenario, ageMonths: number) =>
    side.result.monthlyCents * Math.max(0, ageMonths - side.ageInMonths);

  let breakEvenAgeMonths: number | null = null;
  for (let age = later.ageInMonths + 1; age <= PENSION_HORIZON_AGE_MONTHS; age++) {
    if (receivedBy(later, age) >= receivedBy(earlier, age)) {
      breakEvenAgeMonths = age;
      break;
    }
  }

  const atHorizon = receivedBy(later, PENSION_HORIZON_AGE_MONTHS) - receivedBy(earlier, PENSION_HORIZON_AGE_MONTHS);
  const ahead: ComparisonSide | "tie" =
    atHorizon > 0 ? (later === entered ? "entered" : "alternative")
      : atHorizon < 0 ? (earlier === entered ? "entered" : "alternative")
        : "tie";

  return {
    ok: true as const,
    result: {
      entered,
      alternative: other,
      earlier: entered === earlier ? "entered" : "alternative",
      breakEvenAgeMonths,
      ahead,
    },
  };
}
