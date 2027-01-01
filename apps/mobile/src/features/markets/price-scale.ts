import { currencyDecimals } from '@wondermoney/shared/budget-recurrence'

import type { ChartScale } from '@/features/net-worth/home-model'

/** Web's `niceStep`: 1, 2, 2.5, 5 or 10 times a power of ten. */
function niceStep(raw: number): number {
  const magnitude = 10 ** Math.floor(Math.log10(raw))
  const multiple = raw / magnitude
  return ([1, 2, 2.5, 5].find((size) => multiple <= size) ?? 10) * magnitude
}

/**
 * The y-axis of a price: round steps around the prices themselves, as web draws them. Money charts
 * start at zero (`chartScale`), which would press a year of a share's moves into a strip at the top.
 */
export function priceScale(values: readonly number[]): ChartScale {
  const low = Math.min(...values)
  const high = Math.max(...values)
  const room = high === low ? Math.abs(high) * 0.05 || 1 : (high - low) * 0.08
  const from = low < 0 ? low - room : Math.max(0, low - room)
  const step = niceStep((high + room - from) / 4)
  const first = Math.floor(from / step)
  const last = Math.ceil((high + room) / step)
  // Without the digits floating point adds: three steps of 0.1 are 0.3.
  const ticks = Array.from({ length: last - first + 1 }, (_, index) => Number(((first + index) * step).toPrecision(12)))
  return { min: ticks[0]!, max: ticks.at(-1)!, ticks }
}

/** The decimals every tick shows: those the finest of them needs, so "$250" but "$1.0825" between close prices. */
export function tickDigits(ticks: readonly number[], currency: string | null) {
  const needed = Math.max(...ticks.map((tick) => {
    // The 12 digits a tick is rounded to, as `toPrecision(12)` but always with an exponent: 712345.6 is 7.123456e+5.
    const [mantissa, exponent] = tick.toExponential(11).split('e')
    return Math.max(0, (mantissa!.replace(/\.?0+$/, '').split('.')[1]?.length ?? 0) - Number(exponent))
  }))
  const digits = needed === 0 ? 0 : Math.max(needed, currency ? currencyDecimals(currency) : 2)
  return { minimumFractionDigits: digits, maximumFractionDigits: digits }
}
