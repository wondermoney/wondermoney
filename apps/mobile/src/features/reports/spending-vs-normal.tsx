import { useTranslation } from 'react-i18next'
import { StyleSheet, View } from 'react-native'

import { LeadStat, LeadStats } from '@/components/ui/lead-stats'
import { Text } from '@/components/ui/text'
import { UnconvertedAmountsNote } from '@/components/ui/unconverted-amounts-note'
import { themeTokens } from '@/theme/tokens'

import { MonthPickerField } from './month-picker-field'
import { reportCurrencyCode } from './report-currency'
import type { ReportCategoryMarks } from './report-filter-options'
import { ReportEmptyState, ReportSection, ReportSectionFailure, ReportSectionLoading, useReportCategoryName } from './report-screen-parts'
import type { useSpendingVsNormal } from './use-spending-vs-normal'

export function SpendingVsNormal({ query, categoryMarks }: {
  query: ReturnType<typeof useSpendingVsNormal>
  categoryMarks?: ReportCategoryMarks
}) {
  const { t, i18n } = useTranslation()
  const categoryName = useReportCategoryName()
  const locale = i18n.resolvedLanguage ?? i18n.language ?? 'en'
  // Hermes handles signDisplay differently on iOS and Android. Sign the rounded
  // percentage explicitly so a small change never appears as +0% or -0%.
  const percent = new Intl.NumberFormat(locale, { style: 'percent', maximumFractionDigits: 0 })
  const formatChange = (ratio: number) => {
    const delta = ratio - 1
    if (Math.abs(delta) < 0.005) return percent.format(0)
    return (delta > 0 ? '+' : '') + percent.format(delta)
  }
  const { data, month, setMonth } = query
  const currency = reportCurrencyCode(data)
  if (query.isAccessTransition) return null

  return (
    <ReportSection
      testID="spending-vs-normal-report"
      title={t('reports.spendingVsNormal.title')}
      description={t('reports.spendingVsNormal.subtitle')}
      summary={<MonthPickerField label={t('reports.spendingVsNormal.month')} value={month} onChange={setMonth} />}
    >
      {query.isLoading ? <ReportSectionLoading label={t('reports.spendingVsNormal.title')} /> : !data ? (
        <ReportSectionFailure invalid={query.invalid} onRetry={query.refetch} />
      ) : (
        <>
          <UnconvertedAmountsNote completeness={data.completeness} />
          {data.data.rows.length === 0 ? (
            <ReportEmptyState icon="pie-chart" title={t('reports.spendingVsNormal.noData.title')} description={t('reports.spendingVsNormal.noData.description')} />
          ) : null}
          {data.data.rows.map((row) => {
            const change = row.ratio === null
              ? t(row.normal === null ? 'reports.spendingVsNormal.noBaseline' : 'reports.spendingVsNormal.baselineTooSmall')
              : formatChange(row.ratio)
            return (
              <View key={row.categoryKey} style={[styles.row, row.parentKey !== null && styles.child]}>
                <Text variant={row.parentKey === null ? 'section' : 'label'}>
                  {categoryName(row.name, categoryMarks?.get(row.categoryKey)?.isSystemCategory)}
                </Text>
                <LeadStats>
                  <LeadStat label={t('reports.spendingVsNormal.spent')} value={row.total} currency={currency} locale={locale} />
                  <LeadStat label={t('reports.spendingVsNormal.normal')} value={row.normal} currency={currency} locale={locale} />
                  <LeadStat label={t('reports.spendingVsNormal.change')} text={change} />
                </LeadStats>
              </View>
            )
          })}
        </>
      )}
    </ReportSection>
  )
}

const styles = StyleSheet.create({
  row: { gap: themeTokens.spacing[2], paddingVertical: themeTokens.spacing[2] },
  child: { paddingStart: themeTokens.spacing[4] },
})
