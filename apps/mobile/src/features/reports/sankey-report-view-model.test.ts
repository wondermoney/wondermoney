import { mapSankeyReport } from './sankey-report-view-model'

const data = {
  nodes: [
    { id: 'salary', label: 'Salary', kind: 'income' as const },
    { id: 'rent', label: 'Rent', kind: 'expense' as const },
    { id: 'main', label: 'Main Account', kind: 'account' as const },
  ],
  links: [
    { source: 'salary', target: 'rent', value: 800 },
    { source: 'salary', target: 'main', value: 2200 },
  ],
}

describe('sankey report view model', () => {
  it('resolves each link source/target id to its node label', () => {
    const result = mapSankeyReport({ data })
    expect(result.links).toEqual([
      { key: 'salary-rent-0', sourceLabel: 'Salary', targetLabel: 'Rent', value: 800 },
      { key: 'salary-main-1', sourceLabel: 'Salary', targetLabel: 'Main Account', value: 2200 },
    ])
  })

  it('falls back to the raw id when a link references an unknown node', () => {
    const result = mapSankeyReport({ data: { nodes: [], links: [{ source: 'ghost-a', target: 'ghost-b', value: 10 }] } })
    expect(result.links[0]).toMatchObject({ sourceLabel: 'ghost-a', targetLabel: 'ghost-b' })
  })

  it('marks the nodes the API folds the smallest flows into, whose label it sends in English', () => {
    const nodes = [data.nodes[0]!, { id: '__other_expense', label: 'Other', kind: 'expense' as const }]
    const result = mapSankeyReport({ data: { nodes, links: [{ source: nodes[0]!.id, target: '__other_expense', value: 10 }] } })
    expect(result.links[0]).toMatchObject({ targetIsOther: true })
    expect(result.links[0]).not.toHaveProperty('sourceIsOther')
  })

  it('sums link values sourced from income nodes as the total, excluding expense/account-sourced links', () => {
    const result = mapSankeyReport({ data })
    expect(result.total).toBe(3000)
  })

  it('states the expenses the API worked out before rounding the flows', () => {
    const totals = { income: 3000, expenses: 3000.01 }
    expect(mapSankeyReport({ data, totals }).total).toBe(3000.01)
  })

  it('counts spending even when the period has no income', () => {
    const spending = { nodes: data.nodes.slice(1), links: [{ source: 'rent', target: 'main', value: 800 }] }
    const totals = { income: 0, expenses: 800.01 }
    expect(mapSankeyReport({ data: spending, totals }).total).toBe(800.01)
    expect(mapSankeyReport({ data: spending }).total).toBe(800)
  })

  it('returns zero links and total for empty data', () => {
    const result = mapSankeyReport({ data: { nodes: [], links: [] } })
    expect(result).toEqual({ links: [], total: 0 })
  })
})
