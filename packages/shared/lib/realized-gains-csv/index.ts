import { currencyDecimals } from '../budget-recurrence';
import { neutralizeCsvFormula } from '../csv-escape';
import { numberToPlainDecimal } from '../decimal';

/**
 * The CSV of a portfolio's sales, as the web app downloads it and the mobile app shares it. Each
 * client passes the headers in its reader's language and writes the text with `csvFileText`.
 */

/** What the file reads of a sale from `/v1/portfolio/realized-gains`. */
export interface RealizedGainsCsvSale {
  /** Unknown when the sale reads an unconverted trade. */
  costBasis: number | null;
  currencyCode: string | null;
  /** ISO 8601. */
  date: string;
  financialAssetName: string;
  /** ISO 8601. */
  holdingPeriodStart: string | null;
  portfolioName: string;
  proceeds: number;
  quantity: number;
  realizedGain: number | null;
  symbol: string;
}

/** Column headers, in the viewer's language. */
export interface RealizedGainsCsvLabels {
  asset: string;
  costBasis: string;
  currency: string;
  date: string;
  heldSince: string;
  name: string;
  portfolio: string;
  proceeds: string;
  quantity: string;
  realizedGain: string;
}

/** The file's name without its extension: the year it covers, or every year with none chosen. */
export const realizedGainsCsvName = (year: number | null) => `realized-gains-${year ?? 'all-years'}`;

/** The columns in file order. */
export function realizedGainsCsvColumns(labels: RealizedGainsCsvLabels): string[] {
  return [
    labels.date,
    labels.portfolio,
    labels.asset,
    labels.name,
    labels.quantity,
    labels.proceeds,
    labels.costBasis,
    labels.realizedGain,
    labels.currency,
    labels.heldSince,
  ];
}

/**
 * An amount with its currency's decimals, 2 when that is not known. One that rounds to zero has no
 * sign: "-0" is not a loss.
 */
function amountText(amount: number, { currencyCode }: RealizedGainsCsvSale) {
  const text = amount.toFixed(currencyDecimals(currencyCode ?? ''));
  return Number(text) === 0 ? text.replace('-', '') : text;
}

/** The API has already put each date on the viewer's calendar for the year filter. */
const reportDay = (iso: string | null) => (iso ? iso.slice(0, 10) : '');

/**
 * One CSV row per sale, in the order given (the on-screen list's order).
 * Amounts are plain decimals with a dot, so a spreadsheet in any locale reads
 * them as numbers; the currency is its own column.
 */
export function realizedGainsCsvRows(
  sales: readonly RealizedGainsCsvSale[],
  labels: RealizedGainsCsvLabels,
): Record<string, string>[] {
  return sales.map((sale) => ({
    [labels.date]: reportDay(sale.date),
    [labels.portfolio]: neutralizeCsvFormula(sale.portfolioName),
    [labels.asset]: neutralizeCsvFormula(sale.symbol),
    [labels.name]: neutralizeCsvFormula(sale.financialAssetName),
    [labels.quantity]: numberToPlainDecimal(sale.quantity),
    [labels.proceeds]: amountText(sale.proceeds, sale),
    [labels.costBasis]: sale.costBasis === null ? '' : amountText(sale.costBasis, sale),
    [labels.realizedGain]: sale.realizedGain === null ? '' : amountText(sale.realizedGain, sale),
    [labels.currency]: neutralizeCsvFormula(sale.currencyCode ?? ''),
    [labels.heldSince]: reportDay(sale.holdingPeriodStart),
  }));
}
