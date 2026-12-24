/** Report amounts arrive rounded to cents. Round the ratio once, half away
 * from zero, so both gains and losses keep exact rounding ties. */
export function reportChangePercent(changeCents: number, basisCents: number, digits: 1 | 2): number | null {
  if (basisCents <= 0) return null
  const scale = 10 ** digits
  const numerator = BigInt(Math.abs(changeCents)) * BigInt(100 * scale)
  const denominator = BigInt(basisCents)
  const rounded = (2n * numerator + denominator) / (2n * denominator)
  if (rounded === 0n) return 0
  return Math.sign(changeCents) * Number(rounded) / scale
}
