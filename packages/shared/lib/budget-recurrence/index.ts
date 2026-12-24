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
