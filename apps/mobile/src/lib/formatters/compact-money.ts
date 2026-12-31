import { formatNumber, roundHalfUp } from './number-format'

/**
 * Each language's short thousands up to trillions, largest first, as the web app's
 * `notation: 'compact'` writes them. German writes thousands out ("96.000 €") and Spanish counts
 * thousands of millions ("1400 M €"). The spaces don't break a line.
 */
const COMPACT_UNITS: Readonly<Record<string, readonly (readonly [size: number, suffix: string])[]>> = {
  en: [[1e12, 'T'], [1e9, 'B'], [1e6, 'M'], [1e3, 'K']],
  pt: [[1e12, '\u00a0Bi'], [1e9, '\u00a0mM'], [1e6, '\u00a0M'], [1e3, '\u00a0mil']],
  es: [[1e12, '\u00a0B'], [1e6, '\u00a0M'], [1e3, '\u00a0mil']],
  fr: [[1e12, '\u00a0Bn'], [1e9, '\u00a0Md'], [1e6, '\u00a0M'], [1e3, '\u00a0k']],
  it: [[1e12, '\u00a0Bln'], [1e9, '\u00a0Mld'], [1e6, '\u00a0Mln'], [1e3, 'K']],
  de: [[1e12, '\u00a0Bio.'], [1e9, '\u00a0Mrd.'], [1e6, '\u00a0Mio.']],
}

/**
 * "€140K", "140 mil €": money short enough for a chart's axis or a company's figures; a plain
 * number when `currency` is null. Built by hand rather than with `notation: 'compact'`, which
 * Hermes ignores on iOS and writes out in full: the scaled number is formatted with its currency
 * and the suffix goes straight after the digits, wherever the locale puts the symbol.
 *
 * Two decimals when needed: `chartScale` steps by two significant digits, so a line at 1.02M
 * would otherwise read 1M, unevenly far from its neighbours. Digits are grouped as in every other
 * amount of the language: "2.920 €" in German, "2920 €" in Spanish.
 */
export function formatCompactMoney(value: number, currency: string | null, locale: string, maximumFractionDigits = 2): string {
  const units = COMPACT_UNITS[locale.split('-')[0]!] ?? COMPACT_UNITS.en!
  const scaledBy = (size: number) => roundHalfUp(value / size, maximumFractionDigits)
  // Judged as rounded: 999.96 billion is a trillion, not "1,000B".
  const [divisor, suffix] = units.find(([size], at) => {
    const below = units[at + 1]?.[0] ?? 1
    return Math.abs(scaledBy(below)) * below >= size
  }) ?? [1, '']
  const scaled = scaledBy(divisor)
  try {
    // Exactly the digits it needs: Hermes pads to its own minimum when only a maximum is given.
    const digits = String(scaled).split('.')[1]?.length ?? 0
    const options = { minimumFractionDigits: digits, maximumFractionDigits: digits }
    const full = formatNumber(scaled, locale, currency ? { style: 'currency', currency, ...options } : options)
    const number = formatNumber(Math.abs(scaled), locale, options)
    const at = full.indexOf(number)
    return at < 0 ? `${full}${suffix}` : `${full.slice(0, at + number.length)}${suffix}${full.slice(at + number.length)}`
  } catch {
    return `${scaled}${suffix}`
  }
}
