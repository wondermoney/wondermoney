/**
 * Portuguese annual IRS settlement (liquidação do IRS), in integer cents, for a mainland tax
 * resident whose income is employment income (category A) only. Educational estimate only.
 *
 * The figures are the ones the annual return (Modelo 3) applies to the income of 2026, delivered
 * in 2027. Every rule below was read on the Portal das Finanças' consolidated CIRS on 2026-12-01
 * (see IRS_ANNUAL_SOURCE_URLS), and the IAS is the 2026 one (Portaria n.º 480-A/2025/1, de 30 de
 * dezembro, EUR 537,13; the constant lives in data/ias.ts):
 *
 * 1. Rendimento coletável = gross employment income − specific deduction (art. 25.º: 8,54 × IAS,
 *    or the Social Security contributions when higher) − the minimum-existence abatement
 *    (art. 70.º, n.º 2, in its three income bands; none above 2,2 × 14 × IAS, n.º 4).
 * 2. Coleta = the 2026 annual brackets on it (art. 68.º, as amended by Decreto-Lei n.º 212/2026,
 *    the table kept in payroll.ts). The deductions of point 3 come off that coleta; the solidarity
 *    surcharge of art. 68.º-A (2,5 % above EUR 80 000, 5 % above EUR 250 000) is then added and is
 *    not reduced by them, so the panel can show both without the reader's sum going wrong.
 * 3. Deductions from tax, each with its cap: dependants by age (art. 78.º-A: 600 EUR each, 126 EUR
 *    more under 3 and 300 EUR more for the second and later under 6), general family expenses
 *    (art. 78.º-B: 35 % up to 250 EUR, 45 % up to 335 EUR in a single-parent household), health
 *    (art. 78.º-C), education (art. 78.º-D), rent and mortgage interest (art. 78.º-E, whose two
 *    limits rise for lower incomes), care homes (art. 84.º), alimony (art. 83.º-A) and the invoice
 *    deduction (art. 78.º-F). Their sum, except the first two, is capped by art. 78.º, n.º 7
 *    (no cap up to the first bracket, then a taper down to EUR 1 000 at EUR 80 000), lifted 5 % per
 *    dependant from the third (n.º 8); the total never exceeds the tax.
 * 4. To pay or to be refunded = tax due − the IRS withheld during the year (art. 78.º, n.º 2). Only
 *    the withholding, not the deductions, gives a refund when it is higher than the tax.
 *
 * 5. A two-holder household settles both ways from the same inputs (computeIrsAnnualCouple): two
 *    returns of their own, and the one return they may deliver together. Art. 69.º, n.º 1 and 3: the
 *    joint return's tax is the art. 68.º tax on half the couple's taxable income, doubled, and
 *    art. 68.º-A, n.º 3 does the same for the surcharge. Art. 78.º, n.º 14 a): in the separate
 *    regime every limit the Code refers to the household is halved for each of them, and n.º 9
 *    halves the dependants' allowance in the same way, while the joint return has the household's
 *    limits whole and its n.º 7 cap worked out on the half income (n.º 7's own words). Whether they
 *    may opt at all is art. 13.º, n.º 2 to 4 and n.º 8, art. 14.º, n.º 2 and art. 59.º, n.º 2: see
 *    jointFilingAvailable.
 *
 * IRS Jovem (2026, reviewed 2026-12-02): arts. 12.º-B and 22.º exempt the eligible share of
 * each holder's gross category A income, capped at 55 IAS, but retain it without deductions
 * for progression. The average rate on taxable plus exempt income applies only to taxable income.
 * Eligibility, income-year bands and official references are in irsJovem.ts.
 *
 * Not supported, and said on the page: category B and other income, pensions, the
 * regional parliaments' rates, the disability and ascendant deductions, the EUR 300 for a dependant
 * in shared custody (art. 78.º-A, n.º 1 b)), PPR, donations and the other tax benefits of art. 78.º,
 * n.º 1 k), the payments on account on other income, the expenses a dependant holds in their own
 * NIF (the page asks for them split half to each holder), and the withholding tables themselves
 * (payroll.ts). The engine takes the year's tables as one object, a filing mode and per-holder
 * inputs, including each holder's own IRS Jovem election.
 */

import {
  ANNUAL_IRS_BRACKETS_2026,
  ANNUAL_IRS_BRACKETS_2027,
  annualBracketTaxCents,
  specificDeductionCents,
  type AnnualIrsBrackets,
} from "./payroll";
import { IAS_2026_CENTS, IAS_2027_CENTS } from "./data/ias";
import { irsJovemExemptionCents, validIrsJovem, type IrsJovemInput } from "./irsJovem";

const CIRS = "https://info.portaldasfinancas.gov.pt/pt/informacao_fiscal/codigos_tributarios/cirs_rep/Pages";

/** The articles this settlement reads, each as the Portal das Finanças publishes it. */
export const IRS_ANNUAL_SOURCE_URLS = {
  art13: `${CIRS}/irs13.aspx`,
  art14: `${CIRS}/irs14.aspx`,
  art25: `${CIRS}/irs25.aspx`,
  art59: `${CIRS}/irs59.aspx`,
  art68: `${CIRS}/irs68.aspx`,
  art68a: `${CIRS}/irs68a.aspx`,
  art69: `${CIRS}/irs69.aspx`,
  art70: `${CIRS}/irs70.aspx`,
  art78: `${CIRS}/irs78.aspx`,
  art78a: `${CIRS}/irs78a.aspx`,
  art78b: `${CIRS}/irs78b.aspx`,
  art78c: `${CIRS}/irs78c.aspx`,
  art78d: `${CIRS}/irs78d.aspx`,
  art78e: `${CIRS}/irs78e.aspx`,
  art78f: `${CIRS}/irs78f.aspx`,
  art83a: `${CIRS}/irs83a.aspx`,
  art84: `${CIRS}/irs84.aspx`,
  ias: "https://diariodarepublica.pt/dr/detalhe/portaria/480-a-2025-993056222",
} as const;

/** The deduction from tax an expense gives: a rate of the expense, up to a limit. */
interface DeductionBand {
  /** Share of the expense deducted from tax, in basis points (1500 = 15 %). */
  readonly rateBp: number;
  /** Ceiling of the deduction itself, in cents. */
  readonly limitCents: number;
}

/** What the tax on one person's taxable income needs: arts. 68.º, 68.º-A and 70.º. */
export interface IrsIncomeRules {
  /** The annual brackets (art. 68.º, n.º 1). */
  readonly brackets: AnnualIrsBrackets;
  /**
   * Mínimo de existência (art. 70.º, n.º 1): the reference value is the larger of a fixed amount
   * (EUR 12 880 for 2026, EUR 13 580 for 2027) and 1,5 × 14 × IAS, and the abatement is not
   * available at all above 2,2 × 14 × IAS per taxpayer.
   */
  readonly minimumExistence: {
    readonly referenceCents: number;
    readonly exclusionPerTaxpayerCents: number;
  };
  readonly generalExpenses: DeductionBand;
  /** Solidarity surcharge (art. 68.º-A), on the part of the taxable income above each step. */
  readonly solidarity: {
    readonly fromCents: number;
    readonly topFromCents: number;
    readonly lowBp: number;
    readonly highBp: number;
  };
}

export interface IrsAnnualTables extends IrsIncomeRules {
  readonly year: number;
  /** The day every figure below was read on the official texts. */
  readonly reviewed: string;
  readonly iasCents: number;
  /** The general family expenses deduction in a single-parent household (art. 78.º-B, n.º 9). */
  readonly generalExpensesSingleParent: DeductionBand;
  readonly health: DeductionBand;
  readonly education: DeductionBand;
  /**
   * Rent (art. 78.º-E, n.º 1 a), n.º 4 and n.º 10), with its limit for lower incomes and the floor
   * n.º 10 puts under it.
   */
  readonly rent: DeductionBand & {
    readonly lowIncomeLimitCents: number;
    readonly minimumLimitCents: number;
  };
  /** Mortgage interest on loans of up to 2011 (art. 78.º-E, n.º 1 b)) and its raise (n.º 5). */
  readonly mortgageInterest: DeductionBand & { readonly lowIncomeLimitCents: number };
  readonly invoiceIva: DeductionBand;
  /** Care homes, home support and disability residences (art. 84.º). */
  readonly careHomes: DeductionBand;
  /** Alimony, which has a rate but no cap of its own (art. 83.º-A). */
  readonly alimony: { readonly rateBp: number };
  /** The fixed amount per dependant (art. 78.º-A, n.º 1 a)) and the extra amounts by age. */
  readonly dependantCents: number;
  readonly dependantUnder3ExtraCents: number;
  readonly dependantSecondUnder6ExtraCents: number;
  readonly dependantUnder3MaxAge: number;
  readonly dependantUnder6MaxAge: number;
  /**
   * The global cap on the deductions from tax (art. 78.º, n.º 7): none up to the first bracket,
   * a straight taper down to `floorCents` at `highFrom`, then the floor.
   */
  readonly deductionCap: {
    readonly highCents: number;
    readonly floorCents: number;
    readonly highFromCents: number;
  };
  /** The cap rises 5 % per dependant from the third one (art. 78.º, n.º 8), in basis points. */
  readonly capBoostPerDependantBp: number;
  readonly capBoostFromDependants: number;
}

/** The first bracket of the annual table (art. 68.º), which several deductions are keyed to. */
export const FIRST_BRACKET_UP_TO_CENTS = ANNUAL_IRS_BRACKETS_2026[0].upToCents;
/** The income band over which the art. 78.º-E limits taper, and the one art. 78.º, n.º 7 uses. */
const LOW_INCOME_TAPER_CEILING_CENTS = 3_000_000;
const DEDUCTION_CAP_TAPER_START_CENTS = 8_000_000;

export const IRS_ANNUAL_TABLES_2026: IrsAnnualTables = {
  year: 2026,
  reviewed: "2026-12-01",
  iasCents: IAS_2026_CENTS,
  brackets: ANNUAL_IRS_BRACKETS_2026,
  minimumExistence: {
    referenceCents: Math.max(1_288_000, 21 * IAS_2026_CENTS),
    exclusionPerTaxpayerCents: Math.round(30.8 * IAS_2026_CENTS),
  },
  generalExpenses: { rateBp: 3500, limitCents: 25_000 },
  generalExpensesSingleParent: { rateBp: 4500, limitCents: 33_500 },
  health: { rateBp: 1500, limitCents: 100_000 },
  education: { rateBp: 3000, limitCents: 80_000 },
  // Lei n.º 36/2024, de 7 de agosto, raises art. 78.º-E, n.º 1 a) from 600 to 800 EUR and n.º 4 a)
  // from 900 to 1 100 EUR, and its art. 3 phases that in at 50 % in 2025, 75 % in 2026 and 100 % in
  // 2027: 750 and 1 050 EUR for 2026 income (700 and 1 000 in 2025, 800 and 1 100 in 2027).
  // Decreto-Lei n.º 97/2026, de 20 de maio, adds n.º 10 (1 000 EUR), but its art. 15, n.º 1 applies
  // it from 2027 and sets 900 EUR for 2026; n.º 10 gives way to n.º 4 whenever that gives more, so
  // the 2026 cap is max(900, the n.º 4 taper). Both transitional norms are printed at the foot of
  // the consolidated art. 78.º-E on the Portal das Finanças, read on 2026-12-01.
  rent: { rateBp: 1500, limitCents: 75_000, lowIncomeLimitCents: 105_000, minimumLimitCents: 90_000 },
  mortgageInterest: { rateBp: 1500, limitCents: 29_600, lowIncomeLimitCents: 45_000 },
  invoiceIva: { rateBp: 1500, limitCents: 25_000 },
  careHomes: { rateBp: 2500, limitCents: 40_375 },
  alimony: { rateBp: 2000 },
  dependantCents: 60_000,
  dependantUnder3ExtraCents: 12_600,
  dependantSecondUnder6ExtraCents: 30_000,
  dependantUnder3MaxAge: 3,
  dependantUnder6MaxAge: 6,
  deductionCap: { highCents: 250_000, floorCents: 100_000, highFromCents: DEDUCTION_CAP_TAPER_START_CENTS },
  capBoostPerDependantBp: 500,
  capBoostFromDependants: 3,
  solidarity: { fromCents: 8_000_000, topFromCents: 25_000_000, lowBp: 250, highBp: 500 },
};

/**
 * The same rules for income from 1 January 2027, read on 2027-01-01 in Lei n.º 71-D/2026, de 31 de
 * dezembro, art. 92.º, which rewrites arts. 68.º, 68.º-A and 70.º: the surcharge starts at
 * EUR 89 995 and the fixed reference value is EUR 13 580, above 1,5 × 14 × IAS (EUR 11 663,19).
 * Art. 70.º, n.os 2 to 6 only move to n.os 3 to 7, and a new n.º 2 covers the autonomous regions.
 * Art. 78.º-B (EUR 250) isn't amended. The rest of the 2027 settlement isn't here: this calculator
 * stays on the income of 2026, declared in 2027.
 */
export const IRS_INCOME_RULES_2027: IrsIncomeRules = {
  brackets: ANNUAL_IRS_BRACKETS_2027,
  minimumExistence: {
    referenceCents: Math.max(1_358_000, 21 * IAS_2027_CENTS),
    exclusionPerTaxpayerCents: Math.round(30.8 * IAS_2027_CENTS),
  },
  generalExpenses: { rateBp: 3500, limitCents: 25_000 },
  solidarity: { fromCents: 8_999_500, topFromCents: 25_000_000, lowBp: 250, highBp: 500 },
};

/**
 * The abatement for the minimum existence (art. 70.º, n.º 2), in cents: the reference value less
 * the specific deduction and the general-expenses limit at the first bracket's rate, taken down
 * by 2,60 (or 1,35 past the band's ceiling) for each euro above the reference value. It is never
 * negative and never more than what is left of the gross income after the specific deduction
 * (n.º 2, alínea d)), and it does not exist above 2,2 × 14 × IAS (n.º 4).
 */
export function minimumExistenceAbatementCents(
  grossCents: number,
  specificCents: number,
  rules: IrsIncomeRules = IRS_ANNUAL_TABLES_2026,
): number {
  const ceiling = grossCents - specificCents;
  if (ceiling <= 0) return 0;
  if (grossCents > rules.minimumExistence.exclusionPerTaxpayerCents) return 0;

  const reference = rules.minimumExistence.referenceCents;
  const firstBracket = rules.brackets[0];
  const firstBracketCents = firstBracket.upToCents ?? 0;
  // The general-expenses limit expressed as income at the first bracket's rate (art. 70.º, n.º 2).
  const generalLimitIncome = (rules.generalExpenses.limitCents * 10_000) / firstBracket.rateBp;
  const bandCeiling =
    reference - generalLimitIncome / 3.6 + firstBracketCents / 3.6;

  let abatement: number;
  if (grossCents <= reference) {
    abatement = reference - specificCents - generalLimitIncome;
  } else if (grossCents <= bandCeiling) {
    abatement = reference - 2.6 * (grossCents - reference) - specificCents - generalLimitIncome;
  } else {
    abatement = bandCeiling - firstBracketCents - 1.35 * (grossCents - bandCeiling) - specificCents;
  }

  return Math.max(0, Math.min(Math.round(abatement), ceiling));
}

/** A cap on a deduction from tax, raised for lower taxable incomes (art. 78.º-E, n.º 4 and 5). */
function raisedLimitCents(limitCents: number, lowIncomeLimitCents: number, coletavelCents: number): number {
  if (coletavelCents <= FIRST_BRACKET_UP_TO_CENTS) return lowIncomeLimitCents;
  if (coletavelCents >= LOW_INCOME_TAPER_CEILING_CENTS) return limitCents;
  const share =
    (lowIncomeLimitCents - limitCents) *
    ((coletavelCents - FIRST_BRACKET_UP_TO_CENTS) / (LOW_INCOME_TAPER_CEILING_CENTS - FIRST_BRACKET_UP_TO_CENTS));
  return Math.round(lowIncomeLimitCents - share);
}

/**
 * The deduction per dependant (art. 78.º-A), in cents, from each dependant's age at 31 December:
 * 600 EUR each, 126 EUR more for a dependant of 3 or under (n.º 2, alínea a)) and 300 EUR more for
 * the second and later ones of 6 or under (n.º 3), the two extras never cumulative (n.º 4). A
 * missing age counts as over 6.
 *
 * The article does not say which dependant is the "second", so the ages are ordered oldest first
 * before the reduction: that never loses the household money (an under-6 child then takes the
 * 300 EUR where it can) and leaves the result the same however the ages were typed.
 */
export function dependantDeductionCents(
  ages: readonly number[],
  tables: IrsAnnualTables = IRS_ANNUAL_TABLES_2026,
): number {
  const adult = (value: number) => (Number.isFinite(value) ? value : Number.POSITIVE_INFINITY);
  const ordered = [...ages].sort((a, b) => adult(b) - adult(a));
  return ordered.reduce((total, age, index) => {
    const known = Number.isFinite(age);
    const under3 = known && age <= tables.dependantUnder3MaxAge ? tables.dependantUnder3ExtraCents : 0;
    const secondUnder6 =
      known && index >= 1 && age <= tables.dependantUnder6MaxAge ? tables.dependantSecondUnder6ExtraCents : 0;
    return total + tables.dependantCents + Math.max(under3, secondUnder6);
  }, 0);
}

/**
 * The general family expenses band (art. 78.º-B): 35 % up to 250 EUR, and 45 % up to 335 EUR in a
 * single-parent household (n.º 9).
 */
export function generalExpensesBand(
  singleParent: boolean,
  tables: IrsAnnualTables = IRS_ANNUAL_TABLES_2026,
): DeductionBand {
  return singleParent ? tables.generalExpensesSingleParent : tables.generalExpenses;
}

/**
 * The cap on the rent deduction for the year's tables, in cents: the n.º 4 taper of art. 78.º-E
 * (1 050 EUR down to 750 EUR in 2026), raised to n.º 10's figure for the year whenever the taper
 * falls below it (900 EUR in 2026, 1 000 EUR from 2027, by Decreto-Lei n.º 97/2026, art. 15, n.º 1).
 * It is its own wrapper because, unlike the mortgage-interest pair, this cap has that floor.
 */
export function rentLimitCents(coletavelCents: number, tables: IrsAnnualTables = IRS_ANNUAL_TABLES_2026): number {
  const tapered = raisedLimitCents(tables.rent.limitCents, tables.rent.lowIncomeLimitCents, coletavelCents);
  return Math.max(tapered, tables.rent.minimumLimitCents);
}

/** The cap on the mortgage-interest deduction (art. 78.º-E, n.º 1 b) and n.º 5), in cents. */
export function mortgageInterestLimitCents(
  coletavelCents: number,
  tables: IrsAnnualTables = IRS_ANNUAL_TABLES_2026,
): number {
  return raisedLimitCents(tables.mortgageInterest.limitCents, tables.mortgageInterest.lowIncomeLimitCents, coletavelCents);
}

/**
 * The global cap on the health, education, housing, care-home, alimony and invoice deductions
 * together (art. 78.º, n.º 7): none up to the first bracket, a taper from EUR 2 500 down to EUR 1 000 at
 * EUR 80 000, EUR 1 000 above it, and 5 % more per dependant from the third (n.º 8). Null means
 * no cap. The dependant and general-expenses deductions stay outside it.
 */
export function deductionLimitCents(
  coletavelCents: number,
  dependants: number,
  tables: IrsAnnualTables = IRS_ANNUAL_TABLES_2026,
): number | null {
  if (coletavelCents <= FIRST_BRACKET_UP_TO_CENTS) return null;

  const { highCents, floorCents, highFromCents } = tables.deductionCap;
  const limit =
    coletavelCents >= highFromCents
      ? floorCents
      : floorCents +
        ((highCents - floorCents) * (highFromCents - coletavelCents)) / (highFromCents - FIRST_BRACKET_UP_TO_CENTS);

  const boosted = dependants >= tables.capBoostFromDependants;
  const boostBp = boosted ? dependants * tables.capBoostPerDependantBp : 0;
  return Math.round((limit * (10_000 + boostBp)) / 10_000);
}

/** The solidarity surcharge on a taxable income (art. 68.º-A), in cents. */
export function solidaritySurchargeCents(
  coletavelCents: number,
  rules: IrsIncomeRules = IRS_ANNUAL_TABLES_2026,
): number {
  const { fromCents, topFromCents, lowBp, highBp } = rules.solidarity;
  if (coletavelCents <= fromCents) return 0;
  const low = Math.min(coletavelCents, topFromCents) - fromCents;
  const high = Math.max(0, coletavelCents - topFromCents);
  return Math.round((low * lowBp) / 10_000 + (high * highBp) / 10_000);
}

// The ceiling for every amount is high enough to reach art. 68.º-A's 250 000 EUR step, so the top
// surcharge the guide describes can be seen from the page.
export const IRS_ANNUAL_LIMITS = { amount: 1_000_000, dependants: 10 } as const;

export type IrsAnnualField =
  | "grossAnnual" | "withholding" | "socialSecurity" | "dependants" | "irsJovem"
  | "generalExpenses" | "health" | "education" | "rent" | "mortgageInterest" | "careHomes" | "alimony" | "invoiceIva";
/** The fields that hold an amount in euros (the dependants are ages, held apart). */
export type IrsAnnualAmountField = Exclude<IrsAnnualField, "dependants" | "irsJovem">;
type FieldError = "required" | "negative" | "tooLarge" | "whole" | "ineligible";

export interface IrsAnnualInput {
  irsJovem?: IrsJovemInput;
  /** Gross employment income of the year, in euros, before the specific deduction. */
  grossAnnual: number;
  /** The IRS actually withheld during the year (retenção na fonte), in euros. */
  withholding: number;
  /** The employee's Social Security contributions of the year, in euros (11 % for most). */
  socialSecurity: number;
  /** Each dependant's age at 31 December; a missing age counts as over 6. */
  dependantAges: number[];
  /** A single-parent household takes 45 % of the general expenses up to 335 EUR (art. 78.º-B, n.º 9). */
  singleParent: boolean;
  /** Expenses that give a deduction from tax, in euros, as the Portal das Finanças reports them. */
  generalExpenses: number;
  health: number;
  education: number;
  rent: number;
  mortgageInterest: number;
  careHomes: number;
  alimony: number;
  invoiceIva: number;
}

export interface IrsAnnualDeductions {
  dependantsCents: number;
  generalExpensesCents: number;
  healthCents: number;
  educationCents: number;
  rentCents: number;
  mortgageInterestCents: number;
  careHomesCents: number;
  alimonyCents: number;
  invoiceCents: number;
  /** The sum of the five capped ones, before art. 78.º, n.º 7. */
  cappedSumCents: number;
  /** That sum's cap for this income, or null when it has none. */
  limitCents: number | null;
  /** What the coleta actually loses: the sum above cut to the cap and to the coleta itself. */
  appliedCents: number;
  /** The deductions whose own cap cut them, with what the expense would have given uncapped. */
  cuts: ReadonlyArray<{ readonly field: CappedDeductionField; readonly requestedCents: number; readonly appliedCents: number }>;
}

/** The deductions with a cap of their own, which the page can name one by one. */
export type CappedDeductionField =
  | "generalExpenses" | "health" | "education" | "rent" | "mortgageInterest" | "careHomes" | "invoiceIva";

export interface IrsAnnualResult {
  /** Gross exempt income, included without deductions for progression (art. 22.º, n.º 7). */
  exemptCents: number;
  /** Taxable plus exempt income; determines the average art. 68.º rate. */
  progressionIncomeCents: number;
  grossCents: number;
  socialSecurityCents: number;
  specificDeductionCents: number;
  minimumExistenceAbatementCents: number;
  /** Rendimento coletável subject to tax, excluding the exempt income used for progression. */
  taxableIncomeCents: number;
  /** Coleta: the art. 68.º brackets on it, before the deductions from tax. */
  coletaCents: number;
  deductions: IrsAnnualDeductions;
  /** The coleta less the deductions from tax: art. 68.º's tax for the year. */
  taxAfterDeductionsCents: number;
  /** The art. 68.º-A surcharge, which the deductions do not reduce. */
  solidarityCents: number;
  /** IRS devido: the art. 68.º tax plus the surcharge. */
  taxCents: number;
  withholdingCents: number;
  /** Positive: still to pay. Negative: refunded. */
  balanceCents: number;
  /** The balance spread over 12 months, rounded to the cent. */
  monthlyBalanceCents: number;
  /** The tax as a share of the gross income, in basis points. */
  effectiveRateBp: number;
}

/** The worked example the page starts from and its guide walks through. */
export const IRS_ANNUAL_EXAMPLE: IrsAnnualInput = {
  grossAnnual: 21_000,
  withholding: 2_354.38,
  socialSecurity: 2_310,
  dependantAges: [9],
  singleParent: false,
  generalExpenses: 8_000,
  health: 800,
  education: 600,
  rent: 9_600,
  mortgageInterest: 0,
  careHomes: 0,
  alimony: 0,
  invoiceIva: 0,
};

/** A blank amount reads as zero, as in the site's other calculators; only the income is required. */
const amountCents = (euros: number) => (Number.isFinite(euros) ? Math.round(euros * 100) : 0);

/** The income is the one field that must be a number; every other amount may be left blank. */
function checkIncome(value: number): FieldError | undefined {
  if (!Number.isFinite(value) || value === 0) return "required";
  if (value < 0) return "negative";
  return value > IRS_ANNUAL_LIMITS.amount ? "tooLarge" : undefined;
}

function checkAmount(value: number): FieldError | undefined {
  if (!Number.isFinite(value)) return undefined;
  if (value < 0) return "negative";
  return value > IRS_ANNUAL_LIMITS.amount ? "tooLarge" : undefined;
}

export function validateIrsAnnual(input: IrsAnnualInput): Partial<Record<IrsAnnualField, FieldError>> {
  const errors: Partial<Record<IrsAnnualField, FieldError>> = {};
  const set = (field: IrsAnnualField, error: FieldError | undefined) => {
    if (error) errors[field] = error;
  };

  set("grossAnnual", checkIncome(input.grossAnnual));
  if (input.irsJovem && !validIrsJovem(input.irsJovem)) set("irsJovem", "ineligible");
  for (const field of ["withholding", "socialSecurity"] as const) {
    set(field, checkAmount(input[field]));
  }
  if (input.dependantAges.length > IRS_ANNUAL_LIMITS.dependants) set("dependants", "tooLarge");
  // An age can be left empty (a dependant over 6), but not be fractional or beyond a lifetime.
  const badAge = input.dependantAges.some(
    (age) => Number.isFinite(age) && (!Number.isInteger(age) || age < 0 || age > 120),
  );
  if (badAge) set("dependants", "whole");
  for (const field of ["generalExpenses", "health", "education", "rent", "mortgageInterest", "careHomes", "alimony", "invoiceIva"] as const) {
    set(field, checkAmount(input[field]));
  }
  return errors;
}

/**
 * How many returns a household files, which is what shapes every figure below: one return for a
 * single holder (`single`), one for each of the two holders (`separate`), or one for the two of
 * them together (`joint`, art. 59.º, n.º 2, and the quotient of art. 69.º).
 */
export type IrsFilingMode = "single" | "separate" | "joint";

/** The amounts, in cents, that a return's deduction rates are applied to. */
export interface IrsAnnualExpenses {
  readonly generalExpensesCents: number;
  readonly healthCents: number;
  readonly educationCents: number;
  readonly rentCents: number;
  readonly mortgageInterestCents: number;
  readonly careHomesCents: number;
  readonly alimonyCents: number;
  readonly invoiceCents: number;
}

/**
 * One holder's income side, before the household's deductions from tax: what arts. 25.º and 70.º
 * leave of the holder's own gross income for the brackets.
 */
export interface IrsAnnualHolderShare {
  readonly exemptCents: number;
  readonly grossCents: number;
  readonly socialSecurityCents: number;
  readonly specificDeductionCents: number;
  readonly minimumExistenceAbatementCents: number;
  /** Gross less the exempt part, the specific deduction and the abatement: what the brackets see. */
  readonly taxableIncomeCents: number;
  readonly withholdingCents: number;
  readonly expenses: IrsAnnualExpenses;
}

/** Half a limit, to the cent (art. 78.º, n.º 9, and n.º 14, alínea a)). */
const halved = (cents: number) => Math.round(cents / 2);

function expensesOf(input: {
  readonly generalExpenses: number;
  readonly health: number;
  readonly education: number;
  readonly rent: number;
  readonly mortgageInterest: number;
  readonly careHomes: number;
  readonly alimony: number;
  readonly invoiceIva: number;
}): IrsAnnualExpenses {
  return {
    generalExpensesCents: amountCents(input.generalExpenses),
    healthCents: amountCents(input.health),
    educationCents: amountCents(input.education),
    rentCents: amountCents(input.rent),
    mortgageInterestCents: amountCents(input.mortgageInterest),
    careHomesCents: amountCents(input.careHomes),
    alimonyCents: amountCents(input.alimony),
    invoiceCents: amountCents(input.invoiceIva),
  };
}

/** One holder, from the gross income down to the income the brackets see. */
function holderShare(
  holder: {
    readonly grossCents: number;
    readonly socialSecurityCents: number;
    readonly withholdingCents: number;
    /** Gross income exempt under art. 12.º-B, retained for progression. */
    readonly exemptCents: number;
    readonly expenses: IrsAnnualExpenses;
  },
  tables: IrsAnnualTables,
  abatementAvailable: boolean,
): IrsAnnualHolderShare {
  // Art. 25.º: the deduction is taken up to the income's amount, never past it.
  const exemptCents = Math.min(holder.grossCents, Math.max(0, holder.exemptCents));
  const nonExemptCents = holder.grossCents - exemptCents;
  const specificCents = Math.min(nonExemptCents, specificDeductionCents(tables.iasCents, holder.socialSecurityCents));
  // Art. 70.º, n.º 4, alínea a): the abatement is lost for every holder once the household's gross
  // income passes 2,2 × 14 × IAS per taxpayer, which is why it is decided for the whole return.
  const abatementCents = abatementAvailable
    ? Math.min(nonExemptCents - specificCents, minimumExistenceAbatementCents(holder.grossCents, specificCents, tables)) : 0;
  // The exempt part comes off the income, not off the deductions; the gross income still counts for
  // art. 70.º, n.º 4, whose n.º 5, alínea a) counts the income "ainda que isentos ou excluídos".
  const taxableIncomeCents = Math.max(0, holder.grossCents - exemptCents - specificCents - abatementCents);
  return {
    exemptCents,
    grossCents: holder.grossCents,
    socialSecurityCents: holder.socialSecurityCents,
    specificDeductionCents: specificCents,
    minimumExistenceAbatementCents: abatementCents,
    taxableIncomeCents,
    withholdingCents: holder.withholdingCents,
    expenses: holder.expenses,
  };
}

/**
 * One return's figures, from the holders' shares to the balance. The filing mode is the whole of
 * the difference between the three cases, and each of its two effects is a place in the CIRS:
 *
 * - `joint` divides the couple's taxable income by two before the brackets and doubles the tax
 *   (art. 69.º, n.º 1 and n.º 3), and does the same for the solidarity surcharge (art. 68.º-A,
 *   n.º 3); the deductions from tax are the household's, and art. 78.º, n.º 7's cap is worked out
 *   on that same half and applies once to the household.
 * - `separate` gives each holder a return of their own, in which every limit the Code refers to the
 *   household is halved (art. 78.º, n.º 14, alínea a)), and the dependants' allowance with them
 *   (n.º 9, the same dependant in two declarations).
 */
function settle(options: {
  readonly mode: IrsFilingMode;
  readonly holders: readonly IrsAnnualHolderShare[];
  readonly dependantsCents: number;
  readonly generalBand: DeductionBand;
  readonly dependants: number;
  readonly tables: IrsAnnualTables;
}): IrsAnnualFiling {
  const { mode, holders, dependants, generalBand, tables } = options;
  const quotient = mode === "joint";
  const halvesLimits = mode === "separate";

  const sum = (pick: (holder: IrsAnnualHolderShare) => number) => holders.reduce((total, holder) => total + pick(holder), 0);
  const grossCents = sum((holder) => holder.grossCents);
  const socialSecurityCents = sum((holder) => holder.socialSecurityCents);
  const specificDeductionCents = sum((holder) => holder.specificDeductionCents);
  const minimumExistenceAbatementCents = sum((holder) => holder.minimumExistenceAbatementCents);
  const taxableIncomeCents = sum((holder) => holder.taxableIncomeCents);
  const exemptCents = sum((holder) => holder.exemptCents);
  // Arts. 12.º-B(4), 22.º(4,7): include exempt income without deductions to determine the
  // average rate, then apply that rate only to the taxable income. Art. 69.º applies afterwards.
  const progressionIncomeCents = taxableIncomeCents + exemptCents;
  const withholdingCents = sum((holder) => holder.withholdingCents);
  const expenses: IrsAnnualExpenses = {
    generalExpensesCents: sum((holder) => holder.expenses.generalExpensesCents),
    healthCents: sum((holder) => holder.expenses.healthCents),
    educationCents: sum((holder) => holder.expenses.educationCents),
    rentCents: sum((holder) => holder.expenses.rentCents),
    mortgageInterestCents: sum((holder) => holder.expenses.mortgageInterestCents),
    careHomesCents: sum((holder) => holder.expenses.careHomesCents),
    alimonyCents: sum((holder) => holder.expenses.alimonyCents),
    invoiceCents: sum((holder) => holder.expenses.invoiceCents),
  };

  // Art. 69.º: in a joint return the brackets and the surcharge take half the couple's income, and
  // what they give is doubled. Every other return sees its own income whole.
  const bracketIncomeCents = quotient ? Math.round(progressionIncomeCents / 2) : progressionIncomeCents;
  const taxableQuotientCents = quotient ? Math.round(taxableIncomeCents / 2) : taxableIncomeCents;
  const scale = quotient ? 2 : 1;
  // Art. 68.º alone: the deductions from tax come off this, and art. 68.º-A is added afterwards.
  const coletaCents = progressionIncomeCents > 0
    ? Math.round(annualBracketTaxCents(bracketIncomeCents, tables.brackets) * scale * taxableIncomeCents / progressionIncomeCents) : 0;

  const cuts: Array<{ field: CappedDeductionField; requestedCents: number; appliedCents: number }> = [];
  const deductionOf = (
    field: CappedDeductionField,
    valueCents: number,
    deduction: { rateBp: number; limitCents: number },
  ) => {
    const requestedCents = Math.round((valueCents * deduction.rateBp) / 10_000);
    const limitCents = halvesLimits ? halved(deduction.limitCents) : deduction.limitCents;
    const appliedCents = Math.min(requestedCents, limitCents);
    if (appliedCents < requestedCents) cuts.push({ field, requestedCents, appliedCents });
    return appliedCents;
  };

  const generalExpensesCents = deductionOf("generalExpenses", expenses.generalExpensesCents, generalBand);
  const healthCents = deductionOf("health", expenses.healthCents, tables.health);
  const educationCents = deductionOf("education", expenses.educationCents, tables.education);
  const rentCents = deductionOf("rent", expenses.rentCents, {
    rateBp: tables.rent.rateBp,
    limitCents: rentLimitCents(taxableQuotientCents, tables),
  });
  const mortgageInterestCents = deductionOf("mortgageInterest", expenses.mortgageInterestCents, {
    rateBp: tables.mortgageInterest.rateBp,
    limitCents: mortgageInterestLimitCents(taxableQuotientCents, tables),
  });
  const careHomesCents = deductionOf("careHomes", expenses.careHomesCents, tables.careHomes);
  // Alimony has no cap of its own (art. 83.º-A), so it never appears in the capped lines.
  const alimonyCents = Math.round((expenses.alimonyCents * tables.alimony.rateBp) / 10_000);
  const invoiceCents = deductionOf("invoiceIva", expenses.invoiceCents, tables.invoiceIva);

  const cappedSumCents =
    healthCents + educationCents + rentCents + mortgageInterestCents + careHomesCents + alimonyCents + invoiceCents;
  // Art. 78.º, n.º 7: the cap is the household's, worked out on the income the brackets see (half of
  // the couple's in a joint return) and halved again in a separate one (n.º 14, alínea a)).
  const householdLimitCents = deductionLimitCents(taxableQuotientCents, dependants, tables);
  const limitCents =
    householdLimitCents === null ? null : halvesLimits ? halved(householdLimitCents) : householdLimitCents;
  const cappedCents = limitCents === null ? cappedSumCents : Math.min(cappedSumCents, limitCents);
  const deductionsWantedCents = options.dependantsCents + generalExpensesCents + cappedCents;
  const appliedCents = Math.min(deductionsWantedCents, coletaCents);
  const taxAfterDeductionsCents = coletaCents - appliedCents;
  const solidarityCents = solidaritySurchargeCents(taxableQuotientCents, tables) * scale;
  const taxCents = taxAfterDeductionsCents + solidarityCents;
  const balanceCents = taxCents - withholdingCents;

  return {
    mode,
    exemptCents,
    progressionIncomeCents,
    holders,
    bracketIncomeCents,
    grossCents,
    socialSecurityCents,
    specificDeductionCents,
    minimumExistenceAbatementCents,
    taxableIncomeCents,
    coletaCents,
    deductions: {
      dependantsCents: options.dependantsCents,
      generalExpensesCents,
      healthCents,
      educationCents,
      rentCents,
      mortgageInterestCents,
      careHomesCents,
      alimonyCents,
      invoiceCents,
      cappedSumCents,
      limitCents,
      appliedCents,
      cuts,
    },
    taxAfterDeductionsCents,
    solidarityCents,
    taxCents,
    withholdingCents,
    balanceCents,
    monthlyBalanceCents: Math.round(balanceCents / 12),
    effectiveRateBp: grossCents > 0 ? Math.round((taxCents * 10_000) / grossCents) : 0,
  } satisfies IrsAnnualFiling;
}

export function computeIrsAnnual(input: IrsAnnualInput, tables: IrsAnnualTables = IRS_ANNUAL_TABLES_2026) {
  const errors = validateIrsAnnual(input);
  if (Object.keys(errors).length > 0) return { ok: false as const, errors };

  const share = holderShare(
    {
      grossCents: amountCents(input.grossAnnual),
      socialSecurityCents: amountCents(input.socialSecurity),
      withholdingCents: amountCents(input.withholding),
      exemptCents: input.irsJovem ? irsJovemExemptionCents(amountCents(input.grossAnnual), input.irsJovem.year, 55 * tables.iasCents) : 0,
      expenses: expensesOf(input),
    },
    tables,
    true,
  );

  return {
    ok: true as const,
    result: settle({
      mode: "single",
      holders: [share],
      dependantsCents: dependantDeductionCents(input.dependantAges, tables),
      generalBand: generalExpensesBand(input.singleParent, tables),
      dependants: input.dependantAges.length,
      tables,
    }),
  };
}

/**
 * The situation of the two holders on 31 December, which is the one the law looks at (art. 13.º,
 * n.º 8, and the Modelo 3's own instructions: the civil status of 31 December is the one declared).
 */
export const IRS_ANNUAL_HOUSEHOLD_STATUSES = ["married", "uniaoDeFacto", "widowedInYear", "separated"] as const;
export type IrsAnnualHouseholdStatus = (typeof IRS_ANNUAL_HOUSEHOLD_STATUSES)[number];

/**
 * Whether the two holders may deliver one joint return for the year, and so whether the page has a
 * joint figure to print at all. Arts. 13.º, n.º 2 to 4, 14.º and 59.º, n.º 2:
 *
 * - spouses not judicially separated from each other, and unidos de facto, may **opt** for one
 *   return, both of them, in that declaration and for that year alone (art. 59.º, n.º 2, alíneas b)
 *   and c)). Nothing makes it compulsory;
 * - an união de facto counts for it when the two had a common fiscal domicile through the two years
 *   the Lei n.º 7/2001 asks for and through the tax year (art. 14.º, n.º 2);
 * - the widow or widower may opt for the year of the death and only that one (quadro 5A, field 04 of
 *   the Modelo 3), which is the one year in which the household survives the marriage;
 * - separated in fact (art. 63.º, n.º 3) or in law, or divorced, each of them is a household of their
 *   own (art. 13.º, n.º 4, alínea b)), and there is no option to model.
 */
export function jointFilingAvailable(status: IrsAnnualHouseholdStatus): boolean {
  return status === "married" || status === "uniaoDeFacto" || status === "widowedInYear";
}

/** The amount fields of one holder of a couple, in the order the form shows them. */
export const IRS_ANNUAL_HOLDER_AMOUNTS = [
  "grossAnnual",
  "socialSecurity",
  "withholding",
  "generalExpenses",
  "health",
  "education",
  "rent",
  "mortgageInterest",
  "careHomes",
  "alimony",
  "invoiceIva",
] as const;
export type IrsAnnualHolderField = (typeof IRS_ANNUAL_HOLDER_AMOUNTS)[number];

/** One holder of a couple: their own income, withholding, contributions and expenses. */
export type IrsAnnualHolderInput = {
  readonly [field in IrsAnnualHolderField]: number;
} & {
  readonly irsJovem?: IrsJovemInput;
};

export interface IrsAnnualCoupleInput {
  /** The holders' situation on 31 December (art. 13.º, n.º 8). */
  readonly status: IrsAnnualHouseholdStatus;
  /** The two holders, in the order the page shows them. One of them may have no income at all. */
  readonly holders: readonly [IrsAnnualHolderInput, IrsAnnualHolderInput];
  /** The household's dependants, shared by both returns: their ages at 31 December. */
  readonly dependantAges: readonly number[];
}

/** The couple's returns in one regime, with the household's totals for the comparison. */
export interface IrsAnnualTotals {
  readonly grossCents: number;
  readonly taxCents: number;
  readonly withholdingCents: number;
  /** Positive: the household still has to pay. Negative: it is refunded. */
  readonly balanceCents: number;
  readonly effectiveRateBp: number;
}

export interface IrsAnnualFiling extends IrsAnnualResult {
  readonly mode: IrsFilingMode;
  readonly holders: readonly IrsAnnualHolderShare[];
  /** The art. 68.º rate base, including exempt income; halved for joint filing (art. 69.º). */
  readonly bracketIncomeCents: number;
}

export interface IrsAnnualComparison {
  /** Whether the year allows one joint return at all (art. 59.º, n.º 2, and its neighbours). */
  readonly jointAvailable: boolean;
  /** The two returns of the separate regime, one per holder, in the holders' order. */
  readonly separate: readonly IrsAnnualFiling[];
  /** The one return of the joint regime, or null when the year has no such option. */
  readonly joint: IrsAnnualFiling | null;
  readonly totals: {
    readonly separate: IrsAnnualTotals;
    readonly joint: IrsAnnualTotals | null;
  };
  /** Joint less separate, in cents: negative when filing together costs the household less. */
  readonly differenceCents: number | null;
  readonly cheapest: "joint" | "separate" | "tie" | null;
}

export interface IrsAnnualCoupleErrors {
  readonly holders: ReadonlyArray<Partial<Record<IrsAnnualHolderField | "irsJovem", FieldError>>>;
  readonly dependants?: FieldError;
}

/**
 * The couple's form: every amount may be left blank (it reads as zero, so a holder with no income
 * needs nothing filled in) but none may be negative or past the ceiling, and the dependants follow
 * the single-holder rules.
 */
function holderErrors(holder: IrsAnnualHolderInput): Partial<Record<IrsAnnualHolderField | "irsJovem", FieldError>> {
  const errors: Partial<Record<IrsAnnualHolderField | "irsJovem", FieldError>> = {};
  if (holder.irsJovem && !validIrsJovem(holder.irsJovem)) errors.irsJovem = "ineligible";
  for (const field of IRS_ANNUAL_HOLDER_AMOUNTS) {
    const error = checkAmount(holder[field]);
    if (error) errors[field] = error;
  }
  return errors;
}

export function validateIrsAnnualCouple(input: IrsAnnualCoupleInput): IrsAnnualCoupleErrors {
  const holders = [holderErrors(input.holders[0]), holderErrors(input.holders[1])] as const;
  if (input.dependantAges.length > IRS_ANNUAL_LIMITS.dependants) return { holders, dependants: "tooLarge" };
  const badAge = input.dependantAges.some(
    (age) => Number.isFinite(age) && (!Number.isInteger(age) || age < 0 || age > 120),
  );
  return badAge ? { holders, dependants: "whole" } : { holders };
}

function filingTotals(filings: readonly IrsAnnualFiling[]): IrsAnnualTotals {
  const grossCents = filings.reduce((total, filing) => total + filing.grossCents, 0);
  const taxCents = filings.reduce((total, filing) => total + filing.taxCents, 0);
  const withholdingCents = filings.reduce((total, filing) => total + filing.withholdingCents, 0);
  return {
    grossCents,
    taxCents,
    withholdingCents,
    balanceCents: taxCents - withholdingCents,
    effectiveRateBp: grossCents > 0 ? Math.round((taxCents * 10_000) / grossCents) : 0,
  };
}

/**
 * A two-holder household, settled both ways from the same inputs: two returns of their own, and the
 * one return they may deliver together. Where the law gives them no option, the joint side is null
 * rather than a figure the visitor could not file, and the page says which years those are.
 *
 * The expenses are taken as each holder's own, which is how the page asks for them: in a separate
 * return art. 78.º, n.º 14, alínea b) applies the rates to each holder's own expenses plus 50 % of
 * the dependants', so the page asks for the dependants' expenses split half to each. In a joint
 * return the household's whole expense counts, n.º 14's split and halving do not apply, and the sum
 * of the two holders' figures is exactly that.
 */
export function computeIrsAnnualCouple(
  input: IrsAnnualCoupleInput,
  tables: IrsAnnualTables = IRS_ANNUAL_TABLES_2026,
) {
  const errors = validateIrsAnnualCouple(input);
  const failed =
    Object.keys(errors.holders[0]).length > 0 || Object.keys(errors.holders[1]).length > 0 || errors.dependants;
  if (failed) return { ok: false as const, errors };

  const grossCents = input.holders.map((holder) => amountCents(holder.grossAnnual)) as [number, number];
  // Art. 70.º, n.º 4, alínea a): the two incomes together are measured against 2,2 × 14 × IAS for each
  // of the two taxpayers, and one cent past it takes the abatement from both of them.
  const abatementAvailable =
    grossCents[0] + grossCents[1] <= tables.minimumExistence.exclusionPerTaxpayerCents * input.holders.length;
  const holders = input.holders.map((holder, index) =>
    holderShare(
      {
        grossCents: grossCents[index],
        socialSecurityCents: amountCents(holder.socialSecurity),
        withholdingCents: amountCents(holder.withholding),
        exemptCents: holder.irsJovem ? irsJovemExemptionCents(grossCents[index], holder.irsJovem.year, 55 * tables.iasCents) : 0,
        expenses: expensesOf(holder),
      },
      tables,
      abatementAvailable,
    ),
  );

  const dependantsCents = dependantDeductionCents(input.dependantAges, tables);
  const dependants = input.dependantAges.length;
  const jointAvailable = jointFilingAvailable(input.status);

  const separate = holders.map(
    (share) =>
      settle({
        mode: "separate",
        holders: [share],
        // Art. 78.º, n.º 9: the same dependant in both declarations is worth half to each of them.
        dependantsCents: halved(dependantsCents),
        generalBand: tables.generalExpenses,
        dependants,
        tables,
      }) satisfies IrsAnnualFiling,
  );
  const joint = jointAvailable
    ? settle({
        mode: "joint",
        holders,
        dependantsCents,
        generalBand: tables.generalExpenses,
        dependants,
        tables,
      })
    : null;

  const separateTotals = filingTotals(separate);
  const jointTotals = joint === null ? null : filingTotals([joint]);
  const differenceCents = jointTotals === null ? null : jointTotals.taxCents - separateTotals.taxCents;

  return {
    ok: true as const,
    comparison: {
      jointAvailable,
      separate,
      joint,
      totals: { separate: separateTotals, joint: jointTotals },
      differenceCents,
      cheapest:
        differenceCents === null
          ? null
          : differenceCents < 0
            ? ("joint" as const)
            : differenceCents > 0
              ? ("separate" as const)
              : ("tie" as const),
    } satisfies IrsAnnualComparison,
  };
}

/** The couple the page starts from and the guide walks through: two adults, two children. */
export const IRS_ANNUAL_COUPLE_EXAMPLE: IrsAnnualCoupleInput = {
  status: "married",
  holders: [
    {
      grossAnnual: 28_000,
      socialSecurity: 3_080,
      withholding: 3_900,
      generalExpenses: 5_000,
      health: 600,
      education: 400,
      rent: 9_600,
      mortgageInterest: 0,
      careHomes: 0,
      alimony: 0,
      invoiceIva: 0,
    },
    {
      grossAnnual: 14_000,
      socialSecurity: 1_540,
      withholding: 400,
      generalExpenses: 4_000,
      health: 400,
      education: 600,
      rent: 0,
      mortgageInterest: 0,
      careHomes: 0,
      alimony: 0,
      invoiceIva: 0,
    },
  ],
  dependantAges: [7, 4],
};
