import type { SankeyData } from './reports-contract'

export type SankeyLinkRow = Readonly<{ key: string; sourceLabel: string; sourceIsSystem?: boolean; targetLabel: string; targetIsSystem?: boolean; value: number }>

export type SankeyReportViewModel = Readonly<{
  links: readonly SankeyLinkRow[]
  total: number
}>

/**
 * Mobile ships Sankey as a table from day one, matching web's own documented sub-640px fallback
 * (components/reports/sankey/README.md: "Below the sm breakpoint, the SVG is replaced by a short
 * notice and a table of the same links... A full Sankey becomes unreadable on narrow screens").
 * Resolves each link's source/target node id to its label, same as that fallback table does.
 */
export function mapSankeyReport(response: { data: SankeyData; totals?: { expenses: number } }): SankeyReportViewModel {
  const nodeById = new Map(response.data.nodes.map((node) => [node.id, node]))
  const links = response.data.links.map((link, index) => ({
    key: `${link.source}-${link.target}-${index}`,
    sourceLabel: nodeById.get(link.source)?.label ?? link.source,
    sourceIsSystem: nodeById.get(link.source)?.isSystemCategory,
    targetLabel: nodeById.get(link.target)?.label ?? link.target,
    targetIsSystem: nodeById.get(link.target)?.isSystemCategory,
    value: link.value,
  }))

  const incomeNodeIds = new Set(response.data.nodes.filter((node) => node.kind === 'income').map((node) => node.id))
  // What income paid for: every expense, when there is income to pay it.
  const fromIncome = response.data.links.filter((link) => incomeNodeIds.has(link.source))
  const total = response.totals && fromIncome.length > 0
    ? response.totals.expenses
    : fromIncome.reduce((sum, link) => sum + link.value, 0)

  return { links, total }
}
