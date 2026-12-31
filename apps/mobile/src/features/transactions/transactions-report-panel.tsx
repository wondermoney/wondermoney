import { useTranslation } from 'react-i18next'
import { StyleSheet, View } from 'react-native'

import { Amount } from '@/components/ui/amount'
import { Button } from '@/components/ui/button'
import { FilterChip, FilterChipBar } from '@/components/ui/filter-chip'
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
  /** The merchants filtered by, as far as the loaded rows name them. */
  merchants: readonly Readonly<{ id: number; name: string }>[]
}>

/**
 * Web's `TransactionsReportScope`: the list holds the rows behind a report's figure, and what they
 * add up to. The sum comes from the API with the list's count, summed the way the report sums
 * (only the spending lines of a split, in the reader's currency), so it is the figure that was
 * tapped, and a row with no exchange rate is named rather than silently missing.
 *
 * It also names the filters. The ones with no control of their own in the ledger are chips, each
 * removed on its own.
 */
export function TransactionsReportPanel({ source, filters, accountChoices = [], categories, members, tags, locale, disabled, onFiltersChange, onShowAll }: Readonly<{
  source: TransactionsReportSource
  filters: TransactionFilters
  accountChoices?: readonly Readonly<{ id: number; name: string | null }>[]
  categories: Readonly<{ status: 'loading' | 'error' }> | Readonly<{ status: 'loaded'; categories: readonly CategoryViewModel[] }>
  members: HouseholdMembersModel
  tags: TagsState
  locale: string
  disabled: boolean
  onFiltersChange: (filters: TransactionFilters) => void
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
    { key: 'categories', label: t('reports.filters.categories'), value: filters.uncategorized ? t('transactions.uncategorized') : named(filters.categoryIds, categoryNames) },
    { key: 'tags', label: t('reports.filters.tags'), value: named(tagIds, tagIds.map((id) => tags.status === 'loaded' ? tags.tags.find((tag) => tag.tagKey === id)?.name : null)) },
  ].filter((line) => line.value !== null)

  const withPending = filters.statuses?.includes('PENDING') ?? false
  const chips: { key: string; label?: string; value: string; without: Partial<TransactionFilters> }[] = [
    // A merchant with no loaded row has no name yet, so they go together until each has one.
    ...(source.merchants.length === merchantIds.length
      ? source.merchants.map(({ id, name }) => ({ key: `merchant-${id}`, label: t('reports.filters.merchants'), value: name, without: { merchantIds: orNone(merchantIds.filter((other) => other !== id)) } }))
      : [{ key: 'merchants', label: t('reports.filters.merchants'), value: t('reports.filters.selectedCount', { count: merchantIds.length }), without: { merchantIds: undefined } }]),
    ...(filters.memberCurrency ? [{ key: 'currency', label: t('reports.filters.currency'), value: filters.memberCurrency, without: { memberCurrency: undefined } }] : []),
    ...(withPending ? [{ key: 'pending', value: t('reports.filters.withPending'), without: { statuses: filters.statuses?.filter((status) => status !== 'PENDING') } }] : []),
    ...(filters.excludeTransfers ? [] : [{ key: 'transfers', value: t('reports.filters.withTransfers'), without: { excludeTransfers: true } }]),
  ]

  return (
    <View style={[styles.panel, { borderColor: palette.border }]} testID="transactions-report">
      <View style={styles.text}>
        <Text accessibilityRole="header" variant="metaStrong">{t('reports.transactions.from', { report: t(reportTitleKey(source.report)) })}</Text>
        <Text tone="muted" variant="meta">{t(source.asCounted ? 'reports.transactions.description' : 'reports.transactions.changed')}</Text>
      </View>
      {lines.length > 0 ? (
        <View style={styles.lines}>
          {lines.map((line) => (
            <Text key={line.key} testID={`transactions-report-${line.key}`} variant="meta">
              <Text tone="muted" variant="meta">{`${line.label}  `}</Text>
              {line.value}
            </Text>
          ))}
        </View>
      ) : null}
      {chips.length > 0 ? (
        <FilterChipBar>
          {chips.map((chip) => (
            <FilterChip
              key={chip.key}
              disabled={disabled}
              label={chip.label}
              onRemove={() => onFiltersChange({ ...filters, ...chip.without })}
              removeLabel={t('reports.filters.remove', { name: chip.value })}
              testID={`transactions-report-${chip.key}`}
              value={chip.value}
            />
          ))}
        </FilterChipBar>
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

/** An empty choice is no filter at all. */
const orNone = <T,>(values: readonly T[]) => values.length > 0 ? values : undefined

const { radius, spacing } = themeTokens

const styles = StyleSheet.create({
  panel: { borderWidth: 1, borderRadius: radius.lg, padding: spacing[4], gap: spacing[3] },
  text: { gap: spacing[1] },
  lines: { gap: spacing[1] },
  sum: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'baseline', columnGap: spacing[2] },
  showAll: { alignSelf: 'flex-start' },
})
