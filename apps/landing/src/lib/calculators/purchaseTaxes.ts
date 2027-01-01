/**
 * Portuguese property purchase taxes: IMT (CIMT art. 17) and Imposto do Selo.
 *
 * The tables are versioned by the year of the deed: the tax is charged at the rates in force when
 * the transfer happens (CIMT art. 18.º, n.º 1).
 *
 * - 2026: Lei n.º 73-A/2025 (Orçamento do Estado para 2026), checked on 2026-11-19 against Ofício
 *   Circulado 40129/2026 (tables I to VI, mainland and Azores/Madeira).
 * - 2027: Lei n.º 71-D/2026 (Orçamento do Estado para 2027), art. 110.º, in force since 2027-01-01
 *   (art. 386.º). It moves the limits of CIMT art. 17.º, n.º 1, a) to c), and keeps every rate. The
 *   Tax Authority's circular with the 2027 tables was not published on 2027-01-01, so the limits of
 *   the Azores and Madeira are the mainland's times 1.25 (Lei n.º 21/90, artigo único), rounded to
 *   the euro as the 2026 circular rounds them. Check them against the circular when it is out.
 *
 * Add a year to PURCHASE_TAX_YEARS and to each table below; never change a past year's figures.
 *
 * Money is handled in integer cents. IMT and Imposto do Selo are each rounded to the cent,
 * as the AT assesses them.
 */
export const PURCHASE_TAX_YEARS = [2026, 2027] as const;
export type PurchaseTaxYear = (typeof PURCHASE_TAX_YEARS)[number];
/** The year the calculator and its guide start from. */
export const PURCHASE_TAX_YEAR: PurchaseTaxYear = 2027;

export const PURCHASE_TAXES_TABLES: Record<PurchaseTaxYear, { year: PurchaseTaxYear; reviewedOn: string }> = {
  2026: { year: 2026, reviewedOn: "2026-11-19" },
  2027: { year: 2027, reviewedOn: "2027-01-01" },
};

export const PURCHASE_TAXES_SOURCES = {
  cimt: "https://info.portaldasfinancas.gov.pt/pt/informacao_fiscal/codigos_tributarios/cimt/Pages/cimt17.aspx",
  /** Ofício Circulado 40129/2026: the 2026 tables. */
  circular2026:
    "https://info.portaldasfinancas.gov.pt/pt/informacao_fiscal/legislacao/instrucoes_administrativas/Documents/Oficio_circulado_40129_2026.pdf",
  /** Lei n.º 71-D/2026, art. 110.º: the 2027 limits. */
  law2027: "https://diariodarepublica.pt/dr/detalhe/lei/71-d-2026-1208661855",
  /** Lei n.º 21/90: the 1.25 coefficient of the Azores and Madeira. */
  islands: "https://files.diariodarepublica.pt/1s/1990/08/17900/31873187.pdf",
  stampDuty:
    "https://info.portaldasfinancas.gov.pt/pt/informacao_fiscal/codigos_tributarios/selo/Pages/ccod-selo-tabgiselo.aspx",
} as const;

export const REGIONS = ["mainland", "islands"] as const;
export const USES = ["ownPermanent", "secondary", "rustic", "otherUrban"] as const;
export type Region = (typeof REGIONS)[number];
export type Use = (typeof USES)[number];

/** Rates in basis points (1% = 100) so the arithmetic stays integral. */
const BP = 10_000;
export const STAMP_PURCHASE_BP = 80;
export const STAMP_LOAN_BP = 60;
const RUSTIC_BP = 500;
const OTHER_URBAN_BP = 650;
interface Band {
  /** Upper limit in whole euros, inclusive. */
  upTo: number;
  rateBp: number;
  /** Progressive bands subtract a "parcela a abater"; the others tax the whole value. */
  progressive: boolean;
}

type HomeUse = "ownPermanent" | "secondary";
type Table = Record<HomeUse, Band[]>;

/** Limits in whole euros of the five progressive bands and of the 6% flat band, in order. */
type Limits = readonly [number, number, number, number, number, number];

const bandsOf = (limits: Limits, firstRateBp: number): Band[] => [
  { upTo: limits[0], rateBp: firstRateBp, progressive: true },
  { upTo: limits[1], rateBp: 200, progressive: true },
  { upTo: limits[2], rateBp: 500, progressive: true },
  { upTo: limits[3], rateBp: 700, progressive: true },
  { upTo: limits[4], rateBp: 800, progressive: true },
  { upTo: limits[5], rateBp: 600, progressive: false },
  { upTo: Infinity, rateBp: 750, progressive: false },
];
const tableOf = (ownPermanent: Limits, secondary: Limits): Table => ({
  ownPermanent: bandsOf(ownPermanent, 0),
  secondary: bandsOf(secondary, 100),
});

const BANDS: Record<PurchaseTaxYear, Record<Region, Table>> = {
  2026: {
    /** Tables I and III of Ofício Circulado 40129/2026 (6 January 2026). */
    mainland: tableOf(
      [106_346, 145_470, 198_347, 330_539, 660_982, 1_150_853],
      [106_346, 145_470, 198_347, 330_539, 633_931, 1_150_853],
    ),
    /** Tables IV and VI of the same circular, for the Azores and Madeira (Lei n.º 21/90). */
    islands: tableOf(
      [132_933, 181_838, 247_934, 413_174, 826_228, 1_438_566],
      [132_933, 181_838, 247_934, 413_174, 792_414, 1_438_566],
    ),
  },
  2027: {
    /**
     * CIMT art. 17.º, n.º 1, a) and c), as Lei n.º 71-D/2026, art. 110.º, words them. The law prints
     * 676 185 as the fifth limit of both tables: unlike 2026, other homes no longer have a lower one.
     */
    mainland: tableOf(
      [108_792, 148_816, 202_909, 338_141, 676_185, 1_177_323],
      [108_792, 148_816, 202_909, 338_141, 676_185, 1_177_323],
    ),
    /** The mainland's limits times 1.25 (Lei n.º 21/90, artigo único), rounded to the euro. */
    islands: tableOf(
      [135_990, 186_020, 253_636, 422_676, 845_231, 1_471_654],
      [135_990, 186_020, 253_636, 422_676, 845_231, 1_471_654],
    ),
  },
};

const bandsFor = (use: HomeUse, region: Region, year: PurchaseTaxYear) => BANDS[year][region][use];

/**
 * Young buyers (CIMT art. 17.º, n.º 1, b); tables II and V of the 2026 circular): full exemption
 * limit, then 8% on the excess up to the partial limit.
 */
const YOUNG_LIMITS_BY_YEAR: Record<PurchaseTaxYear, Record<Region, { full: number; partial: number }>> = {
  2026: {
    mainland: { full: 330_539, partial: 660_982 },
    islands: { full: 413_174, partial: 826_228 },
  },
  2027: {
    mainland: { full: 338_141, partial: 676_185 },
    islands: { full: 422_676, partial: 845_231 },
  },
};
const YOUNG_PARTIAL_BP = 800;

export const YOUNG_LIMITS = (region: Region, year: PurchaseTaxYear) => ({ ...YOUNG_LIMITS_BY_YEAR[year][region] });

export function ownPermanentExemptionLimit(region: Region, year: PurchaseTaxYear) {
  return bandsFor("ownPermanent", region, year)[0].upTo;
}

const centsOf = (euros: number) => Math.round(euros * 100);
const taxCents = (valueCents: number, rateBp: number) => Math.round((valueCents * rateBp) / BP);

/** The IMT "parcela a abater" of each progressive band, in cents, derived from the limits. */
export function imtBands(use: HomeUse, region: Region, year: PurchaseTaxYear) {
  const bands = bandsFor(use, region, year);
  let taxAtLower = 0;
  let lower = 0;
  return bands.map((band) => {
    const deductCents = band.progressive ? taxCents(lower * 100, band.rateBp) - taxAtLower : 0;
    const row = { ...band, lower, deductCents };
    if (band.progressive && Number.isFinite(band.upTo)) {
      taxAtLower = taxCents(band.upTo * 100, band.rateBp) - deductCents;
    }
    lower = band.upTo;
    return row;
  });
}

/** IMT in cents for a reference value in cents, before any exemption. */
export function imtCents(valueCents: number, use: Use, region: Region, year: PurchaseTaxYear) {
  if (valueCents <= 0) return 0;
  if (use === "rustic") return taxCents(valueCents, RUSTIC_BP);
  if (use === "otherUrban") return taxCents(valueCents, OTHER_URBAN_BP);
  const band = imtBands(use, region, year).find((row) => valueCents <= row.upTo * 100);
  if (!band) return 0;
  return Math.max(0, taxCents(valueCents, band.rateBp) - band.deductCents);
}

export const PURCHASE_TAXES_LIMITS = {
  price: 100_000_000,
  taxValue: 100_000_000,
  loan: 100_000_000,
} as const;

export type PurchaseTaxesNumberField = keyof typeof PURCHASE_TAXES_LIMITS;

export interface PurchaseTaxesInput {
  /** Year of the deed, which picks the table. */
  year: PurchaseTaxYear;
  price: number;
  /** Patrimonial tax value (VPT); 0 when unknown. The higher of price and VPT is taxed. */
  taxValue: number;
  /** Mortgage amount; 0 for a cash purchase. */
  loan: number;
  region: Region;
  use: Use;
  /** Eligibility toggle for the young-buyer exemption. Ignored unless use is ownPermanent. */
  young: boolean;
}

export const PURCHASE_TAXES_EXAMPLE: PurchaseTaxesInput = {
  year: PURCHASE_TAX_YEAR,
  price: 250_000,
  taxValue: 0,
  loan: 200_000,
  region: "mainland",
  use: "ownPermanent",
  young: false,
};

type FieldError = "required" | "negative" | "tooLarge" | "loan";

export function computePurchaseTaxes(input: PurchaseTaxesInput) {
  const errors: Partial<Record<PurchaseTaxesNumberField, FieldError>> = {};
  for (const field of Object.keys(PURCHASE_TAXES_LIMITS) as PurchaseTaxesNumberField[]) {
    const value = input[field];
    if (Number.isNaN(value)) errors[field] = "required";
    else if (value < 0) errors[field] = "negative";
    else if (value > PURCHASE_TAXES_LIMITS[field]) errors[field] = "tooLarge";
  }
  if (!errors.price && !errors.loan && centsOf(input.loan) > centsOf(input.price)) {
    errors.loan = "loan";
  }
  if (Object.keys(errors).length > 0) return { ok: false as const, errors };

  const referenceCents = Math.max(centsOf(input.price), centsOf(input.taxValue));
  const imtFull = imtCents(referenceCents, input.use, input.region, input.year);
  const stampFull = taxCents(referenceCents, STAMP_PURCHASE_BP);
  const stampLoan = taxCents(centsOf(input.loan), STAMP_LOAN_BP);

  let imt = imtFull;
  let stamp = stampFull;
  let exemption: "none" | "full" | "partial" = "none";
  if (input.young && input.use === "ownPermanent") {
    const limits = YOUNG_LIMITS(input.region, input.year);
    if (referenceCents <= limits.full * 100) {
      imt = 0;
      stamp = 0;
      exemption = "full";
    } else if (referenceCents <= limits.partial * 100) {
      imt = taxCents(referenceCents - limits.full * 100, YOUNG_PARTIAL_BP);
      // The stamp duty exemption is a deduction capped at 0.8% of the full-exemption limit.
      stamp = stampFull - taxCents(limits.full * 100, STAMP_PURCHASE_BP);
      exemption = "partial";
    }
  }

  const total = imt + stamp + stampLoan;
  return {
    ok: true as const,
    result: {
      reference: referenceCents / 100,
      imt: imt / 100,
      stampPurchase: stamp / 100,
      stampLoan: stampLoan / 100,
      total: total / 100,
      /** Total as a share of the reference value, in percent. */
      effectiveRate: referenceCents > 0 ? (total / referenceCents) * 100 : 0,
      exemption,
      youngSaving: (imtFull + stampFull - imt - stamp) / 100,
    },
  };
}

/**
 * The rest of the bill on the deed day: the property registration (registo predial), the bank's
 * appraisal, its dossier and appraisal commissions and the stamp duty charged on those
 * commissions. Everything is effective-dated data with the source it was read from.
 *
 * Registo predial: Regulamento Emolumentar dos Registos e Notariado (Decreto-Lei n.º 322-A/2001),
 * artigo 21.º, n.º 2.12 (a purchase alone) and n.º 2.1 (a purchase with one or more mortgages
 * requested at the same time), as published by the IRN on its "Custos dos serviços" page, read on
 * 2026-12-01: 250 € for the purchase, 500 € with the mortgage, so the mortgage adds 250 €.
 *
 * Bank charges: each bank's preçário. The defaults are Caixa Geral de Depósitos (preçário in force
 * since 2026-10-01, section 2.1): study 290 €, appraisal 230 €, contract formalisation 195 €.
 * Millennium bcp charges the same 230 € for a residential appraisal (preçário in force since
 * 2026-03-25). Every preçário adds Imposto do Selo at 4 % to these commissions, the rate of verba
 * 17.3.4 of the Tabela Geral do Imposto do Selo (commissions for financial services).
 *
 * LTV: the loan over the lower of the price and the appraisal, as Recomendação Macroprudencial
 * n.º 1/2026 of Banco de Portugal defines it (artigo 3.º, n.º 1).
 */
export const HOME_PURCHASE_COSTS = {
  reviewedOn: "2026-12-01",
  /** Euros, published emoluments. */
  registration: { purchase: 250, mortgage: 250 },
  /** Stamp duty on the bank's commissions, verba 17.3.4 of the Tabela Geral. */
  stampOnCommissionsBp: 400,
  /** Euros, the defaults of the editable bank charges (CGD, section 2.1). */
  bankCharges: { dossier: 290, appraisal: 230, other: 195 },
  /** Euros, Millennium bcp's appraisal of a residential property, which the page quotes. */
  millenniumAppraisal: 230,
  /** Date each price list came into force. */
  inForce: { cgd: "2026-10-01", millenniumBcp: "2026-03-25" },
  sources: {
    registration: "https://irn.justica.gov.pt/Custos-dos-servicos",
    stampDuty: "https://info.portaldasfinancas.gov.pt/pt/informacao_fiscal/codigos_tributarios/selo/Pages/ccod-selo-tabgiselo.aspx",
    cgd: "https://www.cgd.pt/Precario/Documents/2.pdf",
    millenniumBcp: "https://ind.millenniumbcp.pt/pt/Articles/Documents/precario/SECCAO_02.pdf",
    ltv: "https://www.bportugal.pt/sites/default/files/documents/2026-07/Recomendacao_Macroprudencial_n.1-2026.pdf",
  },
} as const;

/** Every amount the cash-at-closing calculator takes, in euros. */
export const HOME_PURCHASE_LIMITS = {
  price: PURCHASE_TAXES_LIMITS.price,
  taxValue: PURCHASE_TAXES_LIMITS.taxValue,
  downPayment: PURCHASE_TAXES_LIMITS.price,
  valuation: PURCHASE_TAXES_LIMITS.price,
  registration: 1_000_000,
  mortgageRegistration: 1_000_000,
  dossier: 1_000_000,
  appraisalFee: 1_000_000,
  otherCharges: 1_000_000,
} as const;

export type HomePurchaseNumberField = keyof typeof HOME_PURCHASE_LIMITS;

export interface HomePurchaseInput {
  /** Year of the deed, which picks the tax table. */
  year: PurchaseTaxYear;
  price: number;
  /** Patrimonial tax value (VPT); 0 when unknown. The higher of price and VPT is taxed. */
  taxValue: number;
  region: Region;
  use: Use;
  /** Eligibility toggle for the young-buyer exemption. Ignored unless use is ownPermanent. */
  young: boolean;
  /** Cash from savings on the deed day; the whole price for a cash purchase. */
  downPayment: number;
  /** The bank's appraisal; 0 when unknown. It is not taxed and only changes the LTV line. */
  valuation: number;
  /** Emolument of the purchase's registration. */
  registration: number;
  /** Extra emolument when the mortgage is registered at the same time; 0 for a cash purchase. */
  mortgageRegistration: number;
  /** Comissão de dossier, a bank charge. */
  dossier: number;
  /** Comissão de avaliação, a bank charge. */
  appraisalFee: number;
  /** Outros encargos, a bank charge. */
  otherCharges: number;
}

/** The calculator's starting values, which are also the page's worked example. */
export const HOME_PURCHASE_EXAMPLE: HomePurchaseInput = {
  year: PURCHASE_TAX_YEAR,
  price: 250_000,
  taxValue: 0,
  region: "mainland",
  use: "ownPermanent",
  young: false,
  downPayment: 50_000,
  valuation: 250_000,
  registration: HOME_PURCHASE_COSTS.registration.purchase,
  mortgageRegistration: HOME_PURCHASE_COSTS.registration.mortgage,
  dossier: HOME_PURCHASE_COSTS.bankCharges.dossier,
  appraisalFee: HOME_PURCHASE_COSTS.bankCharges.appraisal,
  otherCharges: HOME_PURCHASE_COSTS.bankCharges.other,
};

export type HomePurchaseError = "required" | "negative" | "tooLarge" | "downPayment";

const taxCentsOf = (value: number) => Math.max(0, Math.round(value * 100));

/**
 * The whole cash bill of a purchase: the taxes of `computePurchaseTaxes` on the price and the
 * mortgage, the registration of the purchase and of the mortgage, the appraisal and the bank's
 * commissions with the stamp duty charged on them. It reports the deed-day total of the financed
 * purchase and of a cash purchase of the same property, and the money each needs beyond the price.
 */
export function computeHomePurchaseCash(input: HomePurchaseInput) {
  const errors: Partial<Record<HomePurchaseNumberField, HomePurchaseError>> = {};
  for (const field of Object.keys(HOME_PURCHASE_LIMITS) as HomePurchaseNumberField[]) {
    const value = input[field];
    if (Number.isNaN(value)) errors[field] = "required";
    else if (value < 0) errors[field] = "negative";
    else if (value > HOME_PURCHASE_LIMITS[field]) errors[field] = "tooLarge";
  }
  if (!errors.price && !errors.downPayment && centsOf(input.downPayment) > centsOf(input.price)) {
    errors.downPayment = "downPayment";
  }
  if (Object.keys(errors).length > 0) return { ok: false as const, errors };

  const priceCents = centsOf(input.price);
  const downCents = centsOf(input.downPayment);
  const loanCents = priceCents - downCents;
  const taxes = (loan: number) => {
    const calculation = computePurchaseTaxes({
      year: input.year,
      price: input.price,
      taxValue: input.taxValue,
      loan: loan / 100,
      region: input.region,
      use: input.use,
      young: input.young,
    });
    if (!calculation.ok) throw new Error("Purchase taxes rejected a validated input");
    return calculation.result;
  };
  const financed = taxes(loanCents);
  const cash = taxes(0);

  // A cash purchase has no bank: it pays no dossier or appraisal commission, no other charge and
  // none of the 4 % stamp duty the banks add to them (verba 17.3.4). The four lines are reported
  // as zero rather than as the fields' values, so every row of the bill adds up to its total.
  const charged = loanCents > 0;
  const commissions = charged
    ? taxCentsOf(input.dossier) + taxCentsOf(input.appraisalFee) + taxCentsOf(input.otherCharges)
    : 0;
  const stampOnCommissions = charged
    ? Math.round((commissions * HOME_PURCHASE_COSTS.stampOnCommissionsBp) / BP)
    : 0;
  const bankCharges = commissions + stampOnCommissions;
  const registrationCents = taxCentsOf(input.registration);
  const mortgageRegistrationCents = loanCents > 0 ? taxCentsOf(input.mortgageRegistration) : 0;

  const taxesFinanced = taxCentsOf(financed.imt) + taxCentsOf(financed.stampPurchase) + taxCentsOf(financed.stampLoan);
  const taxesCash = taxCentsOf(cash.imt) + taxCentsOf(cash.stampPurchase);
  const costsFinanced = taxesFinanced + registrationCents + mortgageRegistrationCents + bankCharges;
  const costsCash = taxesCash + registrationCents;
  const totalFinanced = downCents + costsFinanced;
  const totalCash = priceCents + costsCash;
  const referenceCents = Math.max(priceCents, centsOf(input.taxValue));
  const appraisalCents = centsOf(input.valuation);
  const ltvBase = Math.min(priceCents, appraisalCents > 0 ? appraisalCents : priceCents);

  return {
    ok: true as const,
    result: {
      reference: referenceCents / 100,
      imt: financed.imt,
      stampPurchase: financed.stampPurchase,
      stampLoan: financed.stampLoan,
      exemption: financed.exemption,
      youngSaving: financed.youngSaving,
      /** The three taxes of the financed purchase. */
      taxesTotal: taxesFinanced / 100,
      /** Taxes as a share of the taxable value, in percent. */
      taxRate: referenceCents > 0 ? (taxesFinanced / referenceCents) * 100 : 0,
      loan: loanCents / 100,
      downPayment: downCents / 100,
      registration: registrationCents / 100,
      mortgageRegistration: mortgageRegistrationCents / 100,
      dossier: charged ? taxCentsOf(input.dossier) / 100 : 0,
      appraisalFee: charged ? taxCentsOf(input.appraisalFee) / 100 : 0,
      otherCharges: charged ? taxCentsOf(input.otherCharges) / 100 : 0,
      stampOnCommissions: stampOnCommissions / 100,
      /** The commissions and their stamp duty as charged: nothing for a cash purchase. */
      bankCharges: bankCharges / 100,
      /** Everything the deed day takes beyond the price: taxes, registration and bank charges. */
      beyondFinanced: costsFinanced / 100,
      /** The deed-day cash of the financed purchase: the down payment plus everything beyond it. */
      totalFinanced: totalFinanced / 100,
      /** The taxes of a cash purchase: purchase stamp duty only, no mortgage. */
      imtCash: cash.imt,
      stampPurchaseCash: cash.stampPurchase,
      taxesCashTotal: taxesCash / 100,
      /** Everything a cash purchase takes beyond the price: taxes and the deed's registration. */
      beyondCash: costsCash / 100,
      /** The cash of a cash purchase: the price plus everything beyond it. */
      totalCash: totalCash / 100,
      /** The loan over the lower of price and appraisal, in percent (Recomendação 1/2026). */
      ltv: ltvBase > 0 ? (loanCents / ltvBase) * 100 : 0,
      appraisalBelowPrice: appraisalCents > 0 && appraisalCents < priceCents,
    },
  };
}
