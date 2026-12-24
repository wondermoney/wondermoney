/**
 * The fraction digits a price per unit needs, as options for `useFormatCurrency()` or props for
 * `<Amount>`.
 *
 * Two decimals keep fewer than two significant digits of a price under 0.1, and none of one under
 * 0.005: a coin bought at 0.000012 read `€0.00`. Such a price shows up to four significant digits;
 * any other one is formatted as every amount is. Only for prices per unit: a total keeps the
 * currency's own decimals.
 */
export function unitPriceDigits(
  price: number | null | undefined,
): { maximumFractionDigits?: number } {
  if (!price || !Number.isFinite(price) || Math.abs(price) >= 0.1) return {};
  const exponent = Number(price.toExponential().split("e")[1]);
  // 100 is the most `Intl.NumberFormat` takes.
  return { maximumFractionDigits: Math.min(100, 3 - exponent) };
}
