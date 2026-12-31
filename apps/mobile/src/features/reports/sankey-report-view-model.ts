import type { SankeyData } from './reports-contract'

export type SankeyLinkRow = Readonly<{ key: string; sourceLabel: string; sourceIsSystem?: boolean; sourceIsOther?: boolean; targetLabel: string; targetIsSystem?: boolean; targetIsOther?: boolean; value: number }>

export type SankeyReportViewModel = Readonly<{
  links: readonly SankeyLinkRow[]
  total: number
}>

/** The nodes the API folds the smallest categories or accounts into (`__other_expense`); it labels them in English. */
const isOtherNode = (id: string) => id.startsWith('__other_')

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
    ...(isOtherNode(link.source) ? { sourceIsOther: true } : {}),
    targetLabel: nodeById.get(link.target)?.label ?? link.target,
    targetIsSystem: nodeById.get(link.target)?.isSystemCategory,
    ...(isOtherNode(link.target) ? { targetIsOther: true } : {}),
    value: link.value,
  }))

  // The same spending can appear on both sides of the diagram. Older APIs
  // omit totals, so count just one side, as the web chart does.
  if (response.totals) return { links, total: response.totals.expenses }
  const fromIncome = response.data.links.filter((link) => nodeById.get(link.source)?.kind === 'income')
  const total = (fromIncome.length ? fromIncome : response.data.links).reduce((sum, link) => sum + link.value, 0)

  return { links, total }
}
