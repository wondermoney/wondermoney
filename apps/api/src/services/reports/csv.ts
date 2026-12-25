import { csvEscape, currencyDecimals, neutralizeCsvFormula, toCsv } from '@wondermoney/shared';
import { Big } from 'big.js';
import type { Response } from 'express';

import { DISPLAY_SCALE } from '@utils/money';

/**
 * Shared report CSV formatting.
 *
 * CSV contract: UTF-8 BOM, RFC 4180 escaping (quotes doubled, fields with
 * commas/quotes/newlines wrapped in quotes) plus formula-injection neutralization
 * (shared with web via `@wondermoney/shared`), amounts as fixed-point numbers in
 * their currency's decimals (none in yen, two in euros, three in dinars) and
 * percentages in two, so a re-import matches the JSON `data` field byte-for-byte.
 */
export { csvEscape, neutralizeCsvFormula, toCsv };

/** An amount in `currency`, already rounded by {@link roundAmount}, as a CSV cell. */
export function formatAmount(value: number, currency: string): string {
  return value.toFixed(currencyDecimals(currency));
}

/** `value` rounded half up, to two decimals unless told otherwise. */
export function round2(value: number, decimals: number = DISPLAY_SCALE): number {
  if (!Number.isFinite(value)) return value;
  return Number(new Big(value).toFixed(decimals, Big.roundHalfUp));
}

/** An amount in `currency` as a report states it: rounded half up to the currency's decimals. */
export function roundAmount(value: number, currency: string): number {
  return round2(value, currencyDecimals(currency));
}

/** Report percentage of a positive baseline, rounded once at the final division. */
export function reportPercentage(numerator: number, baseline: number): number {
  // Use a separate constructor so neither setting affects ledger arithmetic.
  const PercentageDecimal = Big();
  PercentageDecimal.DP = DISPLAY_SCALE;
  PercentageDecimal.RM = Big.roundHalfUp;
  return Number(new PercentageDecimal(numerator).times(100).div(baseline));
}

export function sendCsv(res: Response, filename: string, csv: string): Response {
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  return res.send(csv);
}
