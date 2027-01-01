/**
 * Twelve months of a freelancer's variable income (recibos verdes, simplified regime), January to
 * December of the chosen year, 2026 or 2027, on that year's rules: the contributions from
 * recibosVerdes.ts and the brackets from the Category B rules. Every sum is in integer cents.
 *
 * - Social Security follows the real quarterly schedule (recibosVerdes.ts): the contribution of
 *   each month is 21.4% of a third of 70% of the services received in the quarter before, with
 *   the €20 minimum and the 12 × IAS cap of the year's IAS. January–March therefore rest on October–December of
 *   the year before. Each month's contribution is paid between the 10th and the 20th of the next
 *   month. A first year of activity (the first 12 months, ISS guide 1009, section D1) owes none.
 * - The IRS estimate: the year's receipts times the activity's coefficient (CIRS art. 31(1)(b) and
 *   (c)), less the year's contributions above 10% of the receipts (art. 31(2), through the
 *   Category B engine), taxed on the year's brackets (art. 68, payroll.ts). It leaves out deductions
 *   from tax, joint filing, other income, the art. 31(10) start-of-activity cuts (their
 *   conditions, the tax year of the start and no employment or pension income, are not the Social
 *   Security exemption's) and the art. 31(13) add-back: it is a reserve, not the assessment.
 * - Withholding (art. 101(1)): a client with organised accounts keeps 23% of each receipt for the
 *   art. 151 professions, 11.5% for other services. Below the art. 53 CIVA threshold (€15,000)
 *   the freelancer may opt out (art. 101-B(1)(a) and (2)); at or above it, not. Left unset, the
 *   planner assumes withholding at the activity's rate when the year's receipts reach the
 *   threshold, and none below it. Withholding is cash that never arrives: it comes off each
 *   month, counts against the estimate, and only the rest is reserved, spread evenly over the
 *   twelve months. Withholding above the estimate is the refund of the next year's assessment.
 *   These are the rates of art. 101, not the withholding tables for employment income. Lei n.º
 *   71-D/2026, art. 92, adds n.º 14 from 2027: the 23% is adjusted to the income of the year, "nos
 *   termos a definir por portaria". None was found on 2027-01-01, so 2027 keeps the 23%, and the
 *   planner says so. Update it when that order is published.
 * - The headline is the monthly set-aside: the year's contributions plus the IRS reserve, over 12.
 *   The opening buffer covers the lowest cumulative balance after the baseline expenses.
 */
import { toBudgetAmount, type HouseholdBudgetParams } from "./householdBudget";
import { IAS_SOURCES } from "./data/ias";
import { annualBracketTaxCents } from "./payroll";
import {
  CATEGORY_B_INCOME_YEARS,
  CATEGORY_B_REGIME_SOURCES,
  CATEGORY_B_REGIME_YEAR,
  CATEGORY_B_RULES,
  contributionsAboveFloorCents,
  type CategoryBIncomeYear,
} from "./categoryBRegime";
import { computeRecibosVerdes, RECIBOS_VERDES_2026 } from "./recibosVerdes";
import { VAT_EXEMPTION } from "./vatExemption";

/** CIRS art. 31(1): (b) professions in the art. 151 table, (c) other services. Basis points. */
export const FREELANCER_COEFFICIENTS_BP = { listed: 7500, other: 3500 } as const;
export type FreelancerActivity = keyof typeof FREELANCER_COEFFICIENTS_BP;
export const FREELANCER_ACTIVITIES = ["listed", "other"] as const satisfies readonly FreelancerActivity[];

/** CIRS art. 101(1): (b) 23% for the art. 151 professions, (c) 11.5% for other services. Basis points. */
export const FREELANCER_WITHHOLDING_BP = { none: 0, full: 2300, reduced: 1150 } as const;
export type FreelancerWithholding = keyof typeof FREELANCER_WITHHOLDING_BP;
export const FREELANCER_WITHHOLDINGS = ["none", "full", "reduced"] as const satisfies readonly FreelancerWithholding[];
/** CIRS art. 101-B(1)(a): the opt-out from withholding ends at the CIVA art. 53 threshold. */
export const FREELANCER_WITHHOLDING_THRESHOLD_CENTS = VAT_EXEMPTION.thresholdCents;

/**
 * The withholding to assume when none was chosen: the activity's art. 101(1) rate once the year's
 * receipts reach the opt-out threshold, none below it.
 */
export function defaultWithholding(receiptsCents: number, activity: FreelancerActivity): FreelancerWithholding {
  if (receiptsCents < FREELANCER_WITHHOLDING_THRESHOLD_CENTS) return "none";
  return activity === "other" ? "reduced" : "full";
}

/** The years the planner covers: the contribution rules and the IRS brackets follow the one chosen. */
export const FREELANCER_BUDGET_YEARS = CATEGORY_B_INCOME_YEARS;
export type FreelancerBudgetYear = CategoryBIncomeYear;
/** The year the planner starts from. */
export const FREELANCER_BUDGET_YEAR: FreelancerBudgetYear = CATEGORY_B_REGIME_YEAR;
/** The largest receipt a month counts, far above the Social Security cap. */
export const FREELANCER_MAX_MONTHLY = 1_000_000;

export type FreelancerBudgetParams = {
  /** The calendar year of the twelve months. */
  year: FreelancerBudgetYear;
  /** January to December: services received, before IRS withholding and excluding VAT, in euros. */
  receipts: readonly number[];
  /** Services received in October–December of the year before, in euros. */
  previousQuarter: number;
  /** Baseline household spending per month, in euros. */
  expenses: number;
  activity: FreelancerActivity;
  /** The first 12 months of activity: no Social Security contributions in the year. */
  exempt: boolean;
  /** What clients withhold from each receipt; unset follows defaultWithholding. */
  withholding?: FreelancerWithholding;
};

/** €6,000 of services a quarter, received €1,000, €2,000 and €3,000 across its three months. */
export const FREELANCER_BUDGET_EXAMPLE: Readonly<FreelancerBudgetParams> = {
  year: FREELANCER_BUDGET_YEAR,
  receipts: [1000, 2000, 3000, 1000, 2000, 3000, 1000, 2000, 3000, 1000, 2000, 3000],
  previousQuarter: 6000,
  expenses: 1400,
  activity: "listed",
  exempt: false,
};

export const FREELANCER_BUDGET_REVIEWED = "2027-01-01";

const CIRS = "https://info.portaldasfinancas.gov.pt/pt/informacao_fiscal/codigos_tributarios/cirs_rep/Pages";
export const FREELANCER_BUDGET_SOURCES = {
  socialSecurity: RECIBOS_VERDES_2026.guideUrl,
  coefficients: `${CIRS}/irs31.aspx`,
  brackets: `${CIRS}/irs68.aspx`,
  withholding: `${CIRS}/irs101.aspx`,
} as const;

/** The acts behind one year's own figures: the 2027 budget and the order that sets the IAS. */
export function freelancerYearSources(year: FreelancerBudgetYear): ReadonlyArray<{ readonly act: string; readonly url: string }> {
  const ias = IAS_SOURCES[year];
  return year === 2027 ? [{ act: "Lei n.º 71-D/2026", url: CATEGORY_B_REGIME_SOURCES.budget2027 }, ias] : [ias];
}

const cents = (value: number) => Math.round(Math.min(toBudgetAmount(value), FREELANCER_MAX_MONTHLY) * 100);

/** One quarterly figure as twelve months: a third of it each month, cents kept whole per quarter. */
export function spreadQuarterly(quarter: number): number[] {
  const total = Math.round(Math.min(toBudgetAmount(quarter), FREELANCER_MAX_MONTHLY * 3) * 100);
  const first = Math.floor(total / 3);
  const months = [first, first, total - 2 * first].map((value) => value / 100);
  return [...months, ...months, ...months, ...months];
}

/** The monthly contribution owed for a quarter's services, through the Recibos Verdes engine. */
function quarterlyContributionCents(year: FreelancerBudgetYear, servicesCents: number, declarationMonth: number): number {
  const calculation = computeRecibosVerdes({
    year,
    declarationMonth,
    // Above about €28,600 a quarter the 12 × IAS cap binds, so the engine's €1M limit changes nothing.
    services: Math.min(servicesCents, 100_000_000) / 100,
    goods: 0,
    category: "independent",
    situation: "ordinary",
    adjustment: 0,
  });
  if (!calculation.ok) throw new Error("Unexpected Recibos Verdes input");
  return calculation.result.monthlyCents;
}

export function computeFreelancerBudget(params: FreelancerBudgetParams) {
  const year = FREELANCER_BUDGET_YEARS.includes(params.year) ? params.year : FREELANCER_BUDGET_YEAR;
  const receipts = Array.from({ length: 12 }, (_, index) => cents(params.receipts[index] ?? 0));
  const expenses = cents(params.expenses);
  const activity: FreelancerActivity = FREELANCER_ACTIVITIES.includes(params.activity) ? params.activity : "listed";
  const coefficientBp = FREELANCER_COEFFICIENTS_BP[activity];

  const quarterServices = [
    cents(params.previousQuarter),
    ...[0, 3, 6].map((start) => receipts[start] + receipts[start + 1] + receipts[start + 2]),
  ];
  // The quarter declared in January, April, July and October sets that quarter's contributions.
  const contributions = [1, 4, 7, 10].map((declarationMonth, quarter) =>
    params.exempt ? 0 : quarterlyContributionCents(year, quarterServices[quarter], declarationMonth));
  const socialSecurityTotal = contributions.reduce((sum, value) => sum + value * 3, 0);

  const receiptsTotal = receipts.reduce((sum, value) => sum + value, 0);
  const grossTaxable = Math.round((receiptsTotal * coefficientBp) / 10_000);
  const contributionsDeduction = contributionsAboveFloorCents(receiptsTotal, grossTaxable, socialSecurityTotal);
  const taxableIncome = grossTaxable - contributionsDeduction;
  const irsTax = annualBracketTaxCents(taxableIncome, CATEGORY_B_RULES[year].irs.brackets);

  const withholding = params.withholding && FREELANCER_WITHHOLDINGS.includes(params.withholding)
    ? params.withholding
    : defaultWithholding(receiptsTotal, activity);
  const withheld = receipts.map((received) => Math.round((received * FREELANCER_WITHHOLDING_BP[withholding]) / 10_000));
  const withheldTotal = withheld.reduce((sum, value) => sum + value, 0);
  const irsReserve = Math.max(0, irsTax - withheldTotal);
  // Spread so each month is within a cent of a twelfth and the year adds up exactly.
  const reserveBy = (month: number) => Math.round((irsReserve * month) / 12);

  let cumulative = 0;
  let lowest = 0;
  const months = receipts.map((received, index) => {
    const number = index + 1;
    const socialSecurity = contributions[Math.floor(index / 3)];
    const reserve = reserveBy(number) - reserveBy(number - 1);
    const irs = withheld[index] + reserve;
    const balance = received - socialSecurity - irs - expenses;
    cumulative += balance;
    lowest = Math.min(lowest, cumulative);
    const budget: HouseholdBudgetParams = {
      incomes: [{ id: "receipts", amount: received / 100 }],
      expenses: [
        { id: "baseline", category: "other", amount: expenses / 100 },
        { id: "socialSecurity", category: "other", amount: socialSecurity / 100 },
        ...(withheld[index] > 0 ? [{ id: "irsWithheld", category: "other" as const, amount: withheld[index] / 100 }] : []),
        { id: "irsReserve", category: "other", amount: reserve / 100 },
      ],
    };
    return {
      month: number, receipts: received / 100, socialSecurity: socialSecurity / 100,
      withheld: withheld[index] / 100, irsReserve: reserve / 100, irs: irs / 100,
      expenses: expenses / 100, balance: balance / 100, cumulative: cumulative / 100, budget,
    };
  });

  return {
    year,
    months,
    receipts: receiptsTotal / 100,
    /** Receipts times the coefficient, before the art. 31(2) deduction. */
    grossTaxable: grossTaxable / 100,
    contributionsDeduction: contributionsDeduction / 100,
    taxableIncome: taxableIncome / 100,
    socialSecurity: socialSecurityTotal / 100,
    /** The estimated IRS for the year. */
    irs: irsTax / 100,
    withholding,
    withheld: withheldTotal / 100,
    /** What is left to set aside for IRS after the withholding. */
    irsReserve: irsReserve / 100,
    /** Withheld less the estimate: positive is the expected refund, negative what is left to pay. */
    settlement: (withheldTotal - irsTax) / 100,
    setAside: Math.round((socialSecurityTotal + irsReserve) / 12) / 100,
    expenses: (expenses * 12) / 100,
    balance: cumulative / 100,
    openingBuffer: Math.max(0, -lowest) / 100,
  };
}
