import { useTranslation } from 'react-i18next'
import { StyleSheet, View } from 'react-native'

import { Amount } from '@/components/ui/amount'
import { Button } from '@/components/ui/button'
import { Text } from '@/components/ui/text'
import { UnconvertedAmountsNote } from '@/components/ui/unconverted-amounts-note'
import type { CategoryViewModel } from '@/features/categories/categories-view-model'
import { memberFilterLabel, type HouseholdMembersModel } from '@/features/household/member-attribution'
import type { TagsState } from '@/features/tags/tag-picker-sheet'
import type { AmountsCompleteness } from '@/lib/api/completeness'
import { themeTokens } from '@/theme/tokens'
import { usePalette } from '@/theme/use-palette'

import { categoryFilterOptions, chosenCategoryLabels } from './transaction-filter-options'
import type { TransactionFilters } from './transactions-contract'
import { reportTitleKey, type TransactionsReport } from './transactions-link'

/** The report's figure a ledger was opened from. */
export type TransactionsReportSource = Readonly<{
  report: TransactionsReport
  /** The filters are still the ones the figure was counted with. */
  asCounted: boolean
  /** What the rows add up to, as the API sums them; null when it did not say. */
  totalAmount: number | null
  completeness: AmountsCompleteness | null
  /** The names of the merchants filtered by, as far as the loaded rows tell. */
  merchantNames: readonly string[]
}>

/**
 * Web's `TransactionsReportScope`: the list holds the rows behind a report's figure, and what they
 * add up to. The sum comes from the API with the list's count, summed the way the report sums
 * (only the spending lines of a split, in the reader's currency), so it is the figure that was
 * tapped, and a row with no exchange rate is named rather than silently missing.
 *
 * It also names the filters, since several have no control of their own in the ledger.
 */
export function TransactionsReportPanel({ source, filters, accountChoices = [], categories, members, tags, locale, disabled, onShowAll }: Readonly<{
  source: TransactionsReportSource
  filters: TransactionFilters
  accountChoices?: readonly Readonly<{ id: number; name: string | null }>[]
  categories: Readonly<{ status: 'loading' | 'error' }> | Readonly<{ status: 'loaded'; categories: readonly CategoryViewModel[] }>
  members: HouseholdMembersModel
  tags: TagsState
  locale: string
  disabled: boolean
  onShowAll: () => void
}>) {
  const { t } = useTranslation()
  const palette = usePalette()
  /** The names of what is chosen, or how many there are while a name is missing. */
  const named = (chosen: readonly number[] | undefined, names: readonly (string | null | undefined)[]) => {
    if (!chosen?.length) return null
    return names.length > 0 && names.every(Boolean) ? names.join(', ') : t('reports.filters.selectedCount', { count: chosen.length })
  }
  const accountIds = filters.accountIds ?? []
  const tagIds = filters.tagIds ?? []
  const merchantIds = filters.merchantIds ?? []
  const categoryNames = categories.status === 'loaded' ? chosenCategoryLabels(categoryFilterOptions(categories.categories), filters.categoryIds ?? []) : []
  const lines = [
    { key: 'member', label: t('memberAttribution.filterTitle'), value: filters.memberKeys?.[0] === undefined ? null : memberFilterLabel(filters.memberKeys[0], members, t) },
    { key: 'accounts', label: t('reports.filters.accounts'), value: named(accountIds, accountIds.map((id) => accountChoices.find((account) => account.id === id)?.name)) },
    { key: 'categories', label: t('reports.filters.categories'), value: named(filters.categoryIds, categoryNames) },
    { key: 'merchants', label: t('reports.filters.merchants'), value: named(merchantIds, source.merchantNames.length === merchantIds.length ? source.merchantNames : []) },
    { key: 'tags', label: t('reports.filters.tags'), value: named(tagIds, tagIds.map((id) => tags.status === 'loaded' ? tags.tags.find((tag) => tag.tagKey === id)?.name : null)) },
    { key: 'currency', label: t('reports.filters.currency'), value: filters.memberCurrency ?? null },
    { key: 'pending', value: filters.statuses?.includes('PENDING') ? t('reports.filters.withPending') : null },
    { key: 'transfers', value: filters.excludeTransfers ? null : t('reports.filters.withTransfers') },
  ].filter((line) => line.value !== null)

  return (
    <View style={[styles.panel, { borderColor: palette.border }]} testID="transactions-report">
      <View style={styles.text}>
        <Text accessibilityRole="header" variant="metaStrong">{t('reports.transactions.from', { report: t(reportTitleKey(source.report)) })}</Text>
        {source.asCounted ? <Text tone="muted" variant="meta">{t('reports.transactions.description')}</Text> : null}
      </View>
      {lines.length > 0 ? (
        <View style={styles.lines}>
          {lines.map((line) => (
            <Text key={line.key} testID={`transactions-report-${line.key}`} variant="meta">
              {line.label ? <Text tone="muted" variant="meta">{`${line.label}  `}</Text> : null}
              {line.value}
            </Text>
          ))}
        </View>
      ) : null}
      <View style={styles.sum}>
        <Text tone="muted" variant="meta">{t('reports.transactions.sum')}</Text>
        <Amount currency={source.completeness?.currencyCode} locale={locale} size="amountLarge" testID="transactions-report-sum" value={source.totalAmount} />
      </View>
      <UnconvertedAmountsNote completeness={source.completeness} />
      <Button disabled={disabled} label={t('transactions.insight.showAll')} onPress={onShowAll} style={styles.showAll} variant="link" />
    </View>
  )
}

const { radius, spacing } = themeTokens

const styles = StyleSheet.create({
  panel: { borderWidth: 1, borderRadius: radius.lg, padding: spacing[4], gap: spacing[3] },
  text: { gap: spacing[1] },
  lines: { gap: spacing[1] },
  sum: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'baseline', columnGap: spacing[2] },
  showAll: { alignSelf: 'flex-start' },
})
