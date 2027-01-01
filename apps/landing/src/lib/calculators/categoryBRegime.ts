/**
 * Simplified regime against organised accounting for a single filer's category B services
 * income in mainland Portugal, in integer cents: the IRS and the Social Security contributions
 * of one year under each, the accountant under organised accounting, and which costs less.
 * Educational estimate, not tax advice. Every rule was read on the official texts on 2026-12-03,
 * and again on 2027-01-01 for the income of 2027 (CATEGORY_B_REGIME_SOURCES). The figures are kept
 * by income year in CATEGORY_B_RULES: the year's IAS, IRS brackets, surcharge and minimum existence.
 * The coefficients, shares, rates, the 20 EUR minimum and the 200 000 EUR limit are the same in both.
 *
 * Simplified regime (CIRS art. 31.º):
 * 1. Rendimento tributável = revenue × coefficient (n.º 1: a) 0,15 sales, restaurants and hotels,
 *    b) 0,75 the professions of the art. 151.º table, c) 0,35 other services).
 * 2. n.º 10: in the year the activity starts and the next, the b) and c) coefficients are cut by
 *    50 % and 25 %, unless the taxpayer has category A (employment) or H (pension) income in that
 *    year; a) is never cut. n.º 11 (no cut after a cessation less than five years before) is
 *    assumed not to apply.
 * 3. n.º 2 (b) and c) only): the Social Security contributions above 10 % of the gross income come
 *    off, up to the income left after the coefficient.
 * 4. n.º 13 (b) and c) only): 15 % of the gross income, less the larger of 8,54 × IAS (art. 25.º,
 *    n.º 1 a)) and the contributions n.º 2 did not deduct, less the business expenses, is added
 *    back when positive. With no contributions nothing is added below 4 587,09 / 15 % = 30 580,60
 *    in 2026 and 4 743,03 / 15 % = 31 620,20 in 2027.
 * 5. Social Security (Código Contributivo arts. 162.º, n.º 1 and 2, and 163.º): 21,4 % of 70 % of
 *    the services (20 % for sales, restaurants and hotels), a third of a quarter each month, at
 *    least 20 EUR and at most 12 × IAS a month, through computeRecibosVerdes with the year's
 *    revenue spread evenly over the quarters.
 *
 * Organised accounting (CIRS arts. 28.º and 32.º, simplified CIRC treatment):
 * 6. Lucro tributável = revenue − business expenses − the accountant's fee, a business expense
 *    that only this regime has; no depreciation, no other adjustment; never below zero.
 * 7. Social Security (Código Contributivo arts. 162.º, n.º 3, and 163.º, n.º 3 and 5): 21,4 % of a
 *    twelfth of the taxable profit a month, at least 1,5 × IAS and at most 12 × IAS. The law takes
 *    the previous year's profit; this estimate uses the same year's. n.º 3 sets that base, with its
 *    minimum, in October for the next calendar year, so 2027's was set in October 2026, when the
 *    IAS was 537,13: 805,70. 2026 keeps the 805,70 that guide 1009 v1.09 (January 2026) gives.
 *    n.º 5 caps the base "considerada em cada mês", so there each year uses its own IAS.
 *
 * Both regimes:
 * 8. The mínimo de existência (art. 70.º) for the art. 151.º professions only (n.º 2), with the
 *    category B specific deductions of n.º 5 b): what the coefficient, n.º 2 and n.º 10 take off in
 *    the simplified regime, none under organised accounting. Then the year's brackets (art. 68.º,
 *    payroll.ts) and the solidarity surcharge (art. 68.º-A), both through the IRS modules.
 *    From 2027 art. 70.º, n.º 2 is n.º 3, n.º 4 is n.º 5 and n.º 5 is n.º 6 (Lei n.º 71-D/2026).
 * 9. The first year of a first activity owes no contributions: the first enquadramento takes
 *    effect on the first day of the 12th month after the start (Código Contributivo art. 145.º,
 *    n.º 1), taken as a calendar year from January.
 *
 * Left out, and said in the guide: joint filing, other income and the deductions from tax (the
 * same under both regimes), IRS Jovem, autonomous taxation, depreciation, VAT, the 200 000 EUR
 * limit of art. 28.º, the Social Security exemptions for employees and pensioners, and the switch
 * to quarterly declarations an organised-accounting worker may ask for (art. 164.º, n.º 3), and
 * the spreading of cork and timber sales over five years (art. 31.º, n.º 19, from 2027).
 */
import { IAS_2026_CENTS, IAS_2027_CENTS, IAS_SOURCES } from "./data/ias";
import {
  IRS_ANNUAL_TABLES_2026,
  IRS_INCOME_RULES_2027,
  minimumExistenceAbatementCents,
  solidaritySurchargeCents,
} from "./irsAnnual";
import { annualBracketTaxCents, specificDeductionCents } from "./payroll";
import { computeRecibosVerdes, RECIBOS_VERDES_2026 } from "./recibosVerdes";

/** The calendar year of the income, which picks the rules. */
export const CATEGORY_B_INCOME_YEARS = [2026, 2027] as const;
export type CategoryBIncomeYear = (typeof CATEGORY_B_INCOME_YEARS)[number];
/** The income year the calculator and its guide start from. */
export const CATEGORY_B_REGIME_YEAR: CategoryBIncomeYear = 2027;
export const CATEGORY_B_REGIME_REVIEWED = "2027-01-01";

/** CIRS art. 31.º, n.º 1: b) the art. 151.º professions, c) other services, a) sales and hospitality. */
export const CATEGORY_B_ACTIVITIES = ["professional", "services", "sales"] as const;
export type CategoryBActivity = (typeof CATEGORY_B_ACTIVITIES)[number];
export const CATEGORY_B_COEFFICIENTS_BP: Readonly<Record<CategoryBActivity, number>> = {
  professional: 7500,
  services: 3500,
  sales: 1500,
};

export const CATEGORY_B_YEARS = ["first", "second", "later"] as const;
export type CategoryBYear = (typeof CATEGORY_B_YEARS)[number];
/** n.º 10: what is left of the b) and c) coefficients in the first and second year. */
const START_COEFFICIENT_SHARE_BP: Readonly<Record<CategoryBYear, number>> = { first: 5000, second: 7500, later: 10_000 };

/** The activities n.º 2, n.º 10 and n.º 13 apply to: alíneas b) and c). */
const SERVICE_ACTIVITIES: ReadonlySet<CategoryBActivity> = new Set(["professional", "services"]);

/** The fixed figures, the same for the income of 2026 and of 2027. */
const FIXED_RULES = {
  /** n.º 13: the share of the gross income that must be justified. */
  justifiedShareBp: 1500,
  /** n.º 2: contributions above this share of the gross income come off. */
  contributionsFloorBp: 1000,
  /**
   * Código Contributivo art. 163.º, n.º 3: the smallest monthly base under organised accounting,
   * 1,5 × the IAS of 2026 in both years (point 7 above).
   */
  organisedMinimumBaseCents: Math.round(IAS_2026_CENTS * 1.5),
  contributionRateBp: RECIBOS_VERDES_2026.rates.independent,
  /** CIRS art. 28.º, n.º 2: the simplified regime's ceiling on the previous year's income. */
  simplifiedLimitCents: 20_000_000,
} as const;

/** The rules of each income year. */
export const CATEGORY_B_RULES = {
  2026: {
    ...FIXED_RULES,
    iasCents: IAS_2026_CENTS,
    /** Art. 163.º, n.º 5: the largest monthly base. */
    maximumBaseCents: IAS_2026_CENTS * 12,
    irs: IRS_ANNUAL_TABLES_2026,
  },
  2027: {
    ...FIXED_RULES,
    iasCents: IAS_2027_CENTS,
    maximumBaseCents: IAS_2027_CENTS * 12,
    irs: IRS_INCOME_RULES_2027,
  },
} as const;

const CIRS = "https://info.portaldasfinancas.gov.pt/pt/informacao_fiscal/codigos_tributarios/cirs_rep/Pages";
export const CATEGORY_B_REGIME_SOURCES = {
  art25: `${CIRS}/irs25.aspx`,
  art28: `${CIRS}/irs28.aspx`,
  art31: `${CIRS}/irs31.aspx`,
  art32: `${CIRS}/irs32.aspx`,
  art68: `${CIRS}/irs68.aspx`,
  art70: `${CIRS}/irs70.aspx`,
  contributoryCode: "https://diariodarepublica.pt/dr/legislacao-consolidada/lei/2009-34514575",
  socialSecurityGuide: RECIBOS_VERDES_2026.guideUrl,
  /** The 2027 budget: its art. 92.º has the brackets, the surcharge and the minimum existence. */
  budget2027: "https://diariodarepublica.pt/dr/detalhe/lei/71-d-2026-1208661855",
  ias2027: IAS_SOURCES[2027].url,
  ias2026: IAS_SOURCES[2026].url,
} as const;

/** The largest amount a field takes, in euros. */
export const CATEGORY_B_MAX_AMOUNT = 1_000_000;

export interface CategoryBRegimeInput {
  /** The calendar year of the income: its rules apply. */
  incomeYear: CategoryBIncomeYear;
  /** Services invoiced in the year, before IRS withholding and without VAT, in euros. */
  revenue: number;
  activity: CategoryBActivity;
  /** Business expenses on e-fatura (and the other art. 31.º, n.º 13 b) to f) amounts), in euros. */
  expenses: number;
  /** The year of activity. */
  year: CategoryBYear;
  /** Employment or pension income in the same year, which stops the n.º 10 cut. */
  otherIncome: boolean;
  /** The accountant's fee for the year, in euros; NaN when not entered. */
  accountant: number;
}

export type CategoryBRegimeField = "revenue" | "expenses" | "accountant";
export type CategoryBRegimeError = "required" | "zero" | "negative" | "tooLarge";

export interface CategoryBRegimeBreakdown {
  /** Rendimento tributável (simplified) or lucro tributável (organised), before the art. 70.º abatement. */
  taxableCents: number;
  /** n.º 13 add-back; always 0 under organised accounting. */
  addBackCents: number;
  /** n.º 2 deduction of the contributions above 10 %; always 0 under organised accounting. */
  contributionsDeductionCents: number;
  minimumExistenceCents: number;
  /** Rendimento coletável. */
  coletavelCents: number;
  /** Brackets plus the solidarity surcharge. */
  irsCents: number;
  socialSecurityCents: number;
  accountantCents: number;
  totalCents: number;
}

export type CategoryBVerdict = "simplified" | "organised" | "same";

export interface CategoryBRegimeResult {
  simplified: CategoryBRegimeBreakdown;
  organised: CategoryBRegimeBreakdown;
  verdict: CategoryBVerdict;
  /** How much less the cheaper regime costs in the year. */
  differenceCents: number;
  /**
   * The smallest business expenses, with every other input as entered, at which organised
   * accounting costs no more than the simplified regime: 0 when it already does with none,
   * null when it does not even with expenses equal to the revenue.
   */
  breakEvenExpensesCents: number | null;
  /** The coefficient applied, after the n.º 10 cut, in basis points. */
  coefficientBp: number;
  startCutApplies: boolean;
  /** No contributions: the first year of a first activity. */
  contributionsDeferred: boolean;
  accountantEntered: boolean;
  /** Revenue above the art. 28.º ceiling, beyond which the simplified regime ends. */
  aboveSimplifiedLimit: boolean;
}

export const CATEGORY_B_REGIME_EXAMPLE: CategoryBRegimeInput = {
  incomeYear: CATEGORY_B_REGIME_YEAR,
  revenue: 30_000,
  activity: "professional",
  expenses: 3_000,
  year: "later",
  otherIncome: false,
  accountant: Number.NaN,
};

const toCents = (euros: number) => Math.round(euros * 100);

function amountError(value: number, { required, positive }: { required: boolean; positive?: boolean }): CategoryBRegimeError | undefined {
  if (!Number.isFinite(value)) return required ? "required" : undefined;
  if (value < 0) return "negative";
  if (positive && value === 0) return "zero";
  if (value > CATEGORY_B_MAX_AMOUNT) return "tooLarge";
  return undefined;
}

export function validateCategoryBRegime(input: CategoryBRegimeInput): Partial<Record<CategoryBRegimeField, CategoryBRegimeError>> {
  const errors: Partial<Record<CategoryBRegimeField, CategoryBRegimeError>> = {};
  const revenue = amountError(input.revenue, { required: true, positive: true });
  const expenses = amountError(input.expenses, { required: false });
  const accountant = amountError(input.accountant, { required: false });
  if (revenue) errors.revenue = revenue;
  if (expenses) errors.expenses = expenses;
  if (accountant) errors.accountant = accountant;
  return errors;
}

/** The coefficient after the n.º 10 cut, and whether the cut applies. */
export function effectiveCoefficientBp(activity: CategoryBActivity, year: CategoryBYear, otherIncome: boolean) {
  const base = CATEGORY_B_COEFFICIENTS_BP[activity];
  const startCutApplies = SERVICE_ACTIVITIES.has(activity) && year !== "later" && !otherIncome;
  return {
    coefficientBp: startCutApplies ? Math.round((base * START_COEFFICIENT_SHARE_BP[year]) / 10_000) : base,
    startCutApplies,
  };
}

/**
 * Art. 31.º, n.º 2, for the b) and c) activities: the compulsory contributions above 10 % of the
 * gross income come off the income left after the coefficient, never below zero.
 */
export function contributionsAboveFloorCents(grossCents: number, netCents: number, contributionsCents: number): number {
  const floorCents = Math.round((grossCents * FIXED_RULES.contributionsFloorBp) / 10_000);
  return Math.min(Math.max(0, netCents), Math.max(0, contributionsCents - floorCents));
}

/** A year of simplified-regime contributions, revenue spread evenly over four quarters. */
export function simplifiedContributionsCents(
  revenueCents: number,
  activity: CategoryBActivity,
  incomeYear: CategoryBIncomeYear,
): number {
  const quarterCents = Math.round(revenueCents / 4);
  const quarter = quarterCents / 100;
  const calculation = computeRecibosVerdes({
    year: incomeYear,
    declarationMonth: 4,
    // Above about 28 600 EUR a quarter the 12 × IAS cap binds, so the engine's limit changes nothing.
    services: activity === "sales" ? 0 : Math.min(quarter, 1_000_000),
    goods: activity === "sales" ? Math.min(quarter, 1_000_000) : 0,
    category: "independent",
    situation: "ordinary",
    adjustment: 0,
  });
  if (!calculation.ok) throw new Error("Unexpected Recibos Verdes input");
  return calculation.result.monthlyCents * 12;
}

/** A year of organised-accounting contributions on a taxable profit (art. 163.º, n.º 3 and 5). */
export function organisedContributionsCents(profitCents: number, incomeYear: CategoryBIncomeYear): number {
  const rules = CATEGORY_B_RULES[incomeYear];
  const monthlyBase = Math.min(
    rules.maximumBaseCents,
    Math.max(rules.organisedMinimumBaseCents, Math.round(Math.max(0, profitCents) / 12)),
  );
  return Math.round((monthlyBase * rules.contributionRateBp) / 10_000) * 12;
}

/** IRS on a taxable income, with the art. 70.º abatement for the art. 151.º professions. */
function irsCents(a: Amounts, taxableCents: number, specificCents: number) {
  const { irs } = CATEGORY_B_RULES[a.incomeYear];
  const minimumExistenceCents = a.activity === "professional"
    ? Math.min(taxableCents, minimumExistenceAbatementCents(a.revenueCents, specificCents, irs))
    : 0;
  const coletavelCents = Math.max(0, taxableCents - minimumExistenceCents);
  return {
    minimumExistenceCents,
    coletavelCents,
    irsCents: annualBracketTaxCents(coletavelCents, irs.brackets) + solidaritySurchargeCents(coletavelCents, irs),
  };
}

interface Amounts {
  incomeYear: CategoryBIncomeYear;
  revenueCents: number;
  expensesCents: number;
  accountantCents: number;
  activity: CategoryBActivity;
  coefficientBp: number;
  contributionsDeferred: boolean;
}

function simplifiedRegime(a: Amounts): CategoryBRegimeBreakdown {
  const rules = CATEGORY_B_RULES[a.incomeYear];
  const services = SERVICE_ACTIVITIES.has(a.activity);
  const socialSecurityCents = a.contributionsDeferred
    ? 0
    : simplifiedContributionsCents(a.revenueCents, a.activity, a.incomeYear);
  const netCents = Math.round((a.revenueCents * a.coefficientBp) / 10_000);
  const contributionsDeductionCents = services
    ? contributionsAboveFloorCents(a.revenueCents, netCents, socialSecurityCents)
    : 0;
  const justified = services
    ? specificDeductionCents(rules.iasCents, socialSecurityCents - contributionsDeductionCents) + a.expensesCents
    : 0;
  const addBackCents = services
    ? Math.max(0, Math.round((a.revenueCents * rules.justifiedShareBp) / 10_000) - justified)
    : 0;
  const taxableCents = netCents - contributionsDeductionCents + addBackCents;
  const irs = irsCents(a, taxableCents, a.revenueCents - taxableCents);
  return {
    taxableCents, addBackCents, contributionsDeductionCents, ...irs, socialSecurityCents,
    accountantCents: 0,
    totalCents: irs.irsCents + socialSecurityCents,
  };
}

function organisedRegime(a: Amounts): CategoryBRegimeBreakdown {
  const profitCents = a.revenueCents - a.expensesCents - a.accountantCents;
  const taxableCents = Math.max(0, profitCents);
  const socialSecurityCents = a.contributionsDeferred ? 0 : organisedContributionsCents(profitCents, a.incomeYear);
  const irs = irsCents(a, taxableCents, 0);
  return {
    taxableCents, addBackCents: 0, contributionsDeductionCents: 0, ...irs, socialSecurityCents,
    accountantCents: a.accountantCents,
    totalCents: irs.irsCents + socialSecurityCents + a.accountantCents,
  };
}

/** Organised accounting costs no more than the simplified regime with these expenses. */
const organisedWins = (a: Amounts, expensesCents: number) =>
  organisedRegime({ ...a, expensesCents }).totalCents <= simplifiedRegime({ ...a, expensesCents }).totalCents;

/**
 * The smallest expenses, to the cent, at which organised accounting costs no more. The gap
 * narrows as expenses grow (organised accounting deducts each euro of them, the simplified
 * regime at most the part n.º 13 adds back), so a bisection over 0 to the revenue finds it.
 */
export function breakEvenExpensesCents(a: Amounts): number | null {
  if (organisedWins(a, 0)) return 0;
  if (!organisedWins(a, a.revenueCents)) return null;
  let low = 0;
  let high = a.revenueCents;
  while (high - low > 1) {
    const middle = Math.floor((low + high) / 2);
    if (organisedWins(a, middle)) high = middle;
    else low = middle;
  }
  return high;
}

export function computeCategoryBRegime(input: CategoryBRegimeInput):
  | { ok: true; result: CategoryBRegimeResult }
  | { ok: false; errors: Partial<Record<CategoryBRegimeField, CategoryBRegimeError>> } {
  const errors = validateCategoryBRegime(input);
  if (Object.keys(errors).length > 0) return { ok: false, errors };

  const incomeYear = CATEGORY_B_INCOME_YEARS.includes(input.incomeYear) ? input.incomeYear : CATEGORY_B_REGIME_YEAR;
  const activity = CATEGORY_B_ACTIVITIES.includes(input.activity) ? input.activity : "professional";
  const year = CATEGORY_B_YEARS.includes(input.year) ? input.year : "later";
  const { coefficientBp, startCutApplies } = effectiveCoefficientBp(activity, year, input.otherIncome);
  const accountantEntered = Number.isFinite(input.accountant);
  const amounts: Amounts = {
    incomeYear,
    revenueCents: toCents(input.revenue),
    expensesCents: Number.isFinite(input.expenses) ? toCents(input.expenses) : 0,
    accountantCents: accountantEntered ? toCents(input.accountant) : 0,
    activity,
    coefficientBp,
    contributionsDeferred: year === "first",
  };

  const simplified = simplifiedRegime(amounts);
  const organised = organisedRegime(amounts);
  const gap = simplified.totalCents - organised.totalCents;
  return {
    ok: true,
    result: {
      simplified,
      organised,
      verdict: gap > 0 ? "organised" : gap < 0 ? "simplified" : "same",
      differenceCents: Math.abs(gap),
      breakEvenExpensesCents: breakEvenExpensesCents(amounts),
      coefficientBp,
      startCutApplies,
      contributionsDeferred: amounts.contributionsDeferred,
      accountantEntered,
      aboveSimplifiedLimit: amounts.revenueCents > CATEGORY_B_RULES[incomeYear].simplifiedLimitCents,
    },
  };
}
