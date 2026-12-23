import { mapBudgetVsActualReport } from './budget-vs-actual-view-model'

const row = (overrides: Partial<{ categoryKey: string; name: string; color: string; budgeted: number; actual: number; variance: number; percentUsed: number }> = {}) => ({
  categoryKey: 'groceries',
  name: 'Groceries',
  color: '#22c55e',
  budgeted: 400,
  actual: 320,
  variance: 80,
  percentUsed: 80,
  ...overrides,
})

describe('budget-vs-actual view model', () => {
  it('flags rows over 100% as over-budget and leaves the rest untouched', () => {
    const result = mapBudgetVsActualReport({
      data: [row({ categoryKey: 'a', percentUsed: 80 }), row({ categoryKey: 'b', actual: 480, variance: -80, percentUsed: 120 })],
      generatedAt: '2026-08-11T00:00:00.000Z',
    })
    expect(result.rows.find((r) => r.categoryKey === 'a')?.overBudget).toBe(false)
    expect(result.rows.find((r) => r.categoryKey === 'b')?.overBudget).toBe(true)
  })

  it('flags overspending independently of the rounded percentage or a zero budget', () => {
    const { rows } = mapBudgetVsActualReport({
      data: [
        row({ categoryKey: 'zero', actual: 8, budgeted: 0, variance: -8, percentUsed: 0 }),
        row({ categoryKey: 'rounded', actual: 400.01, variance: -0.01, percentUsed: 100 }),
      ],
      generatedAt: '2026-08-11T00:00:00.000Z',
    })
    expect(rows.find((item) => item.categoryKey === 'zero')).toMatchObject({ overBudget: true, percentUsed: null })
    expect(rows.find((item) => item.categoryKey === 'rounded')).toMatchObject({ overBudget: true, percentUsed: 100 })
  })

  it('treats exactly 100% as not over budget', () => {
    const result = mapBudgetVsActualReport({ data: [row({ percentUsed: 100 })], generatedAt: '2026-08-11T00:00:00.000Z' })
    expect(result.rows[0]?.overBudget).toBe(false)
  })

  it('sorts rows by percentUsed descending, most overspent first', () => {
    const result = mapBudgetVsActualReport({
      data: [
        row({ categoryKey: 'low', percentUsed: 20 }),
        row({ categoryKey: 'high', percentUsed: 150 }),
        row({ categoryKey: 'mid', percentUsed: 60 }),
      ],
      generatedAt: '2026-08-11T00:00:00.000Z',
    })
    expect(result.rows.map((r) => r.categoryKey)).toEqual(['high', 'mid', 'low'])
  })

  it('prioritizes spending with no budget above budgeted and inactive categories', () => {
    const { rows } = mapBudgetVsActualReport({
      data: [
        row({ categoryKey: 'within', percentUsed: 80 }),
        row({ categoryKey: 'over', actual: 480, variance: -80, percentUsed: 120 }),
        row({ categoryKey: 'unbudgeted-small', budgeted: 0, actual: 20, variance: -20, percentUsed: 0 }),
        row({ categoryKey: 'inactive', budgeted: 0, actual: 0, variance: 0, percentUsed: 0 }),
        row({ categoryKey: 'unbudgeted-large', budgeted: 0, actual: 200, variance: -200, percentUsed: 0 }),
      ],
      generatedAt: '2026-08-11T00:00:00.000Z',
    })
    expect(rows.map((item) => item.categoryKey)).toEqual(['unbudgeted-large', 'unbudgeted-small', 'over', 'within', 'inactive'])
    expect(rows[0]?.percentUsed).toBeNull()
  })

  it('passes generatedAt through and returns an empty list for no rows', () => {
    const result = mapBudgetVsActualReport({ data: [], generatedAt: '2026-08-11T00:00:00.000Z' })
    expect(result).toEqual({ rows: [], generatedAt: '2026-08-11T00:00:00.000Z' })
  })
})
