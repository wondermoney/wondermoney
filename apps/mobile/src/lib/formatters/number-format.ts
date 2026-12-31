import { currencyFractionDigits } from '@wondermoney/shared/budget-recurrence'
import { numberToPlainDecimal, roundedUnits } from '@wondermoney/shared/decimal'

/**
 * What the app may ask of `Intl.NumberFormat`. Left out on purpose: Hermes on iOS takes
 * `roundingMode`, `notation` and `signDisplay` without an error and does nothing with them.
 */
export type NumberFormatOptions = Readonly<{
  style?: 'decimal' | 'percent' | 'currency'
  /** An ISO 4217 code, with `style: 'currency'`. */
  currency?: string
  currencyDisplay?: 'narrowSymbol'
  minimumFractionDigits?: number
  maximumFractionDigits?: number
  useGrouping?: boolean
}>

type Formatter = Readonly<{ native: Intl.NumberFormat; decimals: number }>

/** Making a formatter costs far more than using one, and a list formats hundreds of amounts. */
const formatters = new Map<string, Formatter>()

/** The digits `Intl` would use, always both: Hermes pads to its own minimum when only a maximum is given. */
function fractionDigits({ style, currency, minimumFractionDigits, maximumFractionDigits }: NumberFormatOptions) {
  if (style === 'currency') return currencyFractionDigits(currency, { minimumFractionDigits, maximumFractionDigits })
  const maximum = maximumFractionDigits ?? Math.max(style === 'percent' ? 0 : 3, minimumFractionDigits ?? 0)
  return { minimumFractionDigits: minimumFractionDigits ?? 0, maximumFractionDigits: maximum }
}

function formatterFor(locale: string, options: NumberFormatOptions): Formatter {
  const { style, currency, currencyDisplay, minimumFractionDigits, maximumFractionDigits, useGrouping } = options
  const key = `${locale}|${style}|${currency}|${currencyDisplay}|${minimumFractionDigits}|${maximumFractionDigits}|${useGrouping}`
  const known = formatters.get(key)
  if (known) return known
  const digits = fractionDigits(options)
  const made = {
    native: new Intl.NumberFormat(locale, { ...options, ...digits }),
    // A percentage shows the number times a hundred, so it needs two decimals more.
    decimals: digits.maximumFractionDigits + (style === 'percent' ? 2 : 0),
  }
  formatters.set(key, made)
  return made
}

/**
 * `value` with at most `decimals` decimals, an exact half away from zero, as web rounds. Read from
 * the decimal digits, so 1.005 is 1.01 although it is a little less in binary.
 */
export function roundHalfUp(value: number, decimals: number): number {
  const fraction = numberToPlainDecimal(value).split('.')[1]
  if (fraction === undefined || fraction.length <= decimals) return value
  return (Math.sign(value) * roundedUnits(value, decimals)) / 10 ** decimals
}

/**
 * Every number the app shows goes through here (lint refuses `Intl.NumberFormat` elsewhere). Hermes
 * on iOS rounds an exact half to the even digit, 12.5% to "12%", where web and the standard say
 * "13%", so the number is rounded before it is formatted.
 *
 * Money on a screen goes through `Amount` or `money-display.ts`, which hide it in privacy mode.
 */
export function formatNumber(value: number, locale: string, options: NumberFormatOptions = {}): string {
  const { native, decimals } = formatterFor(locale, options)
  return native.format(roundHalfUp(value, decimals))
}
