import { numberToPlainDecimal } from '@wondermoney/shared/decimal'

/** Round a magnitude to cents or basis points using the decimal digits.
 * Multiplying first would turn 10.075 into 1007.4999… instead of 1007.5. */
export function roundedHundredths(value: number): number {
  const [whole, fraction = ''] = numberToPlainDecimal(Math.abs(value)).split('.')
  const units = Number(whole) * 100 + Number(fraction.slice(0, 2).padEnd(2, '0'))
  return Math.sign(value) * ((fraction[2] ?? '0') >= '5' ? units + 1 : units)
}
