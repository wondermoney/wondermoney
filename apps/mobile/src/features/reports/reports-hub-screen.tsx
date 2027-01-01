import type { MonthReview, MonthlyResult } from '@wondermoney/shared/month-review'
import { useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { RefreshControl, ScrollView, type ScrollViewInstance, StyleSheet, View } from 'react-native'

import { PageHeader } from '@/components/ui/page-header'
import { WeeklyReviewHistory } from '@/features/net-worth/weekly-summary'
import { themeTokens } from '@/theme/tokens'
import { SafeAreaView } from '@/components/ui/screen-safe-area'
import { useCardViewport } from '@/lib/telemetry/use-card-viewport'
import { usePalette } from '@/theme/use-palette'

import { BudgetVsActualBody, type BudgetVsActualBodyProps } from './budget-vs-actual-screen'
import { CashflowReportBody, type CashflowReportBodyProps } from './cashflow-report-screen'
import { MonthComparisonReportBody, type MonthComparisonReportBodyProps } from './month-comparison-report-screen'
import { MonthlyReview } from './month-review'
import { NetWorthHistoryReportBody, type NetWorthHistoryReportBodyProps } from './net-worth-history-report-screen'
import { PortfolioPerformanceReportBody, type PortfolioPerformanceReportBodyProps } from './portfolio-performance-report-screen'
import type { ReportDatePreset } from './report-date-presets'
import { ReportFiltersBar } from './report-filters-bar'
import { styles as sharedStyles } from './report-screen-parts'
import { SankeyReportBody, type SankeyReportBodyProps } from './sankey-report-screen'
import { SpendingVsNormal, type SpendingVsNormalProps } from './spending-vs-normal'
import { SpendingByCategoryReportBody, type SpendingByCategoryReportBodyProps } from './spending-by-category-report-screen'
import type { useReportFilterOptions } from './use-report-filter-options'
import type { useReportFilters } from './use-report-filters'

export type ReportsHubScreenProps = {
  review?: MonthReview | null
  reviewResult?: MonthlyResult
  preset: ReportDatePreset
  filterState: ReturnType<typeof useReportFilters>
  filterOptions: ReturnType<typeof useReportFilterOptions>
  onSelectPreset: (preset: ReportDatePreset) => void
  refreshing: boolean
  onRefreshAll: () => void | Promise<void>
  sankey: SankeyReportBodyProps
  cashflow: CashflowReportBodyProps
  normal: SpendingVsNormalProps
  spendingByCategory: SpendingByCategoryReportBodyProps
  monthComparison: MonthComparisonReportBodyProps
  netWorthHistory: NetWorthHistoryReportBodyProps
  budgetVsActual: BudgetVsActualBodyProps
  portfolioPerformance: PortfolioPerformanceReportBodyProps
}

/**
 * Web's `/reports` at phone width: the title and one filter row (period select, Filters, reset),
 * then the reports in web's order: cash flow, spending by category, money flow, compare months,
 * spending vs normal, net worth, budgets and investments. Each
 * report keeps its own query, export and load/error state, so one failing report doesn't block
 * the rest. Reports is a destination (the bottom bar's More), so there is no back link, as on web.
 */
export function ReportsHubScreen({
  review,
  reviewResult,
  preset,
  filterState,
  filterOptions,
  onSelectPreset,
  refreshing,
  onRefreshAll,
  sankey,
  cashflow,
  normal,
  spendingByCategory,
  monthComparison,
  netWorthHistory,
  budgetVsActual,
  portfolioPerformance,
}: ReportsHubScreenProps) {
  const { t } = useTranslation()
  const palette = usePalette()
  const viewport = useCardViewport({ nested: true })
  const scroll = useRef<ScrollViewInstance>(null)
  const { categoryMarks } = filterOptions

  return (
    <SafeAreaView style={[sharedStyles.safeArea, { backgroundColor: palette.background }]}>
      <ScrollView
        ref={scroll}
        onLayout={viewport.onLayout}
        onScroll={viewport.onScroll}
        contentContainerStyle={sharedStyles.content}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void onRefreshAll()} tintColor={palette.primary} />}
      >
        <View style={sharedStyles.page}>
          {/* The title, then the one control row, then the reports. */}
          <View style={styles.lead}>
            <PageHeader title={t('reportsHub.title')} />
            <ReportFiltersBar filterOptions={filterOptions} filterState={filterState} onSelectPreset={onSelectPreset} preset={preset} />
          </View>
          <View style={sharedStyles.reports} onLayout={viewport.onContainerLayout}>
            <WeeklyReviewHistory />
            <CashflowReportBody {...cashflow} />
            {reviewResult !== undefined && (
              <MonthlyReview
                review={review ?? null}
                result={reviewResult}
                filters={filterState.filters}
                viewport={viewport}
                onOpen={(review) => {
                  onSelectPreset({ kind: 'custom', from: review.from, to: review.to })
                  scroll.current?.scrollTo({ y: 0, animated: false })
                }}
              />
            )}
            <SpendingByCategoryReportBody filters={filterState.filters} {...spendingByCategory} categoryMarks={categoryMarks} />
            <SankeyReportBody {...sankey} />
            <MonthComparisonReportBody {...monthComparison} categoryMarks={categoryMarks} />
            <SpendingVsNormal {...normal} categoryMarks={categoryMarks} />
            <NetWorthHistoryReportBody {...netWorthHistory} />
            <BudgetVsActualBody {...budgetVsActual} categoryMarks={categoryMarks} />
            <PortfolioPerformanceReportBody {...portfolioPerformance} />
          </View>
        </View>
      </ScrollView>
    </SafeAreaView>
  )
}

const styles = StyleSheet.create({
  lead: { gap: themeTokens.spacing[4] },
})
