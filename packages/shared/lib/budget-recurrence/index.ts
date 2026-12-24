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

const decimalsByCurrency = new Map<string, number>();

/**
 * How many decimals a currency has: 2 for EUR, 0 for JPY, 3 for KWD. An unknown code counts as 2.
 * The one source of it for amounts the clients round or show; remembered per code, since a screen
 * formats hundreds of amounts.
 */
export function currencyDecimals(currency: string): number {
  const known = decimalsByCurrency.get(currency);
  if (known !== undefined) return known;
  const decimals = readCurrencyDecimals(currency);
  decimalsByCurrency.set(currency, decimals);
  return decimals;
}

function readCurrencyDecimals(currency: string): number {
  try {
    return new Intl.NumberFormat('en', { currency, style: 'currency' }).resolvedOptions().maximumFractionDigits ?? 2;
  } catch {
    return 2;
  }
}
