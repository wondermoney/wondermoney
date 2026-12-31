import {
  monthComparisonScope,
  reportTransactionScope,
  spendingVsNormalScope,
  subcategoryKeys,
  type TransactionReportScope,
} from '@wondermoney/shared/report-transactions'
import { useRouter } from 'expo-router'

import type { CategoriesResponse } from '@/features/categories/categories-contract'
import { reportTransactionsHref, type TransactionsReport } from '@/features/transactions/transactions-link'

import type { ReportFilters, SpendingVsNormalResponse } from './reports-contract'

/** Opens the transactions behind a figure; null for a figure with no list of its own. */
export type OpenTransactions = (() => void) | null

/**
 * The transactions behind the reports' figures, the same ones web links: what each report counted
 * is shared code (`@wondermoney/shared/report-transactions`). The list is pushed over the report,
 * so going back finds it as it was.
 */
export function useReportTransactions(filters: ReportFilters) {
  const router = useRouter()
  const opens = (report: TransactionsReport, scope: TransactionReportScope | null): OpenTransactions => (
    scope && (() => router.push(reportTransactionsHref(report, scope)))
  )
  return {
    spendingByCategory: () => opens('spending-by-category', reportTransactionScope(filters, 'out')),
    monthComparison: (categoryKey: string, month: string) => opens('month-comparison', monthComparisonScope(filters, { categoryKey, month })),
    /**
     * `categories` is what a top-level figure's subcategories are read from. Until it has loaded
     * a subcategory in the figure could be missing from the list, so nothing opens.
     */
    spendingVsNormal: (report: SpendingVsNormalResponse, categories: CategoriesResponse['categories'] | undefined) => {
      if (!categories) return () => null
      const children = subcategoryKeys(report.data.rows, categories)
      return (categoryKey: string) => opens('spending-vs-normal', spendingVsNormalScope(filters, {
        categoryKey, children, month: report.data.month, readAt: report.generatedAt,
      }))
    },
  }
}
