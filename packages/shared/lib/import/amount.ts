/**
 * How every importer reads an amount: with the decimal module's rules, the file's decimal
 * separator decided once from the amounts that are unambiguous on their own, and the
 * decimals the file states kept, up to the four the money columns store. An amount that only
 * a separator could settle ("1.000", "1,234") and that nothing in the file settles is
 * refused, never guessed: read the wrong way it is a thousand times off.
 */

import { type DecimalSeparator, detectDecimalSeparator, parseDecimal } from '../decimal';

/** The decimals an imported amount keeps: the scale of the money columns (`numeric(18,4)`). */
export const IMPORT_AMOUNT_SCALE = 4;

/**
 * The file's decimal separator: the one its unambiguous amounts state, else `fallback` (the
 * format's own, where its specification defines one; none, where it does not).
 */
export function fileDecimalSeparator<Fallback extends DecimalSeparator | undefined>(
  amounts: Iterable<string>,
  fallback: Fallback
): DecimalSeparator | Fallback {
  return detectDecimalSeparator(amounts) ?? fallback;
}

/** An amount read with the file's separator, or undefined when it is not a number or is ambiguous. */
export function parseImportAmount(text: string, separator: DecimalSeparator | undefined): number | undefined {
  const decimal = parseDecimal(text, separator ? { decimalSeparator: separator } : {});
  return decimal === null ? undefined : roundImportAmount(decimal);
}

/**
 * A canonical decimal ("-1234.56789") as the JS number nearest it, rounded once to four
 * decimals, half away from zero, when it has more.
 */
export function roundImportAmount(decimal: string): number {
  const negative = decimal.startsWith('-');
  const [integer, fraction = ''] = (negative ? decimal.slice(1) : decimal).split('.');
  let scaled = BigInt(`${integer}${fraction.slice(0, IMPORT_AMOUNT_SCALE).padEnd(IMPORT_AMOUNT_SCALE, '0')}`);
  if ((fraction[IMPORT_AMOUNT_SCALE] ?? '0') >= '5') scaled += BigInt(1);
  // A BigInt has no -0, so an amount that rounds to zero reads back as 0.
  return Number(`${negative ? -scaled : scaled}e-${IMPORT_AMOUNT_SCALE}`);
}

/**
 * A sum or difference of read amounts at the amounts' own scale. They have at most four
 * decimals each, so the float noise of `+` is far from any half and rounding removes it exactly.
 */
export function roundAmount(value: number): number {
  const rounded = Math.round(value * 10 ** IMPORT_AMOUNT_SCALE) / 10 ** IMPORT_AMOUNT_SCALE;
  return rounded === 0 ? 0 : rounded;
}
