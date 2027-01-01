/**
 * Youth mortgage scenario for Portugal: an informational checklist of the public guarantee
 * conditions (Decreto-Lei n.º 44/2024) and, separately, a payment and upfront cash estimate.
 *
 * The checklist never says a person is eligible: banks decide. It only reports which conditions
 * the entered answers meet. The estimate reuses the shared loan engine (`./mortgage`) and the
 * purchase taxes (`./purchaseTaxes`, IMT and Imposto do Selo with the young-buyer exemption).
 */
import { computeMortgage } from "./mortgage";
import { PURCHASE_TAX_YEAR, computePurchaseTaxes, type PurchaseTaxYear } from "./purchaseTaxes";

export const YOUTH_GUARANTEE = {
  reviewedOn: "2027-01-01",
  minAge: 18,
  maxAge: 35,
  /** Maximum price of the home, in euros (Portaria n.º 236-A/2024/1, art. 3.º, n.º 1, f)). */
  maxPrice: 450_000,
  /**
   * Upper limit of the 8th IRS bracket in euros a year (CIRS art. 68.º, n.º 1), by the year of the
   * loan application: Portaria n.º 236-A/2024/1, art. 4.º, n.º 1, takes the mainland brackets in
   * force on the day the bank is asked for the loan, not on the day the contract is signed.
   * 2026: Lei n.º 73-A/2025. 2027: Lei n.º 71-D/2026, art. 92.º.
   */
  maxIncome: { 2026: 86_634, 2027: 89_995 } satisfies Record<PurchaseTaxYear, number>,
  /** Share of the transaction value the State can guarantee, in percent. */
  guaranteePercent: 15,
  /**
   * Contracts signed up to this date can use the guarantee: art. 5.º, n.º 4, of Portaria
   * n.º 236-A/2024/1, as Portaria n.º 564/2026/1 (art. 2.º, in force since 2027-01-01) words it. It
   * was 2026-12-31 before, so a contract of either year is covered.
   */
  lastContractDate: "2027-12-31",
  sources: {
    government: "https://portugal.gov.pt/gc24/comunicacao/noticias/garantia-publica-o-que-e-e-como-funciona",
    portaria: "https://diariodarepublica.pt/dr/legislacao-consolidada/portaria/2024-915235693",
    extension: "https://diariodarepublica.pt/dr/detalhe/portaria/564-2026-1204392196",
    brackets: "https://diariodarepublica.pt/dr/detalhe/lei/71-d-2026-1208661855",
  },
} as const;

export const YOUTH_MORTGAGE_LIMITS = {
  price: 100_000_000,
  deposit: 100_000_000,
  annualRate: 30,
  maxTermYears: 40,
} as const;

export type ConditionId = "age" | "ownHome" | "otherProperty" | "price" | "income";
export type ConditionStatus = "met" | "notMet" | "unknown";

export interface GuaranteeInput {
  /** Age on the contract date; NaN when not entered. */
  age: number;
  /** Year the bank is asked for the loan, which picks the income limit. */
  applicationYear: PurchaseTaxYear;
  /** Annual taxable income in euros; NaN when not entered. */
  income: number;
  /** The home will be the buyer's own permanent home. */
  ownPermanentHome: boolean;
  /** The buyer owns all or part of another residential property. */
  ownsOtherProperty: boolean;
  /** Purchase price; NaN or 0 when not entered. */
  price: number;
}

export function checkGuaranteeConditions(input: GuaranteeInput) {
  const known = (value: number) => Number.isFinite(value) && value > 0;
  const status = (value: boolean | null): ConditionStatus =>
    value === null ? "unknown" : value ? "met" : "notMet";
  const conditions: { id: ConditionId; status: ConditionStatus }[] = [
    {
      id: "age",
      status: status(
        Number.isFinite(input.age) && input.age > 0
          ? input.age >= YOUTH_GUARANTEE.minAge && input.age <= YOUTH_GUARANTEE.maxAge
          : null,
      ),
    },
    { id: "ownHome", status: status(input.ownPermanentHome) },
    { id: "otherProperty", status: status(!input.ownsOtherProperty) },
    { id: "price", status: status(known(input.price) ? input.price <= YOUTH_GUARANTEE.maxPrice : null) },
    { id: "income", status: status(known(input.income) ? input.income <= YOUTH_GUARANTEE.maxIncome[input.applicationYear] : null) },
  ];
  return {
    conditions,
    met: conditions.filter((condition) => condition.status === "met").length,
    notMet: conditions.filter((condition) => condition.status === "notMet").length,
    total: conditions.length,
  };
}

export interface YouthMortgageInput {
  /** Year of the deed, which picks the purchase tax table. */
  year: PurchaseTaxYear;
  price: number;
  /** Cash put down; may be 0. */
  deposit: number;
  /** TAN, nominal annual rate in percent. */
  annualRate: number;
  termYears: number;
}

export const YOUTH_MORTGAGE_EXAMPLE: YouthMortgageInput = {
  year: PURCHASE_TAX_YEAR,
  price: 250_000,
  deposit: 0,
  annualRate: 3.5,
  termYears: 40,
};

export type YouthMortgageField = Exclude<keyof YouthMortgageInput, "year">;
export type YouthMortgageError = "required" | "zero" | "negative" | "tooLarge" | "depositTooLarge" | "loanTooSmall";

export function computeYouthMortgage(input: YouthMortgageInput) {
  const errors: Partial<Record<YouthMortgageField, YouthMortgageError>> = {};
  const { price, deposit, annualRate, termYears } = input;
  if (Number.isNaN(price)) errors.price = "required";
  else if (price < 0) errors.price = "negative";
  else if (price === 0) errors.price = "zero";
  else if (price > YOUTH_MORTGAGE_LIMITS.price) errors.price = "tooLarge";

  if (Number.isNaN(deposit)) errors.deposit = "required";
  else if (deposit < 0) errors.deposit = "negative";
  else if (deposit > YOUTH_MORTGAGE_LIMITS.deposit) errors.deposit = "tooLarge";
  else if (!errors.price && deposit > price) errors.deposit = "depositTooLarge";

  if (Number.isNaN(annualRate)) errors.annualRate = "required";
  else if (annualRate < 0) errors.annualRate = "negative";
  else if (annualRate > YOUTH_MORTGAGE_LIMITS.annualRate) errors.annualRate = "tooLarge";

  if (Number.isNaN(termYears) || Math.round(termYears * 12) < 1) errors.termYears = "required";
  else if (termYears > YOUTH_MORTGAGE_LIMITS.maxTermYears) errors.termYears = "tooLarge";

  if (Object.keys(errors).length > 0) return { ok: false as const, errors };

  const loanCents = Math.round(price * 100) - Math.round(deposit * 100);
  const loan = loanCents / 100;
  let monthlyPayment = 0;
  let totalInterest = 0;
  if (loan > 0) {
    const mortgage = computeMortgage({ loanAmount: loan, termYears, annualRate, monthlyFees: 0 });
    if (!mortgage.ok) return { ok: false as const, errors: { deposit: "loanTooSmall" as const } };
    monthlyPayment = mortgage.result.monthlyPayment;
    totalInterest = mortgage.result.totalInterest;
  }

  const taxes = (young: boolean) => {
    const calculation = computePurchaseTaxes({
      year: input.year, price, taxValue: 0, loan, region: "mainland", use: "ownPermanent", young,
    });
    if (!calculation.ok) throw new Error("Purchase taxes rejected a validated input");
    return calculation.result;
  };
  const without = taxes(false);
  const withYoung = taxes(true);
  const cents = (value: number) => Math.round(value * 100);

  return {
    ok: true as const,
    result: {
      loan,
      /** Loan to value, in percent of the price. */
      ltv: (loanCents / cents(price)) * 100,
      monthlyPayment,
      totalInterest,
      taxesWithout: without.total,
      taxesWithYoung: withYoung.total,
      youngExemption: withYoung.exemption,
      youngSaving: withYoung.youngSaving,
      cashWithout: (cents(deposit) + cents(without.total)) / 100,
      cashWithYoung: (cents(deposit) + cents(withYoung.total)) / 100,
    },
  };
}
