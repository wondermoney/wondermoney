interface RepaymentAmounts {
  feeAmount: number;
  interestAmount: number;
  principalAmount: number;
  totalPaymentAmount: number;
}

interface Decimal {
  coefficient: bigint;
  places: number;
}

const ZERO = BigInt(0);
const ONE = BigInt(1);
const TWO = BigInt(2);
const TEN = BigInt(10);

// Keep the decimal digits of the finite number that will be sent over JSON.
function asDecimal(value: number): Decimal {
  const [mantissa, exponent] = value.toExponential().split('e');
  const [whole, fraction = ''] = mantissa!.split('.');
  return { coefficient: BigInt(`${whole}${fraction}`), places: fraction.length - Number(exponent) };
}

function inUnits(value: Decimal, places: number): bigint {
  return value.coefficient * TEN ** BigInt(places - value.places);
}

function roundedCents(value: bigint, cent: bigint): bigint {
  const sign = BigInt(Math.sign(Number(value)));
  const magnitude = value * sign;
  const cents = magnitude / cent;
  const doubled = TWO * (magnitude % cent);
  const roundUp = doubled > cent || (doubled === cent && cents % TWO !== ZERO);
  return (roundUp ? cents + ONE : cents) * sign;
}

/** Match the API's inclusive one-cent limit without rounding away smaller differences. */
export function exceedsRepaymentAmountLimit(amount: number, limit: number): boolean {
  const amountValue = asDecimal(amount);
  const limitValue = asDecimal(limit);
  const places = Math.max(2, amountValue.places, limitValue.places);
  const cent = TEN ** BigInt(places - 2);
  return inUnits(amountValue, places) > inUnits(limitValue, places) + cent;
}

/** Match the API's rounding of the exact sum and total to cents, half to even. */
export function repaymentComponentsMatchTotal(amounts: RepaymentAmounts): boolean {
  const parts = [amounts.feeAmount, amounts.interestAmount, amounts.principalAmount].map(asDecimal);
  const paid = asDecimal(amounts.totalPaymentAmount);
  const places = Math.max(2, paid.places, ...parts.map((part) => part.places));
  const cent = TEN ** BigInt(places - 2);
  const sum = parts.reduce((result, part) => result + inUnits(part, places), ZERO);
  return roundedCents(sum, cent) === roundedCents(inUnits(paid, places), cent);
}
