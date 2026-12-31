import { numberToPlainDecimal, roundedUnits } from '@wondermoney/shared/decimal'

const Native = Intl.NumberFormat

/** Options Hermes on iOS takes without a word and does nothing with. */
const IGNORED = ['roundingMode', 'signDisplay', 'notation'] as const

function roundHalfEven(value: number, decimals: number): number {
  const fraction = numberToPlainDecimal(value).split('.')[1] ?? ''
  if (fraction.length <= decimals) return value
  const units = roundedUnits(value, decimals)
  const half = fraction.length === decimals + 1 && fraction.endsWith('5')
  return (Math.sign(value) * (half && units % 2 === 1 ? units - 1 : units)) / 10 ** decimals
}

/**
 * `Intl.NumberFormat` as Hermes answers on an iPhone, where Node would hide a difference: an exact
 * half goes to the even digit, judged on the decimal digits (1.005 is a half), and a percentage is
 * multiplied in binary first (0.575 is 57.49999999999999). Measured with Hermes 260318099.0.5 on
 * the iOS 26.5 libraries: "0.12" for 0.125, "0.38" for 0.375, "1.00" for 1.005, "57%" for 0.575.
 */
class IosNumberFormat {
  private readonly native: Intl.NumberFormat
  private readonly percent: boolean

  constructor(locale?: string, options: Intl.NumberFormatOptions = {}) {
    const known: Record<string, unknown> = { ...options }
    for (const name of IGNORED) delete known[name]
    this.native = new Native(locale, known as Intl.NumberFormatOptions)
    this.percent = options.style === 'percent'
  }

  format(value: number): string {
    const decimals = this.native.resolvedOptions().maximumFractionDigits ?? 0
    return this.native.format(this.percent ? roundHalfEven(value * 100, decimals) / 100 : roundHalfEven(value, decimals))
  }
}

/** Formats as an iPhone does from here on, until the function it returns is called. */
export function formatAsIos(): () => void {
  Intl.NumberFormat = IosNumberFormat as never
  return () => { Intl.NumberFormat = Native }
}
