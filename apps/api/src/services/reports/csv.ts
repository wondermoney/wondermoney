import { csvEscape, neutralizeCsvFormula, toCsv } from '@wondermoney/shared';
import { Big } from 'big.js';
import type { Response } from 'express';

import { DISPLAY_SCALE } from '@utils/money';

/**
 * Shared report CSV formatting.
 *
 * CSV contract: UTF-8 BOM, RFC 4180 escaping (quotes doubled, fields with
 * commas/quotes/newlines wrapped in quotes) plus formula-injection neutralization
 * (shared with web via `@wondermoney/shared`), numbers as 2-decimal fixed-point
 * so a re-import matches the JSON `data` field byte-for-byte.
 */
export { csvEscape, neutralizeCsvFormula, toCsv };

export function formatAmount(value: number): string {
  return value.toFixed(2);
}

export function round2(value: number): number {
  if (!Number.isFinite(value)) return value;
  return Number(new Big(value).toFixed(DISPLAY_SCALE, Big.roundHalfUp));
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
