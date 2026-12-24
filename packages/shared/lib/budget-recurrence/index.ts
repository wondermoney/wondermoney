/**
 * Turning a monthly amount into what a budget category stores, shared by the web and mobile
 * clients so that applying a suggestion saves the same amount on both.
 *
 * A budget category stores an amount per occurrence and how often it occurs; a suggestion is an
 * amount per month.
 *
 * This module has no dependencies so web and mobile can import it directly
 * (`@wondermoney/shared/budget-recurrence`).
 */

const MONTHS_IN_YEAR = 12;

/**
 * The amount per occurrence that adds up to the same yearly total as `monthlyAmount` a month,
 * rounded to the currency's own decimals. 105 a month is 1,260 once a year and 90 fourteen times
 * a year. A category that occurs monthly takes the amount as it is.
 */
export function amountPerOccurrence(monthlyAmount: number, occurrencesPerYear: number, currency: string): number {
  if (occurrencesPerYear === MONTHS_IN_YEAR) return monthlyAmount;
  return roundToCurrency((monthlyAmount * MONTHS_IN_YEAR) / occurrencesPerYear, currency);
}

/** `amount` rounded to the decimals `currency` has: cents for EUR, whole yen for JPY. */
export function roundToCurrency(amount: number, currency: string): number {
  const scale = 10 ** currencyDecimals(currency);
  return Math.round(amount * scale) / scale;
}

/**
 * The currencies ISO 4217 doesn't give two decimals. Its own list, not the runtime's `Intl`, which
 * leaves out decimals that are in use (none for HUF, COP or IQD) and differs between browsers.
 */
const DECIMALS_BY_CURRENCY: ReadonlyMap<string, number> = new Map(
  Object.entries({
    0: 'BIF CLP DJF GNF ISK JPY KMF KRW PYG RWF UGX UYI VND VUV XAF XOF XPF',
    3: 'BHD IQD JOD KWD LYD OMR TND',
    4: 'CLF UYW',
  }).flatMap(([decimals, codes]) => codes.split(' ').map((code): [string, number] => [code, Number(decimals)])),
);

/**
 * How many decimals a currency has: 2 for EUR, 0 for JPY, 3 for KWD. An unknown code counts as 2.
 * The one source of it for amounts the clients round or show.
 */
export function currencyDecimals(currency: string): number {
  return DECIMALS_BY_CURRENCY.get(currency) ?? 2;
}

/**
 * The fraction digits to format an amount with: the caller's where it asks for some (a whole
 * figure, a unit price), else the currency's own. Both are always given, so `Intl` never decides.
 */
export function currencyFractionDigits(
  currency: string | null | undefined,
  options: { maximumFractionDigits?: number; minimumFractionDigits?: number } = {},
): { maximumFractionDigits: number; minimumFractionDigits: number } {
  const own = currencyDecimals(currency ?? '');
  const maximumFractionDigits = options.maximumFractionDigits ?? Math.max(own, options.minimumFractionDigits ?? 0);
  return { maximumFractionDigits, minimumFractionDigits: options.minimumFractionDigits ?? Math.min(own, maximumFractionDigits) };
}

/** `amount`, or 0 when it is too small to show in the currency's decimals, as 0.1 + 0.2 - 0.3 is. */
export function zeroIfUnshown(amount: number, currency: string): number {
  return roundToCurrency(Math.abs(amount), currency) === 0 ? 0 : amount;
}

/** Whether `spent` passes `planned` by an amount that shows, not by what floating point leaves. */
export function isOverPlan(spent: number, planned: number, currency: string): boolean {
  return zeroIfUnshown(planned - spent, currency) < 0;
}

/**
 * The fraction digits a price per unit needs, on top of the currency's own: what web and mobile
 * pass to their money formatters for a quote, a holding's price or an average buy price.
 *
 * Two decimals keep fewer than two significant digits of a price under 0.1, and none of one under
 * 0.005: a coin bought at 0.000012 read `€0.00`. Such a price shows up to four significant digits.
 * A larger one is formatted as every amount is, except that it keeps up to two decimals in a
 * currency that has fewer: a share can trade at ¥3,250.5. Only for prices per unit: a total keeps
 * the currency's own decimals. `currency` is null when it is not known.
 */
export function unitPriceDigits(price: number | null | undefined, currency: string | null | undefined): { maximumFractionDigits?: number } {
  if (!price || !Number.isFinite(price)) return {};
  if (Math.abs(price) >= 0.1) return currency && currencyDecimals(currency) < 2 ? { maximumFractionDigits: 2 } : {};
  const exponent = Number(price.toExponential().split('e')[1]);
  // 20 is the most every runtime's `Intl.NumberFormat` takes: newer ones allow 100.
  return { maximumFractionDigits: Math.min(20, 3 - exponent) };
}

/** The money columns' scale: amounts are counted in units of 0.0001. */
const UNIT_DECIMALS = 4;

/**
 * Share `magnitude` (positive, in units of 0.0001) out by `weights` (positive), in smallest amounts
 * of `decimals` decimals (a cent, a whole yen, a fils). Each share is rounded half up; what that
 * leaves over or takes too much goes one smallest amount at a time to or from the largest weights,
 * the first of equals, and never from a share that has only one while a larger one can give. What is
 * below a smallest amount (a four-decimal total) stays with the largest weight. The shares always
 * add up exactly; one is zero or less only when it rounds to nothing or there isn't a smallest
 * amount for everyone. The API saves group shares by it, and the clients preview them.
 */
export function shareInSmallestAmounts(magnitude: bigint, weights: readonly bigint[], decimals: number): bigint[] {
  const zero = BigInt(0);
  const two = BigInt(2);
  const total = weights.reduce((sum, weight) => sum + weight, zero);
  if (total === zero) return weights.map(() => zero);
  const step = BigInt(10 ** (UNIT_DECIMALS - decimals));
  const shares = weights.map((weight) => ((two * magnitude * weight + total * step) / (two * total * step)) * step);
  // A stable sort, so equal weights keep their order.
  const order = weights.map((_, index) => index).sort((a, b) => (weights[a]! < weights[b]! ? 1 : weights[a]! > weights[b]! ? -1 : 0));
  const largest = order[0]!;
  let left = magnitude - shares.reduce((sum, share) => sum + share, zero);
  shares[largest]! += left % step;
  left -= left % step;
  const change = left < zero ? -step : step;
  while (left !== zero) {
    const before = left;
    for (const index of order) {
      if (left === zero) break;
      if (shares[index]! + change <= zero) continue;
      shares[index]! += change;
      left -= change;
    }
    if (left === before) {
      shares[largest]! += left;
      break;
    }
  }
  return shares;
}
