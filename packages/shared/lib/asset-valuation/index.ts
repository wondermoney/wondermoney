import { currencyDecimals } from '../budget-recurrence';
import { exactSum, roundedUnits } from '../decimal';

/**
 * How web and mobile read an asset's valuations, so both show the same differences.
 *
 * Web and mobile import this directly (`@wondermoney/shared/asset-valuation`), so it takes nothing
 * but the other modules they can import.
 */

/**
 * How much each valuation differs from the one before it, in the order given (newest first, as the
 * API lists them) and rounded to the decimals `currency` has. Null for the first valuation, which
 * has none before it, and for one that did not change by an amount that can be shown.
 */
export function valuationChanges(valuations: readonly { readonly value: number }[], currency: string): (number | null)[] {
  const decimals = currencyDecimals(currency);
  return valuations.map(({ value }, index) => {
    const previous = valuations[index + 1];
    if (!previous) return null;
    const change = exactSum([value, -previous.value]);
    const units = roundedUnits(change, decimals);
    return units === 0 ? null : (Math.sign(change) * units) / 10 ** decimals;
  });
}
