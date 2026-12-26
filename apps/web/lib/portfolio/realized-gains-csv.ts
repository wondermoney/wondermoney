import { currencyDecimals } from "@wondermoney/shared/budget-recurrence";
import { neutralizeCsvFormula } from "@wondermoney/shared/csv-escape";
import { numberToPlainDecimal } from "@wondermoney/shared/decimal";

import type { RealizedDisposal } from "@/lib/api/portfolio/useRealizedGains";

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

/** The columns in file order. */
export function realizedGainsCsvColumns(labels: RealizedGainsCsvLabels) {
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
function amountText(amount: number, { currencyCode }: RealizedDisposal) {
  const text = amount.toFixed(currencyDecimals(currencyCode ?? ""));
  return Number(text) === 0 ? text.replace("-", "") : text;
}

/** The API has already put each date on the viewer's calendar for the year filter. */
const reportDay = (iso: string | null) => (iso ? iso.slice(0, 10) : "");

/**
 * One CSV row per sale, in the order given (the on-screen list's order).
 * Amounts are plain decimals with a dot and two places, so a spreadsheet in
 * any locale reads them as numbers; the currency is its own column.
 */
export function realizedGainsCsvRows(
  disposals: RealizedDisposal[],
  labels: RealizedGainsCsvLabels,
): Record<string, string>[] {
  return disposals.map((disposal) => ({
    [labels.date]: reportDay(disposal.date),
    [labels.portfolio]: neutralizeCsvFormula(disposal.portfolioName),
    [labels.asset]: neutralizeCsvFormula(disposal.symbol),
    [labels.name]: neutralizeCsvFormula(disposal.financialAssetName),
    [labels.quantity]: numberToPlainDecimal(disposal.quantity),
    [labels.proceeds]: amountText(disposal.proceeds, disposal),
    [labels.costBasis]: disposal.costBasis === null
        ? ""
        : amountText(disposal.costBasis, disposal),
    [labels.realizedGain]: disposal.realizedGain === null
        ? ""
        : amountText(disposal.realizedGain, disposal),
    [labels.currency]: neutralizeCsvFormula(disposal.currencyCode ?? ""),
    [labels.heldSince]: reportDay(disposal.holdingPeriodStart),
  }));
}
