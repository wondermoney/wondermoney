/** Local-file contract between portfolio reporting and the public Portuguese estimator.
 * These are accounting figures requiring review, never filing-ready tax lots.
 * This is separate from the account data backup/export format.
 */

/** The income years the estimator has rules for, and so the years the app offers the file for. */
export const PORTFOLIO_TAX_YEARS = [2026, 2027] as const;
export type PortfolioTaxYear = (typeof PORTFOLIO_TAX_YEARS)[number];

export const isPortfolioTaxYear = (year: unknown): year is PortfolioTaxYear =>
  (PORTFOLIO_TAX_YEARS as readonly unknown[]).includes(year);

export interface PortfolioTaxSale {
  transactionKey: number;
  portfolioKey: number;
  portfolioName: string;
  symbol: string;
  date: string;
  holdingPeriodStart: string | null;
  quantity: number;
  costBasis: number;
  /** Already net of sale fees. Do not deduct those fees again. */
  proceeds: number;
  currencyCode: string | null;
  feeConversionIncomplete: boolean;
}

export interface PortfolioTaxReviewFile {
  format: 'wondermoney-portfolio-tax-review';
  version: 1;
  /** The year of every sale in the file. */
  year: PortfolioTaxYear;
  reportCurrency: string;
  sales: PortfolioTaxSale[];
}

export const PORTFOLIO_TAX_FILE_MAX_BYTES = 1_000_000;
export const PORTFOLIO_TAX_MAX_SALES = 500;

/** Strict calendar day validation, also accepting the API's UTC timestamp. */
export function calendarDay(value: unknown): string | null {
  if (
    typeof value !== 'string' ||
    !/^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}:\d{2}\.\d{3}Z)?$/.test(value)
  )
    return null;
  const day = value.slice(0, 10);
  const parsed = new Date(
    value.length === 10 ? `${value}T00:00:00.000Z` : value,
  );
  return Number.isFinite(parsed.getTime()) &&
    parsed.toISOString().slice(0, 10) === day
    ? day
    : null;
}

const record = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const identifier = (value: unknown) =>
  Number.isSafeInteger(value) && Number(value) > 0;
const text = (value: unknown) =>
  typeof value === 'string' && value.length > 0 && value.length <= 200;
const amount = (value: unknown) =>
  typeof value === 'number' &&
  Number.isFinite(value) &&
  Math.abs(value) <= 100_000_000;
const currency = (value: unknown) =>
  typeof value === 'string' && /^[A-Z]{3}$/.test(value);

/** Reject untrusted files before any of their contents become calculator input. */
export function parsePortfolioTaxReview(json: string): PortfolioTaxReviewFile {
  const fail = (): never => {
    throw new Error('Invalid portfolio tax review file');
  };
  if (json.length > PORTFOLIO_TAX_FILE_MAX_BYTES) return fail();
  const value: unknown = JSON.parse(json);
  if (
    !record(value) ||
    value.format !== 'wondermoney-portfolio-tax-review' ||
    value.version !== 1 ||
    !isPortfolioTaxYear(value.year) ||
    !currency(value.reportCurrency) ||
    !Array.isArray(value.sales) ||
    value.sales.length === 0 ||
    value.sales.length > PORTFOLIO_TAX_MAX_SALES
  )
    return fail();
  const incomeYear = value.year;
  const keys = new Set<number>();
  const sales = value.sales.map((sale: unknown): PortfolioTaxSale => {
    if (
      !record(sale) ||
      !identifier(sale.transactionKey) ||
      !identifier(sale.portfolioKey) ||
      !text(sale.symbol) ||
      !text(sale.portfolioName) ||
      !calendarDay(sale.date) ||
      !String(sale.date).startsWith(`${incomeYear}-`) ||
      (sale.holdingPeriodStart !== null &&
        !calendarDay(sale.holdingPeriodStart)) ||
      !amount(sale.quantity) ||
      Number(sale.quantity) <= 0 ||
      !amount(sale.costBasis) ||
      !amount(sale.proceeds) ||
      (sale.currencyCode !== null && !currency(sale.currencyCode)) ||
      typeof sale.feeConversionIncomplete !== 'boolean'
    )
      return fail();
    const key = Number(sale.transactionKey);
    if (keys.has(key)) return fail();
    keys.add(key);
    // Whitelist the contract; unknown fields cannot cross this boundary.
    return {
      transactionKey: key,
      portfolioKey: Number(sale.portfolioKey),
      portfolioName: String(sale.portfolioName),
      symbol: String(sale.symbol),
      date: String(sale.date),
      holdingPeriodStart: sale.holdingPeriodStart as string | null,
      quantity: Number(sale.quantity),
      costBasis: Number(sale.costBasis),
      proceeds: Number(sale.proceeds),
      currencyCode: sale.currencyCode as string | null,
      feeConversionIncomplete: sale.feeConversionIncomplete,
    };
  });
  return {
    format: 'wondermoney-portfolio-tax-review',
    version: 1,
    year: incomeYear,
    reportCurrency: String(value.reportCurrency),
    sales,
  };
}
