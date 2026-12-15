import { decimalToUnits } from "@/lib/account/transaction-split";

const MAX_MONTHS = 1200;
const UNITS_PER_CENT = 100n;
const MONTHLY_RATE_DIVISOR = 120_000n;

export interface PayoffPoint {
  balance: number;
  month: number;
}

/** Round a nonnegative ratio to the nearest integer, choosing the even result at a tie. */
function roundHalfEven(numerator: bigint, denominator: bigint): bigint {
  const quotient = numerator / denominator;
  const doubledRemainder = (numerator % denominator) * 2n;
  const up = doubledRemainder > denominator ||
    (doubledRemainder === denominator && quotient % 2n !== 0n);
  return up ? quotient + 1n : quotient;
}

/** Build the debt chart using the API's cent rounding for interest and principal. */
export function buildPayoffSeries(input: {
  annualInterestRateBps: number;
  balance: number;
  monthlyPayment: number;
}): PayoffPoint[] {
  const { annualInterestRateBps, balance, monthlyPayment } = input;
  if (!Number.isSafeInteger(annualInterestRateBps) || annualInterestRateBps < 0) return [];
  const balanceUnits = decimalToUnits(balance.toFixed(4));
  const paymentUnits = decimalToUnits(monthlyPayment.toFixed(4));
  if (balanceUnits === null || balanceUnits <= 0n || paymentUnits === null || paymentUnits <= 0n) return [];

  const rateBps = BigInt(annualInterestRateBps);
  let balanceCents = roundHalfEven(balanceUnits, UNITS_PER_CENT);
  if (balanceCents === 0n) return [];
  const points: PayoffPoint[] = [{ balance: Number(balanceCents) / 100, month: 0 }];
  for (let month = 1; balanceCents > 0n && month <= MAX_MONTHS; month++) {
    const interest = roundHalfEven(balanceCents * rateBps, MONTHLY_RATE_DIVISOR);
    const principalUnits = paymentUnits - interest * UNITS_PER_CENT;
    if (principalUnits <= 0n) return [];
    const principal = roundHalfEven(principalUnits, UNITS_PER_CENT);
    if (principal === 0n) return [];
    balanceCents = principal >= balanceCents ? 0n : balanceCents - principal;
    points.push({ balance: Number(balanceCents) / 100, month });
  }
  return balanceCents === 0n ? points : [];
}
