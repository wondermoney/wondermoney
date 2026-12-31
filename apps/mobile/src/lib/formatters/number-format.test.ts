import { formatCompactMoney } from './compact-money'
import { formatCurrency, formatPercentagePoints } from './financial'
import { formatAsIos } from './ios-number-format.test-fixtures'
import { formatNumber, type NumberFormatOptions } from './number-format'

const spaces = (text: string) => text.replace(/[\u00a0\u202f]/g, ' ')
const each = (values: readonly number[], options: NumberFormatOptions = {}, locale = 'en') => values.map((value) => spaces(formatNumber(value, locale, options)))

// An iPhone's own formatter rounds these halves to the even digit; the expected texts are web's.
let restore: () => void
beforeAll(() => { restore = formatAsIos() })
afterAll(() => restore())

describe('formatNumber on an iPhone', () => {
  it('starts from a formatter that rounds a half to the even digit', () => {
    const own = (value: number, options: Intl.NumberFormatOptions) => new Intl.NumberFormat('en', options).format(value)
    expect([0.125, 0.375, 1.005, -10.125, 1234.565].map((value) => own(value, { maximumFractionDigits: 2, minimumFractionDigits: 2 }))).toEqual(['0.12', '0.38', '1.00', '-10.12', '1,234.56'])
    expect([0.125, 0.575].map((value) => own(value, { style: 'percent', maximumFractionDigits: 0 }))).toEqual(['12%', '57%'])
    expect(own(0.125, { maximumFractionDigits: 2, roundingMode: 'halfExpand' } as Intl.NumberFormatOptions)).toBe('0.12')
  })

  it('rounds an exact half away from zero, also below zero', () => {
    expect(each([0.5, 1.5, 2.5, -0.5, -2.5], { maximumFractionDigits: 0 })).toEqual(['1', '2', '3', '-1', '-3'])
    expect(each([10.125, -10.125, 1_000_000.125, 99.995], { minimumFractionDigits: 2, maximumFractionDigits: 2 })).toEqual(['10.13', '-10.13', '1,000,000.13', '100.00'])
  })

  it('reads a half from the digits, not from what the number is in binary', () => {
    expect(each([1.005, 2.675, 8.345, 0.285, 1.115, -1.005], { minimumFractionDigits: 2, maximumFractionDigits: 2 })).toEqual(['1.01', '2.68', '8.35', '0.29', '1.12', '-1.01'])
  })

  it('leaves everything that is not a half as it was', () => {
    expect(each([0.1249, 0.1251, 1.2, 12], { maximumFractionDigits: 2 })).toEqual(['0.12', '0.13', '1.2', '12'])
    expect(each([0.1, 1e-7, 1.23456789012, 1e21], { maximumFractionDigits: 20 })).toEqual(['0.1', '0.0000001', '1.23456789012', '1,000,000,000,000,000,000,000'])
    expect(each([9_007_199_254_740_991, 123_456_789_012.5], { maximumFractionDigits: 0 })).toEqual(['9,007,199,254,740,991', '123,456,789,013'])
    expect(each([-0, -0.4], { maximumFractionDigits: 0 })).toEqual(['-0', '-0'])
    expect(each([Number.NaN, Number.NEGATIVE_INFINITY])).toEqual(['NaN', '-∞'])
  })

  it('rounds a percentage on the digits it shows', () => {
    expect(each([0.125, 0.135, 0.145, 0.575, 0.005, -0.125], { style: 'percent' })).toEqual(['13%', '14%', '15%', '58%', '1%', '-13%'])
    expect(each([0.1225, 0.0005, 0.5], { style: 'percent', maximumFractionDigits: 1 })).toEqual(['12.3%', '0.1%', '50%'])
  })

  it('uses three decimals at most, and as many as asked for at least, as Intl does', () => {
    expect(each([1234, 1.2345, 0.0005])).toEqual(['1,234', '1.235', '0.001'])
    expect(each([1.5], { minimumFractionDigits: 4 })).toEqual(['1.5000'])
    expect(each([12_345.5], { useGrouping: false })).toEqual(['12345.5'])
  })

  it('keeps the format of each language', () => {
    const texts = { en: '€1,234.57 -€12,345.13 13%', de: '1.234,57 € -12.345,13 € 13 %', 'pt-PT': '1234,57 € -12 345,13 € 13%', fr: '1 234,57 € -12 345,13 € 13 %', es: '1234,57 € -12.345,13 € 13 %', it: '1234,57 € -12.345,13 € 13%' }
    for (const [locale, text] of Object.entries(texts)) {
      expect([...each([1234.565, -12_345.125], { style: 'currency', currency: 'EUR' }, locale), ...each([0.125], { style: 'percent' }, locale)].join(' ')).toBe(text)
    }
  })

  it('makes each formatter once', () => {
    const Formatter = Intl.NumberFormat
    let made = 0
    Intl.NumberFormat = new Proxy(Formatter, { construct: (target, args) => { made += 1; return new target(...args as [string]) } })
    try {
      for (let row = 0; row < 500; row += 1) formatNumber(row / 8, 'de', { style: 'currency', currency: 'CHF' })
      formatNumber(1, 'de', { style: 'currency', currency: 'SEK' })
      expect(made).toBe(2)
    } finally {
      Intl.NumberFormat = Formatter
    }
  })

  it('refuses a currency that is not one, every time', () => {
    expect(() => formatNumber(1, 'en', { style: 'currency', currency: 'no' })).toThrow(RangeError)
    expect(() => formatNumber(1, 'en', { style: 'currency', currency: 'no' })).toThrow(RangeError)
  })
})

describe('the money and percentage formatters on an iPhone', () => {
  it('round as web does in currencies with no, two and three decimals', () => {
    const money = (value: number, currency: string) => spaces(formatCurrency(value, { locale: 'en', currency }))
    expect([money(12.5, 'JPY'), money(-12.5, 'JPY'), money(10.125, 'EUR'), money(1.005, 'EUR'), money(1.0005, 'KWD'), money(1.2345, 'KWD')])
      .toEqual(['¥13', '-¥13', '€10.13', '€1.01', 'KWD 1.001', 'KWD 1.235'])
    expect(formatCurrency(12.5, { locale: 'en', currency: 'EUR', maximumFractionDigits: 0 })).toBe('€13')
  })

  it('round percentage points and short amounts', () => {
    expect(formatPercentagePoints(12.5, 'en')).toBe('+13%')
    expect(formatPercentagePoints(-12.25, 'en', { maximumFractionDigits: 1 })).toBe('-12.3%')
    // Web's compact notation: 1005 is €1.01K and 1,250,000 with one decimal €1.3M.
    expect([formatCompactMoney(1005, 'EUR', 'en'), formatCompactMoney(1_250_000, 'EUR', 'en', 1), formatCompactMoney(-1_250_000, 'EUR', 'en', 1)]).toEqual(['€1.01K', '€1.3M', '-€1.3M'])
  })
})
