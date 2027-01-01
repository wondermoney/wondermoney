/**
 * The small-business VAT exemption of CIVA article 53(1) for taxpayers with their seat or
 * domicile in Portugal, in the wording of Decreto-Lei 35/2025 (published 24 March 2025; the new
 * regime applies from 1 July 2025 under its article 10). Checked on 2026-12-03 against the
 * consolidated CIVA (last amended by Lei 65/2026, 5 November 2026) and AT's
 * Ofício-Circulado 25062/2025, and on 2027-01-01 against the 2027 budget (Lei 71-D/2026), which
 * amends the lists of reduced rates (arts. 102 to 104) and not these articles.
 *
 * - Art. 53(1): exempt if no exports or related activities and last calendar year's turnover in
 *   Portugal did not pass €15,000. Art. 52-A/52-B define the turnover (net of VAT).
 * - Art. 53(5): someone starting uses the estimate for the current calendar year, no longer
 *   annualised (circular, point 13).
 * - Art. 58(2), (4), (5): the exemption ends from 1 January after a year above €15,000, at the
 *   moment the current year passes €15,000 by more than 25% (€18,750), or at the moment another
 *   condition stops being met; the change declaration is due within 15 working days.
 * - Art. 54(2): a taxpayer in the normal regime may switch only by declaring in January of the
 *   year after the one meeting the conditions, effective 1 January. Art. 55(3): after opting for
 *   VAT, five years in that regime. Art. 56(2): restart impediments.
 * Cross-border use (art. 53(2), 58-A to 58-D), one-off transactions (art. 53(6)) and the
 * indirect-methods route of art. 58(7) are outside the check.
 * Amounts enter in euros; comparisons are in integer cents.
 */
const civa = "https://info.portaldasfinancas.gov.pt/pt/informacao_fiscal/codigos_tributarios/civa_rep/Pages/";
export const VAT_EXEMPTION = {
  years: [2026, 2027] as const,
  regimeFrom: "2025-07-01",
  reviewed: "2027-01-01",
  thresholdCents: 1_500_000,
  toleranceBp: 2500,
  ceilingCents: 1_875_000,
  declarationWorkingDays: 15,
  optionYears: 5,
  restartMonths: 12,
  maxAmount: 10_000_000,
  sources: {
    code: "https://info.portaldasfinancas.gov.pt/pt/informacao_fiscal/codigos_tributarios/Cod_download/Documents/CIVA.pdf",
    cessation: `${civa}iva58.aspx`,
    entry: `${civa}iva54.aspx`,
    decree: "https://diariodarepublica.pt/dr/detalhe/decreto-lei/35-2025-912066244",
    circular: "https://info.portaldasfinancas.gov.pt/pt/informacao_fiscal/legislacao/instrucoes_administrativas/Documents/Oficio_circulado_25062_2025.pdf",
  },
} as const;

export type VatExemptionYear = typeof VAT_EXEMPTION.years[number];
export const VAT_STATUSES = ["exempt", "normal", "starting"] as const;
export type VatStatus = typeof VAT_STATUSES[number];

export interface VatExemptionInput {
  /** The calendar year being checked; "last year" is the one before it. */
  year: number;
  status: VatStatus;
  /** Last calendar year's turnover in Portugal, net of VAT. Only used when already exempt. */
  previousTurnover: number;
  /** This year's turnover in Portugal, net of VAT: billed or expected for the whole year; when starting, from the start date to 31 December. */
  currentTurnover: number;
  domiciledInPortugal: boolean;
  exports: boolean;
  /** Opted for the normal regime under art. 55 less than five years ago. */
  optedWithinFiveYears: boolean;
  /** Art. 56(2)(a): restarting within 12 months of ceasing while in a taxed regime. */
  restartedWithin12Months: boolean;
  /** Art. 56(2)(b): restarting the year after ceasing in a year above the threshold. */
  ceasedLastYearOverThreshold: boolean;
}

/** The page opens on this example; its year is the one in the page's title and description. */
export const VAT_EXEMPTION_EXAMPLE: VatExemptionInput = {
  year: 2027,
  status: "exempt",
  previousTurnover: 14_200,
  currentTurnover: 17_400,
  domiciledInPortugal: true,
  exports: false,
  optedWithinFiveYears: false,
  restartedWithin12Months: false,
  ceasedLastYearOverThreshold: false,
};

export type VatVerdict =
  | "exempt" | "exemptUntilYearEnd" | "lostDuringYear" | "lostFromJanuary" | "exportExcluded"
  | "canSwitch" | "staysNormal" | "optionLocked"
  | "startExempt" | "startNormal" | "restartBlocked"
  | "outOfScope";
/** This year: exempt all year, charging VAT, exempt until a moment in the year, or not assessed. */
export type VatThisYear = "exempt" | "normal" | "partial" | "unknown";
export type VatNextYear = "exempt" | "normal" | "canSwitch" | "unknown";
export type VatConditionId = "domicile" | "exports" | "previousYear" | "currentYear" | "switchYear" | "estimate" | "option" | "restart";
export type VatConditionStatus = "met" | "unmet" | "warning";
export type VatStepId =
  | "reviewYearEnd" | "chargeFromJanuary" | "declareByDeadline" | "chargeSinceJanuary" | "declareSinceJanuary"
  | "chargeFromInvoice" | "declareAfterInvoice" | "chargeFromExport" | "declareAfterExport"
  | "switchWindowOpens" | "switchWindowCloses" | "optionEnds" | "chargeFromStart";

export interface VatExemptionResult {
  verdict: VatVerdict;
  thisYear: VatThisYear;
  nextYear: VatNextYear;
  previousCents: number;
  currentCents: number;
  /** What this year can still add before passing €15,000 (which moves next year to VAT). */
  headroomThresholdCents: number;
  /** What this year can still add before passing €18,750 (which ends the exemption at once). */
  headroomCeilingCents: number;
  conditions: { id: VatConditionId; status: VatConditionStatus }[];
  /** ISO dates; null for a moment the visitor's own invoices decide. */
  steps: { id: VatStepId; date: string | null }[];
}

const DAY_MS = 86_400_000;
const toDay = (iso: string) => Date.parse(`${iso}T00:00:00Z`) / DAY_MS;
const toIso = (day: number) => new Date(day * DAY_MS).toISOString().slice(0, 10);

/** Easter Sunday (Gregorian computus, Meeus/Jones/Butcher) as an ISO date. */
function easter(year: number): string {
  const a = year % 19, b = Math.floor(year / 100), c = year % 100;
  const d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31), day = ((h + l - 7 * m + 114) % 31) + 1;
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

const FIXED_HOLIDAYS = ["01-01", "04-25", "05-01", "06-10", "08-15", "10-05", "11-01", "12-01", "12-08", "12-25"];

/** National public holidays (Código do Trabalho art. 234(1)); municipal holidays and Carnival are not included. */
export function isPortugueseHoliday(iso: string): boolean {
  if (FIXED_HOLIDAYS.includes(iso.slice(5))) return true;
  const sunday = toDay(easter(Number(iso.slice(0, 4))));
  return [sunday - 2, sunday, sunday + 60].includes(toDay(iso));
}

/** The date `count` working days after `from`, skipping weekends and national holidays. */
export function addWorkingDays(from: string, count: number): string {
  let day = toDay(from);
  let left = count;
  while (left > 0) {
    day += 1;
    const weekday = new Date(day * DAY_MS).getUTCDay();
    if (weekday !== 0 && weekday !== 6 && !isPortugueseHoliday(toIso(day))) left -= 1;
  }
  return toIso(day);
}

/**
 * The switch back to the exemption that is open in `month` ("YYYY-MM", Lisbon) for someone charging
 * VAT who checks that same year: art. 54(2) takes the declaration only in January, on the turnover of
 * the year before. Null when there is none to point to: the check of this year would only answer for
 * next January.
 */
export function openJanuarySwitch(input: Pick<VatExemptionInput, "status" | "year">, month: string):
  | { previousYear: VatExemptionYear; closes: string }
  | null {
  const previousYear = VAT_EXEMPTION.years.find((year) => year === input.year - 1);
  if (input.status !== "normal" || month !== `${input.year}-01` || !previousYear) return null;
  return { previousYear, closes: `${month}-31` };
}

const cents = (euros: number) => Math.round(euros * 100);
const validAmount = (value: number) => Number.isFinite(value) && value >= 0 && value <= VAT_EXEMPTION.maxAmount;

export function computeVatExemption(input: VatExemptionInput):
  | { ok: true; result: VatExemptionResult }
  | { ok: false; errors: Record<string, string> } {
  const errors: Record<string, string> = {};
  if (!VAT_EXEMPTION.years.includes(input.year as VatExemptionYear)) errors.year = "year";
  if (input.status === "exempt" && !validAmount(input.previousTurnover)) errors.previousTurnover = "amount";
  if (!validAmount(input.currentTurnover)) errors.currentTurnover = "amount";
  if (Object.keys(errors).length) return { ok: false, errors };

  const { thresholdCents, ceilingCents, declarationWorkingDays: days } = VAT_EXEMPTION;
  const year = input.year;
  const previousCents = input.status === "exempt" ? cents(input.previousTurnover) : 0;
  const currentCents = cents(input.currentTurnover);
  const yearEnd = `${year}-12-31`;
  const nextJanuary = `${year + 1}-01-01`;
  const met = (ok: boolean): VatConditionStatus => ok ? "met" : "unmet";

  const conditions: VatExemptionResult["conditions"] = [
    { id: "domicile", status: met(input.domiciledInPortugal) },
    { id: "exports", status: met(!input.exports) },
  ];
  if (input.status === "exempt") {
    conditions.push(
      { id: "previousYear", status: met(previousCents <= thresholdCents) },
      { id: "currentYear", status: currentCents <= thresholdCents ? "met" : currentCents <= ceilingCents ? "warning" : "unmet" },
    );
  } else if (input.status === "normal") {
    conditions.push(
      { id: "switchYear", status: met(currentCents <= thresholdCents) },
      { id: "option", status: met(!input.optedWithinFiveYears) },
    );
  } else {
    conditions.push(
      { id: "estimate", status: met(currentCents <= thresholdCents) },
      { id: "restart", status: met(!input.restartedWithin12Months && !input.ceasedLastYearOverThreshold) },
    );
  }

  const outcome = ((): Pick<VatExemptionResult, "verdict" | "thisYear" | "nextYear" | "steps"> => {
    if (!input.domiciledInPortugal) return { verdict: "outOfScope", thisYear: "unknown", nextYear: "unknown", steps: [] };
    const review = { id: "reviewYearEnd" as const, date: yearEnd };
    if (input.status === "exempt") {
      if (input.exports) {
        return { verdict: "exportExcluded", thisYear: "partial", nextYear: "normal", steps: [
          { id: "chargeFromExport", date: null }, { id: "declareAfterExport", date: null },
        ] };
      }
      if (previousCents > thresholdCents) {
        return { verdict: "lostFromJanuary", thisYear: "normal", nextYear: "normal", steps: [
          { id: "chargeSinceJanuary", date: `${year}-01-01` },
          { id: "declareSinceJanuary", date: addWorkingDays(`${year - 1}-12-31`, days) },
        ] };
      }
      if (currentCents > ceilingCents) {
        return { verdict: "lostDuringYear", thisYear: "partial", nextYear: "normal", steps: [
          { id: "chargeFromInvoice", date: null }, { id: "declareAfterInvoice", date: null },
        ] };
      }
      if (currentCents > thresholdCents) {
        return { verdict: "exemptUntilYearEnd", thisYear: "exempt", nextYear: "normal", steps: [
          { id: "chargeFromJanuary", date: nextJanuary },
          { id: "declareByDeadline", date: addWorkingDays(yearEnd, days) },
        ] };
      }
      return { verdict: "exempt", thisYear: "exempt", nextYear: "exempt", steps: [review] };
    }
    const switchSteps = [
      { id: "switchWindowOpens" as const, date: nextJanuary },
      { id: "switchWindowCloses" as const, date: `${year + 1}-01-31` },
    ];
    if (input.status === "normal") {
      if (input.exports || currentCents > thresholdCents) return { verdict: "staysNormal", thisYear: "normal", nextYear: "normal", steps: [review] };
      if (input.optedWithinFiveYears) return { verdict: "optionLocked", thisYear: "normal", nextYear: "normal", steps: [{ id: "optionEnds", date: null }] };
      return { verdict: "canSwitch", thisYear: "normal", nextYear: "canSwitch", steps: switchSteps };
    }
    if (input.exports || currentCents > thresholdCents) {
      return { verdict: "startNormal", thisYear: "normal", nextYear: "normal", steps: [{ id: "chargeFromStart", date: null }] };
    }
    if (input.restartedWithin12Months || input.ceasedLastYearOverThreshold) {
      return { verdict: "restartBlocked", thisYear: "normal", nextYear: "canSwitch", steps: [{ id: "chargeFromStart", date: null }, ...switchSteps] };
    }
    return { verdict: "startExempt", thisYear: "exempt", nextYear: "exempt", steps: [review] };
  })();

  return {
    ok: true,
    result: {
      ...outcome,
      previousCents,
      currentCents,
      headroomThresholdCents: Math.max(0, thresholdCents - currentCents),
      headroomCeilingCents: Math.max(0, ceilingCents - currentCents),
      conditions,
    },
  };
}
