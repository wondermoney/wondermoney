/**
 * Portuguese IRS capital gain on the sale of a property held as a private asset by an individual
 * tax resident. Educational estimate only.
 *
 * Rules (CIRS, Portal das Finanças text checked on 2026-11-20): the gain is the realisation value
 * (art. 44: the price, or the value the IMT of the sale was assessed on when higher, art. 44(2); IMT
 * is assessed on the higher of the price and the VPT, art. 12(1) CIMT) minus the acquisition value
 * (art. 46(1): the value the IMT of the purchase was assessed on) updated by the currency
 * devaluation coefficient (art. 50(1), when more than 24 months passed between acquisition and sale)
 * minus the works of the last 12 years and the necessary and effective acquisition and sale
 * expenses (art. 51(1)(a)); 50% of the gain is added to the other income (art. 43(2)(b)) and taxed
 * at the annual IRS brackets already kept in payroll.ts. A gain on the own permanent home is
 * excluded when the realisation value, net of the loan repaid, is reinvested in another one (art.
 * 10(5)(a)), in proportion to the amount reinvested (art. 10(12)). Not supported: non-residents,
 * properties acquired before 1989, companies, inheritances and gifts, proof of a lower price under
 * art. 44(5)-(6), solidarity surcharge and deductions from tax.
 *
 * Sales from 1 January 2026 to 31 December 2029 can also reinvest in homes to let, whether or not the
 * home sold was the own permanent home (art. 10(7)-(9), Decreto-Lei n.º 97/2026, arts. 5.º and 18.º(3)).
 * The share excluded is the one of art. 10(12), and with the own permanent home it adds to the share
 * reinvested in the next one (AT, informação vinculativa 30696 of 11 July 2026).
 *
 * With the own permanent home, a seller (or the spouse or partner) who is retired or 65 or older can also
 * put the money into the savings products of art. 10(10), which adds to the share reinvested in the next
 * home (art. 10(10)(a) and (12); AT, informação vinculativa 29093 of 30 June 2026). Nothing read says how
 * it adds to homes to let, so the savings are then left out and the page says so.
 *
 * Sales in 2027 (Lei n.º 71-D/2026, art. 92.º, read on 2027-01-01 in the Diário da República) use the
 * 2027 brackets and can use three new rules, all for a property that isn't the seller's own permanent
 * home (art. 10(32), (33) and (37)). The law doesn't say how these three combine with art. 10(7), so
 * the seller picks one. The 2027 coefficients aren't published yet, so the 2026 ones
 * apply and the page says so next to the result. A sale in 2026 keeps the 2026 rules.
 *
 * Money is handled in integer cents internally and returned in euros.
 */
import { ANNUAL_IRS_BRACKETS_2026, ANNUAL_IRS_BRACKETS_2027, annualBracketTaxCents } from "./payroll";
import { RENT_UPDATE_LIMITS_2026 } from "./rentUpdate";

/** Hundredths of the coefficient for each acquisition year (sales in 2026), Portaria n.º 457/2026/1. */
function byYears(hundredths: number, from: number, to = from): Array<[number, number]> {
  return Array.from({ length: to - from + 1 }, (_, index) => [from + index, hundredths]);
}

export const CAPITAL_GAINS_SALE_YEARS = [2026, 2027] as const;
export type CapitalGainsSaleYear = (typeof CAPITAL_GAINS_SALE_YEARS)[number];

const BRACKETS = { 2026: ANNUAL_IRS_BRACKETS_2026, 2027: ANNUAL_IRS_BRACKETS_2027 } as const;

export const CAPITAL_GAINS_TABLES = {
  /** Sale year the coefficients below were published for. Later sales use them until the next portaria. */
  coefficientsYear: 2026,
  reviewed: "2027-01-01",
  portaria: "Portaria n.º 457/2026/1, de 15 de outubro",
  /** Properties acquired before 1 January 1989 have their own regime and are not supported. */
  firstYear: 1989,
  /** The coefficient applies when the property was held for more than this many months. */
  coefficientAfterMonths: 24,
  /** Share of the gain added to the income (art. 43(2)(b)), in basis points. */
  inclusionBp: 5000,
  coefficients: Object.fromEntries([
    ...byYears(100, 2025), ...byYears(102, 2024), ...byYears(104, 2023), ...byYears(108, 2022),
    ...byYears(119, 2021), ...byYears(120, 2018, 2020), ...byYears(121, 2017), ...byYears(122, 2016),
    ...byYears(123, 2012, 2015), ...byYears(127, 2011), ...byYears(131, 2010), ...byYears(133, 2009),
    ...byYears(131, 2008), ...byYears(135, 2007), ...byYears(137, 2006), ...byYears(143, 2005),
    ...byYears(146, 2004), ...byYears(148, 2003), ...byYears(152, 2002), ...byYears(158, 2001),
    ...byYears(171, 2000), ...byYears(174, 1999), ...byYears(176, 1998), ...byYears(181, 1997),
    ...byYears(184, 1996), ...byYears(188, 1995), ...byYears(196, 1994), ...byYears(205, 1993),
    ...byYears(223, 1992), ...byYears(243, 1991), ...byYears(275, 1990), ...byYears(307, 1989),
  ]) as Record<number, number>,
} as const;

/**
 * The rules for sales from 1 January 2027 of a property that isn't the seller's own permanent home,
 * CIRS art. 10(32), (33) and (37) in the wording of Lei n.º 71-D/2026, art. 92.º. The limits are on
 * the realisation value, in euros.
 */
export const CAPITAL_GAINS_RELIEF = {
  /** The sale becomes the buyer's permanent home, or a tenant's within the affordable rent limits. */
  homeUse: { excludedUpTo: 300_000, reducedUpTo: 500_000, reducedInclusionBp: 2500 },
  /** The value of the sale, net of the loan on the property sold, repays a home loan. */
  loan: { upTo: 300_000, maxExcludedGain: 50_000 },
} as const;

/**
 * Highest monthly rent of the homes to let (art. 10(7)(a)), in euros: 2.5 times the 2026 minimum wage, by
 * Decreto-Lei n.º 97/2026, art. 2.º(2)(a). Art. 2.º(3) lets a portaria update it; none found on 2027-01-01.
 */
export const LETTING_RENT_LIMIT = RENT_UPDATE_LIMITS_2026.moderateRentLimitCents / 100;

/** Highest yearly payment from the insurance or pension fund of art. 10(10)(d), in basis points of the amount invested. */
export const SAVINGS_YEARLY_PAYMENT_BP = 750;

/** What the seller says will happen to the property or to the money. `loanPart` is not calculated (art. 10(38)). */
export type CapitalGainsRelief = "none" | "homeUse" | "loanAll" | "loanPart" | "letting";
/** What the rule did to the result. */
export type CapitalGainsReliefOutcome =
  | "none" | "excluded" | "reduced" | "loanExcluded" | "loanPartNotCalculated" | "aboveLimit" | "lettingNothingLeft"
  | "savingsWithLettingNotCalculated";

export const CAPITAL_GAINS_LIMITS = { amount: 100_000_000 } as const;

export type CapitalGainsField =
  | "saleValue" | "taxValue" | "purchaseValue" | "purchaseYear" | "purchaseMonth" | "saleMonth" | "purchaseExpenses"
  | "worksExpenses" | "saleExpenses" | "otherIncome" | "reinvested" | "lettingReinvested" | "savingsReinvested" | "loanRepaid";
type FieldError =
  | "required" | "zero" | "negative" | "tooLarge" | "yearTooOld" | "yearTooNew" | "month"
  | "afterSale" | "loanTooLarge";

export interface CapitalGainsInput {
  /** Price received. */
  saleValue: number;
  /**
   * Valor patrimonial tributário (VPT) of the property at the sale. When above the price, the IMT of the sale is assessed
   * on it (art. 12(1) CIMT) and it becomes the realisation value (art. 44(2) CIRS). Empty (NaN), 0 or absent: not entered.
   */
  taxValue?: number;
  /** Value the IMT of the purchase was assessed on (art. 46(1) CIRS): the price, or the VPT then if higher. */
  purchaseValue: number;
  purchaseYear: number;
  purchaseMonth: number;
  saleYear: CapitalGainsSaleYear;
  saleMonth: number;
  /** IMT and Imposto do Selo paid at the purchase, plus other acquisition costs. */
  purchaseExpenses: number;
  /** Works of the last 12 years supported by invoices. */
  worksExpenses: number;
  /** Selling costs such as the agency fee. */
  saleExpenses: number;
  /** Other annual taxable income (rendimento coletável) of the household. */
  otherIncome: number;
  joint: boolean;
  ownPermanentHome: boolean;
  /**
   * One rule for a property that isn't the own permanent home. `letting` is for sales from 2026, the others
   * from 2027. Ignored for the own permanent home.
   */
  relief: CapitalGainsRelief;
  /** Amount reinvested in another own permanent home. */
  reinvested: number;
  /** Price of the homes bought to let (art. 10(7)), for the own permanent home or with the `letting` rule. */
  lettingReinvested: number;
  /** The seller, or the spouse or partner, is retired or 65 or older at the sale (art. 10(10)(b)). */
  retiredOr65: boolean;
  /** Amount put into the products of art. 10(10)(a). Counts only for the own permanent home with `retiredOr65`. */
  savingsReinvested: number;
  /** Loan capital repaid with the proceeds of the sale. */
  loanRepaid: number;
}

export const CAPITAL_GAINS_EXAMPLE: CapitalGainsInput = {
  saleValue: 300_000, purchaseValue: 150_000, purchaseYear: 2012, purchaseMonth: 5, saleYear: 2027, saleMonth: 6,
  purchaseExpenses: 6_000, worksExpenses: 10_000, saleExpenses: 9_000, otherIncome: 30_000,
  joint: false, ownPermanentHome: false, relief: "none", reinvested: 0, lettingReinvested: 0,
  retiredOr65: false, savingsReinvested: 0, loanRepaid: 0,
};

const cents = (euros: number) => Math.round(euros * 100);
const euros = (value: number) => value / 100;

function checkAmount(value: number, { allowZero }: { allowZero: boolean }): FieldError | undefined {
  if (Number.isNaN(value)) return "required";
  if (value < 0) return "negative";
  if (value === 0 && !allowZero) return "zero";
  return value > CAPITAL_GAINS_LIMITS.amount ? "tooLarge" : undefined;
}

/** Extra IRS caused by adding `addedCents` to `otherCents`, with simple splitting for a couple. */
function extraIrsCents(otherCents: number, addedCents: number, joint: boolean, saleYear: CapitalGainsSaleYear): number {
  const tax = (value: number) => annualBracketTaxCents(value, BRACKETS[saleYear]);
  if (joint) {
    const half = (value: number) => tax(Math.round(value / 2));
    return 2 * (half(otherCents + addedCents) - half(otherCents));
  }
  return tax(otherCents + addedCents) - tax(otherCents);
}

/** Gain excluded and share of the rest that counts, by the rules for sales from 2027. */
function applyRelief(relief: Exclude<CapitalGainsRelief, "letting">, realizationCents: number, gainCents: number): {
  outcome: CapitalGainsReliefOutcome; excludedCents: number; inclusionBp: number;
} {
  const general = { excludedCents: 0, inclusionBp: CAPITAL_GAINS_TABLES.inclusionBp };
  const { homeUse, loan } = CAPITAL_GAINS_RELIEF;
  if (relief === "none" || gainCents <= 0) return { outcome: "none", ...general };
  if (relief === "homeUse") {
    if (realizationCents <= cents(homeUse.excludedUpTo)) return { ...general, outcome: "excluded", excludedCents: gainCents };
    if (realizationCents <= cents(homeUse.reducedUpTo)) {
      return { ...general, outcome: "reduced", inclusionBp: homeUse.reducedInclusionBp };
    }
    return { outcome: "aboveLimit", ...general };
  }
  if (realizationCents > cents(loan.upTo)) return { outcome: "aboveLimit", ...general };
  if (relief === "loanPart") return { outcome: "loanPartNotCalculated", ...general };
  return { ...general, outcome: "loanExcluded", excludedCents: Math.min(gainCents, cents(loan.maxExcludedGain)) };
}

/** The rule that applies to this sale: none for the own permanent home, and only `letting` before 2027. */
export function effectiveRelief({ relief, saleYear, ownPermanentHome }: CapitalGainsInput): CapitalGainsRelief {
  if (ownPermanentHome) return "none";
  return saleYear >= 2027 || relief === "letting" ? relief : "none";
}

export function computeCapitalGains(input: CapitalGainsInput) {
  const errors: Partial<Record<CapitalGainsField, FieldError>> = {};
  const set = (field: CapitalGainsField, error: FieldError | undefined) => {
    if (error) errors[field] = error;
  };
  set("saleValue", checkAmount(input.saleValue, { allowZero: false }));
  set("purchaseValue", checkAmount(input.purchaseValue, { allowZero: false }));
  const taxValueEntered = input.taxValue !== undefined && !Number.isNaN(input.taxValue);
  if (taxValueEntered) set("taxValue", checkAmount(input.taxValue!, { allowZero: true }));
  for (const field of ["purchaseExpenses", "worksExpenses", "saleExpenses", "otherIncome"] as const) {
    set(field, checkAmount(input[field], { allowZero: true }));
  }
  const relief = effectiveRelief(input);
  const reinvests = input.ownPermanentHome || relief === "letting";
  if (input.ownPermanentHome) set("reinvested", checkAmount(input.reinvested, { allowZero: true }));
  const saves = input.ownPermanentHome && input.retiredOr65;
  if (saves) set("savingsReinvested", checkAmount(input.savingsReinvested, { allowZero: true }));
  if (reinvests) {
    set("lettingReinvested", checkAmount(input.lettingReinvested, { allowZero: true }));
    set("loanRepaid", checkAmount(input.loanRepaid, { allowZero: true }));
    if (!errors.loanRepaid && input.loanRepaid > input.saleValue) errors.loanRepaid = "loanTooLarge";
  }
  const { saleYear } = input;
  const { firstYear } = CAPITAL_GAINS_TABLES;
  if (!Number.isInteger(input.purchaseYear)) errors.purchaseYear = "required";
  else if (input.purchaseYear < firstYear) errors.purchaseYear = "yearTooOld";
  else if (input.purchaseYear > saleYear) errors.purchaseYear = "yearTooNew";
  for (const field of ["purchaseMonth", "saleMonth"] as const) {
    if (!Number.isInteger(input[field]) || input[field] < 1 || input[field] > 12) errors[field] = "month";
  }
  if (
    !errors.purchaseYear && !errors.purchaseMonth && !errors.saleMonth &&
    input.purchaseYear === saleYear && input.purchaseMonth > input.saleMonth
  ) {
    errors.purchaseMonth = "afterSale";
  }
  if (Object.keys(errors).length > 0) return { ok: false as const, errors };

  const monthsHeld = (saleYear - input.purchaseYear) * 12 + input.saleMonth - input.purchaseMonth;
  const coefficientApplied = monthsHeld > CAPITAL_GAINS_TABLES.coefficientAfterMonths;
  const coefficientHundredths = coefficientApplied ? (CAPITAL_GAINS_TABLES.coefficients[input.purchaseYear] ?? 100) : 100;
  const saleCents = cents(input.saleValue);
  // Art. 44(2) CIRS: the value the IMT of the sale was assessed on prevails when higher than the price.
  const taxValueCents = taxValueEntered ? cents(input.taxValue!) : 0;
  const taxValueApplied = taxValueCents > saleCents;
  const realizationCents = taxValueApplied ? taxValueCents : saleCents;
  const adjustedPurchaseCents = Math.round((cents(input.purchaseValue) * coefficientHundredths) / 100);
  const expensesCents = cents(input.purchaseExpenses) + cents(input.worksExpenses) + cents(input.saleExpenses);
  const gainCents = realizationCents - adjustedPurchaseCents - expensesCents;

  const loanCents = reinvests ? cents(input.loanRepaid) : 0;
  // Art. 10(5)(a), (7)(a) and (10)(a): the realisation value net of the loan repaid is what has to be reinvested.
  const reinvestableCents = realizationCents - loanCents;
  let exemptBp = 0;
  // With only homes to let and no money left, the law doesn't say that the gain is excluded.
  const lettingNothingLeft = relief === "letting" && reinvestableCents <= 0 && gainCents > 0;
  const savingsCents = saves ? cents(input.savingsReinvested) : 0;
  const lettingCents = reinvests ? cents(input.lettingReinvested) : 0;
  if (reinvests && !lettingNothingLeft) {
    const reinvestedCents =
      (input.ownPermanentHome ? cents(input.reinvested) : 0) + lettingCents + (lettingCents > 0 ? 0 : savingsCents);
    exemptBp = reinvestableCents <= 0
      ? 10_000
      : Math.min(10_000, Math.round((reinvestedCents * 10_000) / reinvestableCents));
  }
  const applied = applyRelief(relief === "letting" ? "none" : relief, realizationCents, gainCents);
  const savingsLeftOut = savingsCents > 0 && lettingCents > 0 && exemptBp < 10_000 && gainCents > 0;
  const outcome: CapitalGainsReliefOutcome = lettingNothingLeft
    ? "lettingNothingLeft"
    : savingsLeftOut ? "savingsWithLettingNotCalculated" : applied.outcome;
  const taxableGainCents = gainCents > 0
    ? Math.round(((gainCents - applied.excludedCents) * (10_000 - exemptBp)) / 10_000)
    : 0;
  const includedCents = Math.round((taxableGainCents * applied.inclusionBp) / 10_000);
  const extraTaxCents = extraIrsCents(cents(input.otherIncome), includedCents, input.joint, saleYear);
  const cashAfterCents = saleCents - cents(input.saleExpenses) - loanCents - extraTaxCents;

  return {
    ok: true as const,
    result: {
      monthsHeld,
      realizationValue: euros(realizationCents),
      taxValueApplied,
      coefficientApplied,
      coefficient: coefficientHundredths / 100,
      /** The coefficient is the one published for an earlier sale year: the sale year's isn't out yet. */
      coefficientFromEarlierYear: coefficientApplied && saleYear > CAPITAL_GAINS_TABLES.coefficientsYear,
      adjustedPurchase: euros(adjustedPurchaseCents),
      expenses: euros(expensesCents),
      gain: euros(gainCents),
      isLoss: gainCents < 0,
      exemptPercent: exemptBp / 100,
      reliefOutcome: outcome,
      excludedGain: euros(applied.excludedCents),
      taxableGain: euros(taxableGainCents),
      inclusionPercent: applied.inclusionBp / 100,
      includedIncome: euros(includedCents),
      extraTax: euros(extraTaxCents),
      cashAfter: euros(cashAfterCents),
    },
  };
}
