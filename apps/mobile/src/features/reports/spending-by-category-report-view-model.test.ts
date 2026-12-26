import { mapSpendingByCategoryReport } from './spending-by-category-report-view-model'

const row = (categoryKey: string, totalAmount: number, name = categoryKey) => ({
  categoryKey, parentKey: null, name, color: '#111111', totalAmount, transactionCount: 1, percentOfTotal: 0,
})

describe('spending-by-category report view model', () => {
  it('sorts bars by amount descending and computes proportional widths relative to the largest', () => {
    const result = mapSpendingByCategoryReport({ data: [row('a', 50), row('b', 100)] }, undefined, 'Other')
    expect(result.bars.map((b) => b.key)).toEqual(['b', 'a'])
    expect(result.bars.find((b) => b.key === 'b')?.widthPercent).toBe(100)
    expect(result.bars.find((b) => b.key === 'a')?.widthPercent).toBe(50)
  })

  it('states and compares the totals the API worked out from unrounded amounts', () => {
    const current = { data: [row('a', 0.01), row('b', 0.01)], totals: { totalAmount: 0.03 } }
    const prior = { data: [row('a', 0.01)], totals: { totalAmount: 0.02 } }
    const result = mapSpendingByCategoryReport(current, prior, 'Other')
    expect(result.total).toBe(0.03)
    expect(result.trend?.delta).toBeCloseTo(0.01, 6)
  })

  it('folds categories beyond the top 12 into a single Other bucket', () => {
    const rows = Array.from({ length: 14 }, (_, i) => row(`cat-${i}`, 14 - i))
    const result = mapSpendingByCategoryReport({ data: rows }, undefined, 'Other')
    expect(result.bars).toHaveLength(13)
    const other = result.bars.find((b) => b.key === '__other__')
    expect(other?.name).toBe('Other')
    expect(other?.amount).toBe(1 + 2) // the 13th and 14th smallest, folded
  })

  it.each([
    { currencyCode: 'JPY', unit: 1 },
    { currencyCode: 'EUR', unit: 0.01 },
    { currencyCode: 'KWD', unit: 0.001 },
  ])('adds the rest up in $currencyCode before rounding', ({ currencyCode, unit }) => {
    const completeness = { currencyCode, isComplete: true, unconvertedTransactions: 0 }
    const top = Array.from({ length: 12 }, (_, i) => row(`cat-${i}`, 100))
    const rest = (units: number, totalAmount: number) => [1, 2].map((i) => ({ ...row(`rest-${i}`, totalAmount), exactAmount: Number((units * unit).toFixed(4)) }))
    const otherOf = (rows: ReturnType<typeof rest>) => mapSpendingByCategoryReport({ data: [...top, ...rows], completeness }, undefined, 'Other').bars[12]?.amount
    expect(otherOf(rest(1.4, unit))).toBe(3 * unit)
    expect(otherOf(rest(0.2, 0))).toBeUndefined()
  })

  it('omits the Other bucket entirely when there is nothing beyond the top 12', () => {
    const rows = Array.from({ length: 5 }, (_, i) => row(`cat-${i}`, 5 - i))
    const result = mapSpendingByCategoryReport({ data: rows }, undefined, 'Other')
    expect(result.bars.find((b) => b.key === '__other__')).toBeUndefined()
  })

  it('computes a delta from a recorded zero baseline and omits the comparison without one', () => {
    const current = { data: [row('a', 100), row('b', 50)] }
    const withoutPrior = mapSpendingByCategoryReport(current, undefined, 'Other')
    expect(withoutPrior.total).toBe(150)
    expect(withoutPrior.trend).toBeNull()
    expect(mapSpendingByCategoryReport(current, { data: [] }, 'Other').trend).toEqual({ delta: 150, percent: null })
  })

  it('computes the delta and percent against a supplied prior period', () => {
    const result = mapSpendingByCategoryReport({ data: [row('a', 150)] }, { data: [row('a', 100)] }, 'Other')
    expect(result.trend).toEqual({ delta: 50, percent: 50 })
  })

  it('returns an empty bar list and zero total for no data', () => {
    const result = mapSpendingByCategoryReport({ data: [] }, undefined, 'Other')
    expect(result.bars).toEqual([])
    expect(result.total).toBe(0)
  })
})
