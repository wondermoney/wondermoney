/** The fewest and most installments a plan can have; the API enforces the same range. */
export const MIN_INSTALLMENTS = 2;
export const MAX_INSTALLMENTS = 120;
/** The largest purchase total accepted by the installment plan API. */
export const MAX_INSTALLMENT_TOTAL = 1_000_000_000;

/**
 * The amount of each installment of a purchase of `total` paid in `count` installments, the
 * same rule the API stores: in whole cents, every installment is floor(total / count) and the
 * last one takes the remainder, so the installments always add up to exactly the total.
 *
 * Returns an empty list when the inputs do not describe a plan (a non-positive or non-finite
 * total, a count outside 2..120, or a total with fewer cents than installments), so a form
 * preview can show nothing rather than a guess.
 */
export function installmentAmounts(total: number, count: number): number[] {
  if (!Number.isFinite(total) || total <= 0 || total > MAX_INSTALLMENT_TOTAL) return [];
  if (
    !Number.isInteger(count) ||
    count < MIN_INSTALLMENTS ||
    count > MAX_INSTALLMENTS
  ) {
    return [];
  }
  const totalCents = centsOf(total);
  const baseCents = Math.floor(totalCents / count);
  // The API refuses a total that cannot give every installment a cent.
  if (baseCents < 1) return [];
  const lastCents = totalCents - baseCents * (count - 1);
  return Array.from(
    { length: count },
    (_, index) => (index === count - 1 ? lastCents : baseCents) / 100,
  );
}

/**
 * A total in cents as the API stores it: rounded once, half away from zero, from the digits
 * of the number (`10.075` is 1008), never from the float `total * 100` (1007.4999…).
 */
function centsOf(total: number): number {
  const text = String(total);
  // Exponent notation: a total under a millionth, which is no cent at all.
  if (/e/i.test(text)) return Math.round(total * 100);
  const [integer = '0', fraction = ''] = text.split('.');
  const cents = Number(integer) * 100 + Number(fraction.slice(0, 2).padEnd(2, '0'));
  return (fraction[2] ?? '0') >= '5' ? cents + 1 : cents;
}

/** The regular installment and the last one, which carries the rounding remainder. */
export function installmentPreview(
  total: number,
  count: number,
): { regular: number; last: number; count: number } | null {
  const amounts = installmentAmounts(total, count);
  if (amounts.length === 0) return null;
  return { regular: amounts[0]!, last: amounts.at(-1)!, count: amounts.length };
}
