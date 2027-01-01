/**
 * Category G, art. 10(1)(k): mainland residents' personal, non-security fungible cryptoassets bought for EUR and
 * sold for EUR cash. Manual FIFO lots, not an inventory or an exchange-history importer.
 * Amounts enter/leave in euros; all arithmetic is in integer cents, like investmentTax.ts.
 *
 * CIRS checked 2026-12-02 for 2026 income, and again on 2027-01-01 for 2027 income: the 2027 budget
 * (Lei n.º 71-D/2026, art. 92.º) leaves arts. 43, 44, 51 and 72 alone and keeps art. 10(1)(k) and (20) to (24).
 * The sale date picks the year (art. 10(3)); one balance holds one year's sales only.
 * Lei 24-D/2022 introduced these rules from
 * 2023-01-01; its art. 220 counts pre-2023 holding time. DL 97/2026 renumbered art. 10:
 * the 365-day exclusion is now (22), previously (19), and the swap rule (23), previously (20).
 * Art. 10(24)'s published cross-references still use the old numbers: jurisdiction exceptions
 * are therefore excluded conservatively. Art. 43(7) disallows certain counterparty losses.
 * Art. 43(8)(g), (9): oldest acquisitions first, separately per provider. Users must prepare
 * the lot allocation; a sale crossing lots must be split with proportionate proceeds/fees.
 * Art. 10(4)(a), 44(1)(f), 51(1)(b): proceeds minus acquisition and necessary actual expenses.
 * Art. 43(1): same-year balance; art. 72(1)(c): 28% on a positive balance. The compulsory
 * aggregation of art. 72(14) concerns (b), not (k). Optional aggregation under 72(13), prior
 * losses, other category G assets, foreign tax credits and special regimes are not modelled.
 */
const cirs = "https://info.portaldasfinancas.gov.pt/pt/informacao_fiscal/codigos_tributarios/cirs_rep/Pages/";
export const CRYPTO_TAX = {
  years: [2026, 2027],
  effectiveFrom: "2026-01-01",
  effectiveTo: "2027-12-31",
  reviewed: "2027-01-01",
  rateBp: 2800,
  maxAmount: 100_000_000,
  sources: {
    gains: `${cirs}irs10.aspx`,
    balance: `${cirs}irs43.aspx`,
    proceeds: `${cirs}irs44.aspx`,
    fees: `${cirs}irs51.aspx`,
    rate: `${cirs}irs72.aspx`,
    budget2027: "https://diariodarepublica.pt/dr/detalhe/lei/71-d-2026-1208661855",
    commencement: "https://info.portaldasfinancas.gov.pt/pt/informacao_fiscal/legislacao/diplomas_legislativos/Documents/Lei_24_D_2022.pdf",
  },
} as const;

export const CRYPTO_DISPOSAL_KINDS = [
  "cash", "swap", "payment", "nft", "security", "reward", "business", "gift", "transfer", "exit",
] as const;
export type CryptoDisposalKind = typeof CRYPTO_DISPOSAL_KINDS[number];
export interface CryptoSale {
  kind: CryptoDisposalKind;
  acquired: string;
  disposed: string;
  /** Documented EUR purchase cost of the FIFO quantity sold, excluding fees. */
  acquisition: number;
  /** Gross EUR proceeds, before sale fees. */
  proceeds: number;
  purchaseFees: number;
  saleFees: number;
}
export interface CryptoTaxInput {
  year: number;
  /** Mainland Portugal, ordinary regime only; regional rates and special regimes are excluded. */
  resident: boolean;
  eligibleJurisdictions: boolean;
  fifoConfirmed: boolean;
  sales: readonly CryptoSale[];
}
export const CRYPTO_TAX_EXAMPLE: CryptoTaxInput = {
  year: 2026, resident: true, eligibleJurisdictions: true, fifoConfirmed: true,
  sales: [
    { kind: "cash", acquired: "2026-01-10", disposed: "2026-06-10", acquisition: 5_000, proceeds: 6_500, purchaseFees: 20, saleFees: 30 },
    { kind: "cash", acquired: "2026-02-01", disposed: "2026-08-01", acquisition: 1_000, proceeds: 700, purchaseFees: 0, saleFees: 0 },
    { kind: "cash", acquired: "2025-01-01", disposed: "2026-01-01", acquisition: 2_000, proceeds: 4_000, purchaseFees: 0, saleFees: 0 },
  ],
};

export type CryptoTaxYear = typeof CRYPTO_TAX.years[number];
const isCryptoTaxYear = (year: number): year is CryptoTaxYear => (CRYPTO_TAX.years as readonly number[]).includes(year);

/** The income year of a balance: the first sale's, when it is a supported one. The other sales must be in it too. */
export function cryptoIncomeYear(sales: readonly CryptoSale[]): CryptoTaxYear {
  const year = Number(sales[0]?.disposed.slice(0, 4));
  return isCryptoTaxYear(year) ? year : CRYPTO_TAX.years[0];
}

/** Strict ISO calendar dates, avoiding local-time/DST and Date's overflow normalisation. */
function calendarDay(value: string): number | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || value < "2009-01-01") return null;
  const timestamp = Date.parse(`${value}T00:00:00Z`);
  if (!Number.isFinite(timestamp) || new Date(timestamp).toISOString().slice(0, 10) !== value) return null;
  return timestamp / 86_400_000;
}

export function computeCryptoTax(input: CryptoTaxInput) {
  const errors: Record<string, string> = {};
  if (!isCryptoTaxYear(input.year)) errors.year = "year";
  for (const field of ["resident", "eligibleJurisdictions", "fifoConfirmed"] as const) {
    if (!input[field]) errors[field] = "scope";
  }
  if (!input.sales.length) errors.sales = "empty";
  input.sales.forEach((sale, index) => {
    if (sale.kind !== "cash") errors[`${index}.kind`] = "unsupported";
    const acquired = calendarDay(sale.acquired);
    const disposed = calendarDay(sale.disposed);
    if (acquired === null) errors[`${index}.acquired`] = "date";
    if (disposed === null) errors[`${index}.disposed`] = "date";
    else if (!sale.disposed.startsWith(`${input.year}-`)) errors[`${index}.disposed`] = "year";
    if (acquired !== null && disposed !== null && acquired > disposed) errors[`${index}.acquired`] = "order";
    for (const field of ["acquisition", "proceeds", "purchaseFees", "saleFees"] as const) {
      const value = sale[field];
      if (!Number.isFinite(value) || value < 0 || value > CRYPTO_TAX.maxAmount) errors[`${index}.${field}`] = "amount";
    }
  });
  if (Object.keys(errors).length) return { ok: false as const, errors };

  const cents = (value: number) => Math.round(value * 100);
  const sales = input.sales.map((sale) => {
    const days = calendarDay(sale.disposed)! - calendarDay(sale.acquired)!;
    const feesCents = cents(sale.purchaseFees) + cents(sale.saleFees);
    const gainCents = cents(sale.proceeds) - cents(sale.acquisition) - feesCents;
    return { days, feesCents, gainCents, excluded: days >= 365 };
  });
  const sum = (pick: (sale: typeof sales[number]) => number) => sales.reduce((total, sale) => total + pick(sale), 0);
  const balanceCents = sum((sale) => sale.excluded ? 0 : sale.gainCents);
  const taxableCents = Math.max(0, balanceCents);
  return {
    ok: true as const,
    result: {
      sales: sales.map((sale) => ({ days: sale.days, excluded: sale.excluded, gain: sale.gainCents / 100 })),
      balance: balanceCents / 100,
      taxable: taxableCents / 100,
      excludedGains: sum((sale) => sale.excluded ? Math.max(0, sale.gainCents) : 0) / 100,
      excludedLosses: sum((sale) => sale.excluded ? Math.max(0, -sale.gainCents) : 0) / 100,
      fees: sum((sale) => sale.feesCents) / 100,
      tax: Math.round(taxableCents * CRYPTO_TAX.rateBp / 10_000) / 100,
    },
  };
}
