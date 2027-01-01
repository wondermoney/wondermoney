import { priceScale, tickDigits } from './price-scale'

describe('priceScale', () => {
  it.each([
    ['a share over a year', [262.4, 338.9], [250, 275, 300, 325, 350]],
    ['close prices', [1.0831, 1.0874], [1.082, 1.084, 1.086, 1.088]],
    ['a price that never moved', [50, 50], [46, 48, 50, 52, 54]],
    ['a coin worth a fraction of a cent', [0.0000112, 0.0000129], [0.000011, 0.0000115, 0.000012, 0.0000125, 0.000013, 0.0000135]],
    ['prices near zero, which has nothing below it', [0.5, 12], [0, 5, 10, 15]],
    ['nothing but zero', [0, 0], [0, 0.25, 0.5, 0.75, 1]],
    ['a price below zero', [-37.6, 12], [-60, -40, -20, 0, 20]],
  ])('%s', (_name, values, ticks) => {
    const scale = priceScale(values)
    expect(scale.ticks).toEqual(ticks)
    expect(scale.min).toBeLessThanOrEqual(Math.min(...values))
    expect(scale.max).toBeGreaterThanOrEqual(Math.max(...values))
  })
})

describe('tickDigits', () => {
  it('shows a very high price that barely moves with the decimals its steps need', () => {
    const { ticks } = priceScale([712_345.5, 712_346.1])
    expect(tickDigits(ticks, 'USD')).toEqual({ minimumFractionDigits: 2, maximumFractionDigits: 2 })
  })

  it.each([
    [[240, 260], 'USD', 0],
    [[97.5, 100], 'USD', 2],
    [[1.08, 1.0825], 'USD', 4],
    [[3250, 3250.5], 'JPY', 1],
    [[97.5, 100], null, 2],
    [[0.000011, 0.0000115], 'USD', 7],
    [[0.00000011, 0.000000115], 'USD', 9],
    [[712345.4, 712345.6, 712345.8, 712346, 712346.2], 'USD', 2],
    [[712345.4, 712345.6, 712345.8, 712346, 712346.2], null, 2],
  ])('%j in %s: %d', (ticks, currency, digits) => {
    expect(tickDigits(ticks, currency)).toEqual({ minimumFractionDigits: digits, maximumFractionDigits: digits })
  })
})
