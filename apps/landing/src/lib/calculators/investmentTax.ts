/**
 * Portuguese IRS on the sale of listed shares and ETF units by an individual tax resident, in
 * integer cents. Educational estimate only.
 *
 * Rules (CIRS as republished, checked on the Portal das Finanças, and Lei n.º 71-D/2026, de 31 de
 * dezembro, read in the Diário da República on 2027-01-01), for the income of 2026 and 2027. For
 * these sales the 2027 budget changes only the brackets of art. 68 and the start of the surcharge of
 * art. 68-A (its art. 92.º): arts. 43, 48, 51, 55 and 72 are not in its list, so the 28%, the
 * holding periods and the loss carry-forward stay.
 * - A sale of shares or of ETF units is a mais-valia of category G, art. 10(1)(b). The assets of
 *   art. 10(1)(k) are out of scope, as is the 50% inclusion of art. 43(3) for unlisted micro and
 *   small companies.
 * - A sale's gain is its realisation value (the price, art. 44(1)(f)) less the acquisition value
 *   (the documented cost, art. 48(1)(a)) less the necessary costs of the acquisition and the sale
 *   (art. 51(1)(b), which adds them to the acquisition value).
 * - The category income is the year's balance of gains less losses (art. 43(1)). For securities
 *   admitted to trading and for units of open investment funds, part of each sale's result is
 *   excluded by how long the assets were held: 10% for more than 2 and less than 5 years, 20% for
 *   5 to less than 8 years and 30% from 8 years (art. 43(5), added by Lei n.º 31/2024, de 28 de
 *   junho; the AT's Ofício Circulado n.º 20278/2025 confirms it for the income of 2024 onwards).
 *   The exclusion follows each sale, on a gain or on a loss.
 * - A positive balance is taxed autonomously at 28% (art. 72(1)(c)). The holder may instead opt to
 *   englobar category G (art. 72(13)), which taxes it at the general rates of art. 68 plus the
 *   solidarity surcharge of art. 68-A. Englobamento is compulsory, for the part of the balance that
 *   comes from assets held less than 365 days, when the taxable income including that balance
 *   reaches the last bracket of art. 68(1) (art. 72(14)): EUR 86 634 for 2026 income (Decreto-Lei
 *   n.º 212/2026) and EUR 89 995 for 2027 income (Lei n.º 71-D/2026).
 * - A negative balance can be carried forward five years only when the holder opts, or is obliged,
 *   to englobar (art. 55(1)(d)), so a loss carried from a previous year only counts here in the
 *   aggregation option.
 * - Nothing is withheld at source on these gains: art. 99 covers categories A and H, art. 101
 *   categories B, E and F, and art. 102 keeps pagamentos por conta for category B. The tax is paid
 *   with the annual return, by 31 August of the following year (art. 97(1)(a)) — which is why the
 *   result shows what to set aside.
 *
 * Not supported: the art. 50 monetary correction (it needs the acquisition year of each lot and
 * only reaches partes sociais), foreign-currency conversion, the credit for tax paid abroad, the
 * minimum existence of art. 70 (it never reaches income taxed at autonomous rates and needs the
 * salary and its deductions), the regional rates of the Azores and Madeira, the assets of
 * art. 10(1)(k), unlisted shareholdings, dividends and other distributions, direct redemptions
 * with a fund, and non-residents. Not tax advice.
 *
 * Money is handled in integer cents internally and returned in euros.
 */
import { IRS_ANNUAL_TABLES_2026, IRS_INCOME_RULES_2027, solidaritySurchargeCents, type IrsIncomeRules } from "./irsAnnual";
import { annualBracketTaxCents } from "./payroll";
import { PORTFOLIO_TAX_YEARS, calendarDay, type PortfolioTaxYear } from "@wondermoney/shared/portfolio-tax-review";

export type AssetKind = "shares" | "etf";

export const ASSET_KINDS = ["shares", "etf"] as const satisfies readonly AssetKind[];

/** One sale: the lot or lots of one asset, held for one period and sold in one operation. */
export interface InvestmentOperation {
  /** Reviewed portfolio lots use calendar anniversaries, including leap years. */
  acquiredOn?: string;
  soldOn?: string;
  asset: AssetKind;
  /** Days between the acquisition of the lot sold and the sale. */
  days: number;
  /** Acquisition value, with the commissions of the purchase already in it, in euros. */
  acquisition: number;
  /** What the sale brought in, in euros. */
  realisation: number;
  /** Commissions and other costs of the sale itself, in euros. */
  expenses: number;
}

export interface HoldingBand {
  readonly id: HoldingPeriodId;
  /** Share of the sale's result excluded from tax, in basis points (art. 43(5)). */
  readonly exclusionBp: number;
  /** The band holds assets held less than 365 days, the case art. 72(14) makes compulsory. */
  readonly underAYear: boolean;
  /** First day of the band, inclusive. */
  readonly fromDays: number;
  /** Last day of the band, or null for the open one. */
  readonly toDays: number | null;
}

export type HoldingPeriodId =
  | "underOneYear"
  | "oneToTwoYears"
  | "twoToFiveYears"
  | "fiveToEightYears"
  | "eightYearsOrMore";

/**
 * The bands of art. 43(5), counted in days from 365-day years: the law speaks of more than 2,
 * 5 and 8 years, and a lot close to a threshold should be compared by calendar years instead.
 */
export const HOLDING_BANDS = [
  { id: "underOneYear", exclusionBp: 0, underAYear: true, fromDays: 0, toDays: 364 },
  { id: "oneToTwoYears", exclusionBp: 0, underAYear: false, fromDays: 365, toDays: 730 },
  { id: "twoToFiveYears", exclusionBp: 1000, underAYear: false, fromDays: 731, toDays: 1824 },
  { id: "fiveToEightYears", exclusionBp: 2000, underAYear: false, fromDays: 1825, toDays: 2919 },
  { id: "eightYearsOrMore", exclusionBp: 3000, underAYear: false, fromDays: 2920, toDays: null },
] as const satisfies readonly HoldingBand[];

/** The band a sale falls in, from the days the assets were held. */
export function holdingBandFor(days: number): HoldingBand {
  return (
    HOLDING_BANDS.find((band) => days >= band.fromDays && (band.toDays === null || days <= band.toDays)) ??
    HOLDING_BANDS[HOLDING_BANDS.length - 1]
  );
}

function operationBand(operation: InvestmentOperation): HoldingBand {
  if (!operation.acquiredOn || !operation.soldOn) return holdingBandFor(operation.days);
  const anniversary = (years: number) => {
    const date = new Date(`${operation.acquiredOn}T00:00:00Z`);
    const month = date.getUTCMonth();
    date.setUTCFullYear(date.getUTCFullYear() + years);
    // A leap-day anniversary falls on the last day of February in non-leap years.
    if (date.getUTCMonth() !== month) date.setUTCDate(0);
    return date.toISOString().slice(0, 10);
  };
  const sold = operation.soldOn;
  if (sold >= anniversary(8)) return HOLDING_BANDS[4];
  if (sold >= anniversary(5)) return HOLDING_BANDS[3];
  if (sold > anniversary(2)) return HOLDING_BANDS[2];
  return holdingBandFor(Math.min(operation.days, 730));
}

export type BrokerLocation = "portugal" | "abroad";

export const BROKER_LOCATIONS = ["portugal", "abroad"] as const satisfies readonly BrokerLocation[];

/**
 * The income years the estimate covers: the year of the sales, one at a time. The list is shared with
 * the web app, which offers its tax-review file for the same years; a new one needs its rules below.
 */
export const INVESTMENT_TAX_YEARS = PORTFOLIO_TAX_YEARS;
export type InvestmentTaxYear = PortfolioTaxYear;
/** The year the calculator starts from, and the one the guide's example uses. */
export const INVESTMENT_TAX_YEAR: InvestmentTaxYear = 2027;

/** What changes with the year: the brackets of art. 68 and the surcharge of art. 68-A. */
const YEAR_RULES: Readonly<Record<InvestmentTaxYear, IrsIncomeRules>> = {
  2026: IRS_ANNUAL_TABLES_2026,
  2027: IRS_INCOME_RULES_2027,
};

/**
 * Lower limit of the last bracket of art. 68(1), in cents: the threshold art. 72(14) tests the
 * taxable income against.
 */
export function compulsoryAggregationCents(year: InvestmentTaxYear): number {
  return YEAR_RULES[year].brackets.at(-2)!.upToCents!;
}

/** Where the solidarity surcharge starts and where its top rate does (art. 68-A(1)), in cents. */
export const surchargeSteps = (year: InvestmentTaxYear) => YEAR_RULES[year].solidarity;

export const INVESTMENT_TAX = {
  /** The day every figure below was read on the sources named next to it. */
  reviewed: "2027-01-01",
  /** Autonomous rate on the positive balance of art. 10(1)(b) operations, art. 72(1)(c), in basis points. */
  autonomousRateBp: 2800,
  sources: {
    /** Lei n.º 71-D/2026, de 31 de dezembro, art. 92.º: the 2027 brackets and surcharge. */
    budget2027: "https://diariodarepublica.pt/dr/detalhe/lei/71-d-2026-1208661855",
    currency:
      "https://info.portaldasfinancas.gov.pt/pt/informacao_fiscal/codigos_tributarios/cirs_rep/Pages/irs23.aspx",
    correction:
      "https://info.portaldasfinancas.gov.pt/pt/informacao_fiscal/codigos_tributarios/cirs_rep/Pages/irs50.aspx",
    gains:
      "https://info.portaldasfinancas.gov.pt/pt/informacao_fiscal/codigos_tributarios/cirs_rep/Pages/irs10.aspx",
    realisation:
      "https://info.portaldasfinancas.gov.pt/pt/informacao_fiscal/codigos_tributarios/cirs_rep/Pages/irs44.aspx",
    acquisition:
      "https://info.portaldasfinancas.gov.pt/pt/informacao_fiscal/codigos_tributarios/cirs_rep/Pages/irs48.aspx",
    balance:
      "https://info.portaldasfinancas.gov.pt/pt/informacao_fiscal/codigos_tributarios/cirs_rep/Pages/irs43.aspx",
    expenses:
      "https://info.portaldasfinancas.gov.pt/pt/informacao_fiscal/codigos_tributarios/cirs_rep/Pages/irs51.aspx",
    losses:
      "https://info.portaldasfinancas.gov.pt/pt/informacao_fiscal/codigos_tributarios/cirs_rep/Pages/irs55.aspx",
    brackets:
      "https://info.portaldasfinancas.gov.pt/pt/informacao_fiscal/codigos_tributarios/cirs_rep/Pages/irs68.aspx",
    surcharge:
      "https://info.portaldasfinancas.gov.pt/pt/informacao_fiscal/codigos_tributarios/cirs_rep/Pages/irs68a.aspx",
    rates:
      "https://info.portaldasfinancas.gov.pt/pt/informacao_fiscal/codigos_tributarios/cirs_rep/Pages/irs72.aspx",
    payment:
      "https://info.portaldasfinancas.gov.pt/pt/informacao_fiscal/codigos_tributarios/cirs_rep/Pages/irs97.aspx",
    anexoG:
      "https://info.portaldasfinancas.gov.pt/pt/apoio_contribuinte/modelos_formularios/irs/Documents/Mod_3_anexo_G.pdf",
    oficio:
      "https://info.portaldasfinancas.gov.pt/pt/informacao_fiscal/legislacao/instrucoes_administrativas/Documents/Oficio_circulado_20278_2025.pdf",
    guide:
      "https://info.portaldasfinancas.gov.pt/pt/apoio_ao_contribuinte/Cidadaos/Rendimentos/Capitais/Documents/Guia_Fiscal_produtos_financeiros.pdf",
  },
} as const;

export const INVESTMENT_TAX_LIMITS = { amount: 100_000_000, days: 18_250 } as const;

export interface InvestmentTaxInput {
  /** The year of every sale in `operations`. */
  year: InvestmentTaxYear;
  operations: readonly InvestmentOperation[];
  /** Negative balances of previous years, usable only when the holder engloba (art. 55(1)(d)). */
  priorLosses: number;
  /** The household's other taxable income (rendimento coletável), in euros. */
  otherIncome: number;
  joint: boolean;
  broker: BrokerLocation;
}

export const INVESTMENT_TAX_EXAMPLE: InvestmentTaxInput = {
  year: INVESTMENT_TAX_YEAR,
  operations: [
    { asset: "etf", days: 900, acquisition: 5_000, realisation: 6_500, expenses: 10 },
    { asset: "shares", days: 200, acquisition: 2_000, realisation: 2_200, expenses: 5 },
    { asset: "etf", days: 3_000, acquisition: 3_000, realisation: 3_200, expenses: 8 },
    { asset: "shares", days: 400, acquisition: 1_000, realisation: 600, expenses: 4 },
  ],
  priorLosses: 0,
  otherIncome: 12_000,
  joint: false,
  broker: "portugal",
};

export type OperationField = "days" | "acquisition" | "realisation" | "expenses";
type FieldError = "negative" | "tooLarge" | "days" | "empty" | "year";

const cents = (euros: number) => Math.round((Number.isFinite(euros) ? euros : 0) * 100);
const euros = (value: number) => value / 100;

/** IRS on a taxable income at the general rates plus the surcharge (art. 68 and 68-A), in cents. */
function generalRateTaxCents(taxableIncomeCents: number, joint: boolean, year: InvestmentTaxYear): number {
  if (!Number.isFinite(taxableIncomeCents) || taxableIncomeCents <= 0) return 0;
  const rules = YEAR_RULES[year];
  const onOne = (value: number) => annualBracketTaxCents(value, rules.brackets) + solidaritySurchargeCents(value, rules);
  if (joint) return 2 * onOne(Math.round(taxableIncomeCents / 2));
  return onOne(taxableIncomeCents);
}

export type InvestmentTaxOptionKind = "standalone" | "mixed" | "aggregated";

/**
 * The estimate. `errors` is keyed `<operation index>.<field>`, or by the name of the input for the
 * household fields, so a form can point at each one.
 */
export function computeInvestmentTax(input: InvestmentTaxInput) {
  const errors: Record<string, FieldError> = {};
  if (input.operations.length === 0) errors.operations = "empty";
  input.operations.forEach((operation, index) => {
    if (operation.acquiredOn !== undefined || operation.soldOn !== undefined) {
      const acquired = calendarDay(operation.acquiredOn);
      const sold = calendarDay(operation.soldOn);
      if (!acquired || !sold || acquired > sold ||
        (Date.parse(sold) - Date.parse(acquired)) / 86_400_000 !== operation.days) errors[`${index}.days`] = "days";
      else if (!sold.startsWith(`${input.year}-`)) errors[`${index}.soldOn`] = "year";
    }
    const amount = (field: OperationField, value: number) => {
      if (!Number.isFinite(value)) return;
      if (value < 0) errors[`${index}.${field}`] = "negative";
      else if (value > INVESTMENT_TAX_LIMITS.amount) errors[`${index}.${field}`] = "tooLarge";
    };
    if (!Number.isInteger(operation.days) || operation.days < 0) errors[`${index}.days`] = "days";
    else if (operation.days > INVESTMENT_TAX_LIMITS.days) errors[`${index}.days`] = "tooLarge";
    for (const field of ["acquisition", "realisation", "expenses"] as const) {
      amount(field, operation[field]);
    }
  });
  for (const field of ["priorLosses", "otherIncome"] as const) {
    const value = input[field];
    if (!Number.isFinite(value)) continue;
    if (value < 0) errors[field] = "negative";
    else if (value > INVESTMENT_TAX_LIMITS.amount) errors[field] = "tooLarge";
  }
  if (Object.keys(errors).length > 0) return { ok: false as const, errors };

  const operations = input.operations.map((operation, index) => {
    const band = operationBand(operation);
    const acquisitionCents = cents(operation.acquisition);
    const realisationCents = cents(operation.realisation);
    const expensesCents = cents(operation.expenses);
    const gainCents = realisationCents - acquisitionCents - expensesCents;
    // `+ 0`: nothing excluded from a loss is -0, which would show as "-0,00 €".
    const excludedCents = Math.round((gainCents * band.exclusionBp) / 10_000) + 0;
    return {
      index,
      asset: operation.asset,
      days: operation.days,
      band: band.id,
      exclusionBp: band.exclusionBp,
      underAYear: band.underAYear,
      acquisitionCents,
      realisationCents,
      expensesCents,
      gainCents,
      excludedCents,
      taxedCents: gainCents - excludedCents,
    };
  });

  const gainsCents = operations.reduce((total, item) => total + Math.max(0, item.gainCents), 0);
  const lossesCents = operations.reduce((total, item) => total + Math.max(0, -item.gainCents), 0);
  const excludedCents = operations.reduce((total, item) => total + item.excludedCents, 0);
  const feesCents = operations.reduce((total, item) => total + item.expensesCents, 0);
  const balanceCents = operations.reduce((total, item) => total + item.taxedCents, 0);
  const taxableCents = Math.max(0, balanceCents);
  const priorLossesCents = cents(input.priorLosses);
  const otherIncomeCents = cents(input.otherIncome);
  // Art. 55(1)(d): a negative balance of a previous year is only deductible when the holder engloba.
  const aggregationBaseCents = Math.max(0, taxableCents - priorLossesCents);
  const shortCents = Math.max(
    0,
    operations.filter((item) => item.underAYear).reduce((total, item) => total + item.taxedCents, 0),
  );
  const totalIncomeCents = otherIncomeCents + taxableCents;

  const standaloneTaxCents = Math.round((taxableCents * INVESTMENT_TAX.autonomousRateBp) / 10_000);
  const aggregatedTaxCents = Math.max(
    0,
    generalRateTaxCents(otherIncomeCents + aggregationBaseCents, input.joint, input.year) -
      generalRateTaxCents(otherIncomeCents, input.joint, input.year),
  );
  // Art. 72(14): only the balance of the assets held under 365 days is englobado when the income
  // reaches the last bracket, the rest stays at 28%.
  const mixedTaxCents = Math.max(
    0,
    generalRateTaxCents(otherIncomeCents + shortCents, input.joint, input.year) -
      generalRateTaxCents(otherIncomeCents, input.joint, input.year),
  ) + Math.round(((taxableCents - shortCents) * INVESTMENT_TAX.autonomousRateBp) / 10_000);

  const compulsory = shortCents > 0 && totalIncomeCents >= compulsoryAggregationCents(input.year);

  const options: Array<{ kind: InvestmentTaxOptionKind; taxCents: number }> = [];
  if (taxableCents > 0) {
    if (!compulsory) options.push({ kind: "standalone", taxCents: standaloneTaxCents });
    else options.push({ kind: "mixed", taxCents: mixedTaxCents });
    options.push({ kind: "aggregated", taxCents: aggregatedTaxCents });
  }
  const chosen = options.reduce<{ kind: InvestmentTaxOptionKind; taxCents: number } | null>(
    (best, option) => (best === null || option.taxCents < best.taxCents ? option : best),
    null,
  );

  return {
    ok: true as const,
    result: {
      operations: operations.map((item) => ({
        index: item.index,
        asset: item.asset,
        days: item.days,
        band: item.band,
        exclusionPercent: item.exclusionBp / 100,
        gain: euros(item.gainCents),
        excluded: euros(item.excludedCents),
        taxed: euros(item.taxedCents),
      })),
      gains: euros(gainsCents),
      losses: euros(lossesCents),
      /** The year's balance before the holding-period exclusion: gains less losses. */
      net: euros(gainsCents - lossesCents),
      excluded: euros(excludedCents),
      fees: euros(feesCents),
      priorLosses: euros(Math.min(priorLossesCents, taxableCents)),
      /** The year's balance after the exclusion: what is taxed, or the loss it leaves. */
      taxableBalance: euros(taxableCents),
      isLoss: balanceCents < 0,
      loss: euros(Math.max(0, -balanceCents)),
      standaloneTax: euros(standaloneTaxCents),
      aggregatedTax: euros(aggregatedTaxCents),
      mixedTax: euros(mixedTaxCents),
      difference: euros(standaloneTaxCents - aggregatedTaxCents),
      compulsory: {
        applies: compulsory,
        shortBalance: euros(shortCents),
        threshold: euros(compulsoryAggregationCents(input.year)),
      },
      options: options.map((option) => ({ kind: option.kind, tax: euros(option.taxCents) })),
      chosen: chosen ? { kind: chosen.kind, tax: euros(chosen.taxCents) } : null,
      /** The tax to set aside, since nothing is withheld at source. */
      setAside: chosen ? euros(chosen.taxCents) : 0,
      effectivePercent: taxableCents > 0 && chosen ? (chosen.taxCents * 100) / taxableCents : 0,
      declaration: input.broker === "portugal" ? ("anexoG" as const) : ("anexoJ" as const),
    },
  };
}
