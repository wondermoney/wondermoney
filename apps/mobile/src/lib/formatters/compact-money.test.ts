import { chartScale } from '@/features/net-worth/home-model'

import { formatCompactMoney } from './compact-money'

const LOCALES = ['en', 'pt-PT', 'es', 'fr', 'it', 'de']
const plainSpaces = (text: string) => text.replace(/[\u00a0\u202f]/g, ' ')

describe('formatCompactMoney', () => {
  it.each([
    ['en', '€0', '€96K', '€1.3M', '-€13K', '€1.4B', '€3T'],
    ['pt-PT', '0 €', '96 mil €', '1,3 M €', '-13 mil €', '1,4 mM €', '3 Bi €'],
    ['es', '0 €', '96 mil €', '1,3 M €', '-13 mil €', '1400 M €', '3 B €'],
    ['fr', '0 €', '96 k €', '1,3 M €', '-13 k €', '1,4 Md €', '3 Bn €'],
    ['it', '0 €', '96K €', '1,3 Mln €', '-13K €', '1,4 Mld €', '3 Bln €'],
    ['de', '0 €', '96.000 €', '1,3 Mio. €', '-13.000 €', '1,4 Mrd. €', '3 Bio. €'],
  ])('shortens money the way %s does', (locale, ...expected) => {
    expect([0, 96_000, 1_300_000, -13_000, 1_400_000_000, 3_000_000_000_000].map((value) => plainSpaces(formatCompactMoney(value, 'EUR', locale)))).toEqual(expected)
  })

  // Seen in 1.0.30: "2920 €" on the axis beside a total of "2.381,87 €".
  it.each(LOCALES)('groups thousands as the amounts beside it do in %s', (locale) => {
    for (const value of [999, 2_920, 9_999, 14_000]) {
      const amount = new Intl.NumberFormat(locale, { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 }).format(value)
      const label = formatCompactMoney(value, 'EUR', locale)
      if (!/mil|k|K/.test(label)) expect(label).toBe(amount)
    }
    expect(plainSpaces(formatCompactMoney(2_920, 'EUR', 'de'))).toBe('2.920 €')
  })

  // Jest's Node has the compact notation Hermes lacks: the one web's axes use, German's four digits aside.
  it.each(LOCALES)('names every line of a chart exactly, as web does, in %s', (locale) => {
    for (const currency of ['EUR', 'USD', 'CHF', 'JPY', 'KWD']) {
      const money = (options: Intl.NumberFormatOptions) => new Intl.NumberFormat(locale, { style: 'currency', currency, minimumFractionDigits: 0, maximumFractionDigits: 10, ...options })
      const compact = money({ notation: 'compact' })
      for (let high = 7; high < 5e9; high *= 1.37) {
        for (const low of [0, -high / 3]) {
          const ticks = chartScale([low, high]).ticks.map((tick) => (tick === 0 ? 0 : tick))
          const labels = ticks.map((tick) => formatCompactMoney(tick, currency, locale))
          expect(labels).toEqual(ticks.map((tick) => {
            const isShort = compact.formatToParts(tick).some(({ type }) => (type as string) === 'compact')
            return isShort ? compact.format(tick) : money({}).format(tick)
          }))
          expect(new Set(labels).size).toBe(ticks.length)
        }
      }
    }
  })

  it('tells evenly spaced lines apart when a step crosses a million', () => {
    const { ticks } = chartScale([0, 1_350_000])
    expect(ticks).toEqual([0, 340_000, 680_000, 1_020_000, 1_360_000])
    expect(ticks.map((tick) => formatCompactMoney(tick, 'EUR', 'en'))).toEqual(['€0', '€340K', '€680K', '€1.02M', '€1.36M'])
  })

  // Accounts, Portfolio and Reports in 1.0.30: "5000 €" and "7000 €" beside "15.000 €" and "28.000 €".
  it.each([
    ['de', ['0 €', '7.000 €', '14.000 €', '21.000 €', '28.000 €']],
    ['es', ['0 €', '7 mil €', '14 mil €', '21 mil €', '28 mil €']],
    ['pt-PT', ['0 €', '7 mil €', '14 mil €', '21 mil €', '28 mil €']],
    ['it', ['0 €', '7K €', '14K €', '21K €', '28K €']],
  ])('writes the lines of one chart alike on both sides of 10,000, in %s', (locale, labels) => {
    const { ticks } = chartScale([0, 28_000])
    expect(ticks).toEqual([0, 7_000, 14_000, 21_000, 28_000])
    expect(ticks.map((tick) => plainSpaces(formatCompactMoney(tick, 'EUR', locale)))).toEqual(labels)
  })

  it('keeps one decimal, or none, where a figure is only read and not compared', () => {
    expect(formatCompactMoney(383_285_000_000, 'USD', 'en', 1)).toBe('$383.3B')
    expect(formatCompactMoney(-1_960_000, 'EUR', 'en', 1)).toBe('-€2M')
  })

  it.each([
    ['en', 999_960_000_000, '$1T'],
    ['en', -999_960, '-$1M'],
    ['es', 999_999_960_000, '1 B US$'],
    ['de', 999_999.96, '1 Mio. $'],
    ['en', 999_940_000_000, '$999.9B'],
  ])('moves on to the next unit when rounding reaches it, in %s', (locale, value, label) => {
    expect(plainSpaces(formatCompactMoney(value, 'USD', locale, 1))).toBe(label)
  })

  it('writes a plain number when no currency is known', () => {
    expect(formatCompactMoney(3_450_000_000_000, null, 'en', 1)).toBe('3.5T')
  })
})
