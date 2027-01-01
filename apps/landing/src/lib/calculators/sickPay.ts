import {
  EMPLOYEE_SOCIAL_SECURITY_BP,
  computeNetSalary,
  computeWithholdingCents,
  type AllowanceSchedule,
} from "./payroll";
import { RMMG_CENTS } from "./data/minimumWage";

/**
 * Subsídio de doença for employees (DL 28/2004 as amended), 2026 values from the Segurança Social
 * Guia Prático Subsídio de Doença (ISS 5001, v4.55, 23 October 2026). Educational estimate.
 * Arts. 16 and 17 checked on 2026-11-20 against the Diário da República consolidated text (art. 17 last
 * amended by art. 9 of DL 133/2012).
 */
export const SICK_PAY_SOURCES = {
  guide: "https://www.seg-social.pt/ptss/pssd/documento/cmdde8gsx000qi12yzi40plc6",
  law: "https://diariodarepublica.pt/dr/legislacao-consolidada/decreto-lei/2004-34545075",
} as const;

/** Years of sick leave covered: the year sets the minimum wage behind the daily floor. */
export const SICK_PAY_YEARS = [2026, 2027] as const;
export type SickPayYear = (typeof SICK_PAY_YEARS)[number];

/** Daily floor (art. 19.º, n.º 1): 30% of the daily minimum wage, 9.20 euros in 2026 and 9.70 in 2027. */
export const minDailyCents = (year: SickPayYear) => Math.round((RMMG_CENTS[year] * 30) / 100 / 30);
export const WAITING_DAYS = 3;
export const MAX_SICK_DAYS = 1095;
/**
 * +5 points on the 55% and 60% bands (art. 17(1) DL 28/2004) when "uma das seguintes situações" applies: (a) the
 * reference pay is at or below this monthly value, (b) the household has 3 or more descendants, or (c) the
 * household has descendants receiving the disability bonus of the family allowance ("bonificação por deficiência
 * do abono de família para crianças e jovens"). The conditions are alternatives, and art. 17(3) makes the increases
 * non-cumulative, so the 5 points are added once whichever conditions apply. Art. 17(1)(a) and (2) state 500 euros;
 * art. 17(4) says the figure is updated with the IAS, but no act publishing an updated figure was found and the
 * Segurança Social guide in force (ISS 5001 v4.55, 23 October 2026) still states "igual ou inferior a 500,00€", so
 * 500 is kept.
 */
export const INCREASE_POINTS = 5;
export const INCREASE_MAX_REFERENCE_MONTHLY_CENTS = 50_000;
export const INCREASE_MIN_DESCENDANTS = 3;
/**
 * Art. 17(2) DL 28/2004 (wording of art. 9 of DL 133/2012): above that 500 euro reference pay, the daily benefit at 55%
 * and 60% cannot be lower than the increased benefit (60% and 65%) computed on a reference pay of 500 euros a month.
 */
export const FLOOR_REFERENCE_MONTHLY_CENTS = INCREASE_MAX_REFERENCE_MONTHLY_CENTS;
/**
 * The art. 17(2) floor in cents a day for a 55% or 60% band: the increased percentage applied to 500 euros a month.
 * It follows the same rounding as the benefit itself (daily reference pay to the cent first), so a reference pay
 * just above 500 never pays less than 500 does.
 */
export const floorDailyCents = (percent: number) =>
  Math.round((Math.round(FLOOR_REFERENCE_MONTHLY_CENTS / 30) * (percent + INCREASE_POINTS)) / 100);

export interface SickBand { fromDay: number; toDay: number; percent: number }
export const SICK_BANDS: readonly SickBand[] = [
  { fromDay: 1, toDay: 30, percent: 55 },
  { fromDay: 31, toDay: 90, percent: 60 },
  { fromDay: 91, toDay: 365, percent: 70 },
  { fromDay: 366, toDay: MAX_SICK_DAYS, percent: 75 },
];

export const SICK_PAY_LIMITS = { grossMonthly: 100_000, sickDays: MAX_SICK_DAYS, dependants: 10 } as const;
export type SickPayField = "grossMonthly" | "sickDays" | "dependants";
type FieldError = "required" | "tooSmall" | "tooLarge" | "whole";

export interface SickPayInput {
  /** Year of the sick leave. */
  year: SickPayYear;
  /** Gross monthly salary in euros. */
  grossMonthly: number;
  /** `twelfths`: the salary already includes the holiday and Christmas allowances. */
  allowances: AllowanceSchedule;
  /** Days of sick leave on the certificate, counted from the first day. */
  sickDays: number;
  /** Hospital stay or outpatient surgery: paid from day 1, no waiting period. */
  hospitalisation: boolean;
  /** Descendants up to 16 (or 24 with family allowance) in the household. */
  dependants: number;
  /** A descendant in the household receives the disability bonus on child benefit (art. 17(1)(c) DL 28/2004). */
  disabilityBonus: boolean;
}

export const SICK_PAY_EXAMPLE: SickPayInput = {
  year: 2027, grossMonthly: 1500, allowances: "fourteen", sickDays: 45, hospitalisation: false, dependants: 0, disabilityBonus: false,
};

export function validateSickPay(input: SickPayInput): Partial<Record<SickPayField, FieldError>> {
  const errors: Partial<Record<SickPayField, FieldError>> = {};
  const check = (field: SickPayField, value: number, min: number, max: number, whole = false) => {
    if (Number.isNaN(value)) errors[field] = "required";
    else if (value < min) errors[field] = "tooSmall";
    else if (value > max) errors[field] = "tooLarge";
    else if (whole && !Number.isInteger(value)) errors[field] = "whole";
  };
  check("grossMonthly", input.grossMonthly, 0.01, SICK_PAY_LIMITS.grossMonthly);
  check("sickDays", input.sickDays, 1, SICK_PAY_LIMITS.sickDays, true);
  check("dependants", input.dependants, 0, SICK_PAY_LIMITS.dependants, true);
  return errors;
}

export interface SickBandResult {
  fromDay: number;
  toDay: number;
  percent: number;
  /** Days of the leave that fall in this band. */
  days: number;
  waitingDays: number;
  paidDays: number;
  dailyCents: number;
  amountCents: number;
}

export interface SickPayResult {
  /** Reference remuneration per day (6 oldest of the last 8 months, without allowances, / 180). */
  referenceDailyCents: number;
  bands: SickBandResult[];
  waitingDays: number;
  paidDays: number;
  totalCents: number;
  /** Net pay lost on the waiting days: not paid by Segurança Social. */
  waitingNetPayCents: number;
  increaseApplied: boolean;
  /** The rule that decided the last band's amount: the daily minimum, the reference pay itself when it is lower, or a cap. */
  limit: "none" | "minimum" | "referencePay" | "netCap" | "floor";
  netMonthlyCents: number;
  /** Net pay lost in the first 30 days: over the days of leave when it is shorter, minus the benefit. */
  firstMonthGapCents: number;
  /** Average monthly shortfall over the whole leave; the whole loss when the leave is under a month. */
  averageMonthlyGapCents: number;
}

const toCents = (euros: number) => Math.round(euros * 100);

export function computeSickPay(input: SickPayInput) {
  const errors = validateSickPay(input);
  if (Object.keys(errors).length > 0) return { ok: false as const, errors };

  const grossCents = toCents(input.grossMonthly);
  // The reference pay excludes the holiday and Christmas allowances: strip them when they sit in the twelfths.
  const baseMonthlyCents = input.allowances === "twelfths" ? Math.round((grossCents * 12) / 14) : grossCents;
  const referenceDailyCents = Math.round(baseMonthlyCents / 30);
  const minimumCents = minDailyCents(input.year);

  // The benefit cannot exceed the net value of the reference pay (guide, section D1).
  const withholding = computeWithholdingCents(baseMonthlyCents, {
    region: "mainland", status: "single", dependants: input.dependants,
  });
  const netReferenceDailyCents = Math.max(
    0,
    Math.round((baseMonthlyCents - withholding - (baseMonthlyCents * EMPLOYEE_SOCIAL_SECURITY_BP) / 10_000) / 30),
  );

  // Art. 17(1) and (3): any one condition adds the 5 points, and they are added once however many apply.
  const increaseApplied =
    baseMonthlyCents <= INCREASE_MAX_REFERENCE_MONTHLY_CENTS
    || input.dependants >= INCREASE_MIN_DESCENDANTS
    || input.disabilityBonus;
  const waitingTotal = input.hospitalisation ? 0 : WAITING_DAYS;
  let limit: SickPayResult["limit"] = "none";

  const dailyFor = (percent: number) => {
    const pct = increaseApplied && percent <= 60 ? percent + INCREASE_POINTS : percent;
    let daily = Math.round((referenceDailyCents * pct) / 100);
    if (referenceDailyCents < minimumCents) {
      // Reference pay below the minimum: the benefit is the reference pay itself.
      daily = referenceDailyCents;
      limit = "referencePay";
    } else {
      // Art. 17(2): above 500 euros, the 55% and 60% bands are never below the increased benefit on 500 euros.
      const floor = percent <= 60 && baseMonthlyCents > FLOOR_REFERENCE_MONTHLY_CENTS ? floorDailyCents(percent) : 0;
      if (daily < floor) {
        daily = floor;
        limit = "floor";
      }
      if (daily < minimumCents) {
        daily = minimumCents;
        limit = "minimum";
      }
    }
    if (daily > netReferenceDailyCents && netReferenceDailyCents >= minimumCents) {
      daily = netReferenceDailyCents;
      limit = "netCap";
    }
    return daily;
  };

  const bands: SickBandResult[] = [];
  for (const band of SICK_BANDS) {
    const last = Math.min(band.toDay, input.sickDays);
    if (last < band.fromDay) continue;
    const days = last - band.fromDay + 1;
    const waitingEnd = Math.min(last, waitingTotal);
    const waitingDays = Math.max(0, waitingEnd - band.fromDay + 1);
    const paidDays = days - waitingDays;
    const dailyCents = dailyFor(band.percent);
    bands.push({
      percent: increaseApplied && band.percent <= 60 ? band.percent + INCREASE_POINTS : band.percent,
      fromDay: band.fromDay, toDay: last, days, waitingDays, paidDays, dailyCents, amountCents: paidDays * dailyCents,
    });
  }

  const waitingDays = bands.reduce((sum, band) => sum + band.waitingDays, 0);
  const totalCents = bands.reduce((sum, band) => sum + band.amountCents, 0);

  const net = computeNetSalary({
    grossMonthly: input.grossMonthly, region: "mainland", status: "single", dependants: input.dependants,
    mealDaily: 0, mealDays: 0, mealKind: "cash", allowances: input.allowances,
  });
  if (!net.ok) throw new Error("Net salary validation must accept validated sick pay input");
  const netMonthlyCents = Math.round(net.result.annual.netCents / 12);

  const firstBand = bands[0];
  const firstMonthDays = Math.min(30, input.sickDays);
  // The first band covers days 1 to 30, so the first month is always inside it.
  const firstMonthBenefit = firstBand.paidDays * firstBand.dailyCents;
  const firstMonthGapCents = Math.max(0, Math.round((netMonthlyCents * firstMonthDays) / 30) - firstMonthBenefit);
  const months = input.sickDays / 30;

  return {
    ok: true as const,
    result: {
      referenceDailyCents, bands, waitingDays,
      paidDays: input.sickDays - waitingDays,
      totalCents,
      waitingNetPayCents: Math.round((netMonthlyCents * waitingDays) / 30),
      increaseApplied, limit, netMonthlyCents,
      firstMonthGapCents,
      averageMonthlyGapCents: months < 1
        ? firstMonthGapCents
        : Math.max(0, Math.round(netMonthlyCents - totalCents / months)),
    } satisfies SickPayResult,
  };
}
