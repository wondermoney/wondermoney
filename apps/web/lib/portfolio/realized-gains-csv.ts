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

/** The amounts' decimals: the currency's own, 2 when it is not known. */
const decimals = (disposal: RealizedDisposal) =>
  currencyDecimals(disposal.currencyCode ?? "");

/** A UTC calendar day, as sales are dated and the year filter reads them. */
const utcDay = (iso: string | null) => (iso ? iso.slice(0, 10) : "");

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
    [labels.date]: utcDay(disposal.date),
    [labels.portfolio]: neutralizeCsvFormula(disposal.portfolioName),
    [labels.asset]: neutralizeCsvFormula(disposal.symbol),
    [labels.name]: neutralizeCsvFormula(disposal.financialAssetName),
    [labels.quantity]: numberToPlainDecimal(disposal.quantity),
    [labels.proceeds]: disposal.proceeds.toFixed(decimals(disposal)),
    [labels.costBasis]: disposal.costBasis?.toFixed(decimals(disposal)) ?? "",
    [labels.realizedGain]: disposal.realizedGain?.toFixed(decimals(disposal)) ?? "",
    [labels.currency]: neutralizeCsvFormula(disposal.currencyCode ?? ""),
    [labels.heldSince]: utcDay(disposal.holdingPeriodStart),
  }));
}
