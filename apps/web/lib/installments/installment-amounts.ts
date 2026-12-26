import { currencyDecimals } from "@wondermoney/shared/budget-recurrence";
import { roundedUnits } from "@wondermoney/shared/decimal";

/** The fewest and most installments a plan can have; the API enforces the same range. */
export const MIN_INSTALLMENTS = 2;
export const MAX_INSTALLMENTS = 120;
/** The largest purchase total accepted by the installment plan API. */
export const MAX_INSTALLMENT_TOTAL = 1_000_000_000;

/**
 * The amount of each installment of a purchase of `total` paid in `count` installments, the
 * same rule the API stores: in the smallest amounts of `currency` (cents, whole yen, fils), every
 * installment is floor(total / count) and the last one takes the remainder, so the installments
 * always add up to exactly the total.
 *
 * Returns an empty list when the inputs do not describe a plan (a non-positive or non-finite
 * total, a count outside 2..120, or a total with fewer smallest amounts than installments), so a form
 * preview can show nothing rather than a guess.
 */
export function installmentAmounts(
  total: number,
  count: number,
  currency: string,
): number[] {
  if (!Number.isFinite(total) || total <= 0 || total > MAX_INSTALLMENT_TOTAL) return [];
  if (
    !Number.isInteger(count) ||
    count < MIN_INSTALLMENTS ||
    count > MAX_INSTALLMENTS
  ) {
    return [];
  }
  const decimals = currencyDecimals(currency);
  const totalUnits = roundedUnits(total, decimals);
  const baseUnits = Math.floor(totalUnits / count);
  // The API refuses a total that cannot give every installment a smallest amount.
  if (baseUnits < 1) return [];
  const lastUnits = totalUnits - baseUnits * (count - 1);
  return Array.from(
    { length: count },
    (_, index) => (index === count - 1 ? lastUnits : baseUnits) / 10 ** decimals,
  );
}

/** The regular installment and the last one, which carries the rounding remainder. */
export function installmentPreview(
  total: number,
  count: number,
  currency: string,
): { regular: number; last: number; count: number } | null {
  const amounts = installmentAmounts(total, count, currency);
  if (amounts.length === 0) return null;
  return { regular: amounts[0]!, last: amounts.at(-1)!, count: amounts.length };
}
