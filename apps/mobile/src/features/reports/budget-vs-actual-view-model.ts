import type { BudgetVsActualRow } from './reports-contract'

export type BudgetVsActualRowViewModel = Readonly<{
  categoryKey: string
  name: string
  color: string
  budgeted: number
  actual: number
  variance: number
  percentUsed: number | null
  overBudget: boolean
}>

export type BudgetVsActualReportViewModel = Readonly<{
  rows: readonly BudgetVsActualRowViewModel[]
  generatedAt: string
}>

const mapRow = (row: BudgetVsActualRow): BudgetVsActualRowViewModel => ({
  ...row,
  percentUsed: row.budgeted > 0 ? row.percentUsed : null,
  overBudget: row.variance < 0,
})

/** Surface spending without a budget first, then rank categories by the percentage used. */
export function mapBudgetVsActualReport(response: { data: readonly BudgetVsActualRow[]; generatedAt: string }): BudgetVsActualReportViewModel {
  const unbudgetedSpend = (row: BudgetVsActualRow) => row.budgeted <= 0 && row.variance < 0 ? -row.variance : 0
  const rows = [...response.data]
    .sort((a, b) => unbudgetedSpend(b) - unbudgetedSpend(a) || b.percentUsed - a.percentUsed)
    .map(mapRow)
  return { rows, generatedAt: response.generatedAt }
}
