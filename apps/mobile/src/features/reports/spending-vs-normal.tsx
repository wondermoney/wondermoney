import { spendingVsNormalTone } from '@wondermoney/shared/report-transactions'
import { useTranslation } from 'react-i18next'
import { StyleSheet, View } from 'react-native'

import { Amount } from '@/components/ui/amount'
import { Icon } from '@/components/ui/icon'
import { Text } from '@/components/ui/text'
import { UnconvertedAmountsNote } from '@/components/ui/unconverted-amounts-note'
import { useFormatMoney } from '@/lib/formatters/money-display'
import { formatNumber } from '@/lib/formatters/number-format'
import { themeTokens } from '@/theme/tokens'
import { usePalette } from '@/theme/use-palette'

import { MonthPickerField } from './month-picker-field'
import { reportCurrencyCode } from './report-currency'
import type { ReportCategoryMarks } from './report-filter-options'
import { ReportCardRows, ReportCategoryMark, ReportEmptyState, ReportSection, ReportSectionFailure, ReportSectionLoading, useReportCategoryName } from './report-screen-parts'
import type { OpenTransactions } from './use-report-transactions'
import type { useSpendingVsNormal } from './use-spending-vs-normal'

export type SpendingVsNormalProps = Readonly<{
  query: ReturnType<typeof useSpendingVsNormal>
  categoryMarks?: ReportCategoryMarks
  /** What a category's spending opens. */
  transactionsOf?: (categoryKey: string) => OpenTransactions
}>

/**
 * Web's `SpendingVsNormalReport` at phone width: its table, a row per category with the
 * subcategories set in under it. A category over its usual amount says so in words beside its
 * name, with an icon, and its change is in the same ink. What was spent opens the transactions
 * behind it.
 */
export function SpendingVsNormal({ query, categoryMarks, transactionsOf }: SpendingVsNormalProps) {
  const { t, i18n } = useTranslation()
  const palette = usePalette()
  const formatMoney = useFormatMoney()
  const categoryName = useReportCategoryName()
  const locale = i18n.resolvedLanguage ?? i18n.language ?? 'en'
  // Hermes handles signDisplay differently on iOS and Android. Sign the rounded
  // percentage explicitly so a small change never appears as +0% or -0%.
  const percent = (value: number) => formatNumber(value, locale, { style: 'percent' })
  const formatChange = (ratio: number) => {
    const delta = ratio - 1
    if (Math.abs(delta) < 0.005) return percent(0)
    return (delta > 0 ? '+' : '') + percent(delta)
  }
  const { data, month, setMonth } = query
  const currency = reportCurrencyCode(data)
  if (query.isAccessTransition) return null

  const money = (value: number) => formatMoney(value, { locale, currency })
  const amount = (value: number | null) => <Amount currency={currency} locale={locale} value={value} />

  return (
    <ReportSection
      testID="spending-vs-normal-report"
      title={t('reports.spendingVsNormal.title')}
      description={t('reports.spendingVsNormal.subtitle')}
      summary={<MonthPickerField label={t('reports.spendingVsNormal.month')} value={month} onChange={setMonth} testID="spending-vs-normal-month" />}
    >
      {query.isLoading ? <ReportSectionLoading label={t('reports.spendingVsNormal.title')} /> : !data ? (
        <ReportSectionFailure invalid={query.invalid} onRetry={query.refetch} />
      ) : (
        <>
          <UnconvertedAmountsNote completeness={data.completeness} />
          {data.data.rows.length === 0 ? (
            <ReportEmptyState icon="pie-chart" title={t('reports.spendingVsNormal.noData.title')} description={t('reports.spendingVsNormal.noData.description')} />
          ) : (
            <ReportCardRows
              rows={data.data.rows.map((row) => {
                const name = categoryName(row.name, categoryMarks?.get(row.categoryKey)?.isSystemCategory)
                const tone = spendingVsNormalTone(row.ratio)
                const over = tone === 'above' || tone === 'wellAbove'
                const change = row.ratio === null
                  ? t(row.normal === null ? 'reports.spendingVsNormal.noBaseline' : 'reports.spendingVsNormal.baselineTooSmall')
                  : formatChange(row.ratio)
                const spent = `${t('reports.spendingVsNormal.spent')}, ${money(row.total)}`
                return {
                  key: row.categoryKey,
                  title: name,
                  nested: row.parentKey !== null,
                  mark: <ReportCategoryMark categoryKey={row.categoryKey} marks={categoryMarks} size="sm" />,
                  note: over ? (
                    <View style={styles.over}>
                      <Icon color={palette.destructiveText} name="trending-up" size={14} />
                      <Text style={styles.overText} tone="destructive" variant="label">{t('reports.spendingVsNormal.aboveNormal')}</Text>
                    </View>
                  ) : null,
                  accessibilityLabel: [
                    name,
                    over ? t('reports.spendingVsNormal.aboveNormal') : null,
                    spent,
                    `${t('reports.spendingVsNormal.normal')}, ${row.normal === null ? t('common.unavailable') : money(row.normal)}`,
                    `${t('reports.spendingVsNormal.change')}, ${change}`,
                  ].filter(Boolean).join(', '),
                  fields: [
                    { key: 'spent', label: t('reports.spendingVsNormal.spent'), value: amount(row.total), linkLabel: `${name}, ${spent}`, onPress: transactionsOf?.(row.categoryKey) },
                    { key: 'normal', label: t('reports.spendingVsNormal.normal'), value: amount(row.normal) },
                    {
                      key: 'change',
                      label: t('reports.spendingVsNormal.change'),
                      value: row.ratio === null
                        ? <Text tone="muted" variant="meta">{change}</Text>
                        : <Text tone={over ? 'destructive' : tone === 'below' ? 'success' : 'default'} variant="amount">{change}</Text>,
                      wide: true,
                    },
                  ],
                }
              })}
            />
          )}
        </>
      )}
    </ReportSection>
  )
}

const styles = StyleSheet.create({
  over: { flexDirection: 'row', alignItems: 'center', gap: themeTokens.spacing[1] },
  overText: { fontWeight: '500' },
})
