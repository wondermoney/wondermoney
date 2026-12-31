import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { Pressable, StyleSheet, View } from 'react-native'

import { Button } from '@/components/ui/button'
import { Icon } from '@/components/ui/icon'
import { Divider } from '@/components/ui/section'
import { Sheet } from '@/components/ui/sheet'
import { Text } from '@/components/ui/text'
import { Toggle } from '@/components/ui/toggle'
import type { CategoryViewModel } from '@/features/categories/categories-view-model'
import { NO_HOUSEHOLD_MEMBERS, type HouseholdMembersModel } from '@/features/household/member-attribution'
import { MemberFilterField } from '@/features/household/member-filter-control'
import { ReportMultiSelectPicker } from '@/features/reports/report-multi-select-picker'
import { TagDot } from '@/features/tags/tag-chip'
import type { TagsState } from '@/features/tags/tag-picker-sheet'
import { themeTokens } from '@/theme/tokens'
import { usePalette } from '@/theme/use-palette'

import { TextField } from './form-field'
import { formatManualTransactionType } from './manual-transaction-types'
import { categoryFilterOptions, changeCategoryFilter, chosenCategoryLabels } from './transaction-filter-options'
import type { TransactionFilters } from './transactions-contract'
import { withNeedsReview } from './transactions-link'

/** A list longer than this gets a search field. */
const SEARCH_FROM = 9

type Scope = Readonly<{ members?: HouseholdMembersModel; perAccount?: boolean }>

/** One member or Shared; only the all-accounts ledger filters by member. */
const memberFilterOf = (filters: TransactionFilters, { members = NO_HOUSEHOLD_MEMBERS, perAccount = false }: Scope) => (
  members.multiMember && !perAccount ? filters.memberKeys?.[0] ?? null : null
)

/** How many filters in the sheet are doing something, each counted once however many values it has. */
export function countSheetFilters(filters: TransactionFilters, scope: Scope): number {
  return [
    filters.needsReview === true,
    filters.includeHidden === true,
    (filters.tagIds ?? []).length > 0,
    memberFilterOf(filters, scope) !== null,
    !scope.perAccount && (filters.accountIds ?? []).length > 0,
    (filters.categoryIds ?? []).length > 0,
    (filters.transactionTypes ?? []).length > 0,
    (filters.merchantSearch ?? '').trim() !== '',
  ].filter(Boolean).length
}

/** An empty choice is no filter at all. */
const orNone = <T,>(values: readonly T[]) => values.length > 0 ? values : undefined

/**
 * The ledger's filters. All of them are the server's, so they reach every row of the range and not
 * only the loaded pages. Accounts, categories and types each take several values, as on web.
 */
export function TransactionFiltersSheet({
  accountChoices = [],
  activeCount,
  categories = { status: 'loading' },
  disabled,
  filters,
  members = NO_HOUSEHOLD_MEMBERS,
  merchantDraft,
  onClear,
  onClose,
  onFiltersChange,
  onMerchantDraftChange,
  perAccount = false,
  tags = { status: 'loading' },
  typeChoices = [],
  visible,
}: Readonly<{
  accountChoices?: readonly Readonly<{ id: number; name: string | null }>[]
  activeCount: number
  categories?: Readonly<{ status: 'loading' | 'error' }> | Readonly<{ status: 'loaded'; categories: readonly CategoryViewModel[] }>
  /** A change to the ledger is running or waits to be confirmed. */
  disabled: boolean
  filters: TransactionFilters
  members?: HouseholdMembersModel
  merchantDraft: string
  onClear: () => void
  onClose: () => void
  onFiltersChange: (filters: TransactionFilters) => void
  onMerchantDraftChange: (value: string) => void
  perAccount?: boolean
  tags?: TagsState
  typeChoices?: readonly string[]
  visible: boolean
}>) {
  const { t } = useTranslation()
  const palette = usePalette()
  const tagIds = filters.tagIds ?? []
  const accountIds = filters.accountIds ?? []
  const categoryIds = filters.categoryIds ?? []
  const types = filters.transactionTypes ?? []
  const accountOptions = accountChoices.map(({ id, name }) => ({ id: String(id), label: name ?? t('accounts.unnamed') }))
  const categoryOptions = useMemo(() => categories.status === 'loaded' ? categoryFilterOptions(categories.categories) : [], [categories])
  const typeOptions = typeChoices.map((type) => ({ id: type, label: formatManualTransactionType(t, type) }))
  /** One choice by its name, several by how many there are. */
  const summary = (labels: readonly string[], count = labels.length) => count === 1 && labels[0] ? labels[0] : t('reports.filters.selectedCount', { count })
  const labelsOf = (options: readonly Readonly<{ id: string; label: string }>[], chosen: readonly (string | number)[]) => (
    options.filter(({ id }) => chosen.some((value) => String(value) === id)).map(({ label }) => label)
  )
  const chosenCategories = chosenCategoryLabels(categoryOptions, categoryIds)
  const toggleTag = (tagKey: number) => {
    onFiltersChange({ ...filters, tagIds: tagIds.includes(tagKey) ? tagIds.filter((key) => key !== tagKey) : [...tagIds, tagKey] })
  }

  return (
    <Sheet
      closeLabel={t('transactions.close')}
      footer={activeCount > 0 ? <Button block disabled={disabled} label={t('transactions.clearAll')} onPress={onClear} variant="outline" /> : undefined}
      onClose={onClose}
      title={t('transactions.filtersTitle')}
      visible={visible}
    >
      {members.multiMember && !perAccount ? (
        <View style={styles.section}>
          <MemberFilterField
            disabled={disabled}
            model={members}
            onChange={(value) => onFiltersChange({ ...filters, memberKeys: value === null ? undefined : [value] })}
            value={memberFilterOf(filters, { members, perAccount })}
          />
        </View>
      ) : null}
      <View>
        <ToggleRow disabled={disabled} label={t('transactions.needsReview')} value={filters.needsReview === true} onChange={(value) => onFiltersChange(withNeedsReview(filters, value))} />
        <ToggleRow disabled={disabled} label={t('transactions.showHidden')} value={filters.includeHidden === true} onChange={(value) => onFiltersChange({ ...filters, includeHidden: value })} />
      </View>
      {tags.status === 'loaded' && (tags.tags.length > 0 || tagIds.length > 0) ? (
        <>
          <Divider />
          <View accessibilityLabel={t('tags.filter')} style={styles.section}>
            <View style={styles.head}>
              <Text accessibilityRole="header" variant="metaStrong">{t('tags.filter')}</Text>
              <Text tone="muted" variant="label">{t('tags.filterNote')}</Text>
            </View>
            <View>
              {tags.tags.map((tag, index) => {
                const checked = tagIds.includes(tag.tagKey)
                return (
                  <Pressable
                    accessibilityLabel={t('tags.filterNamed', { name: tag.name })}
                    accessibilityRole="checkbox"
                    accessibilityState={{ checked, disabled }}
                    disabled={disabled}
                    key={tag.tagKey}
                    onPress={() => toggleTag(tag.tagKey)}
                    style={({ pressed }) => [styles.option, index > 0 && { borderTopWidth: 1, borderTopColor: palette.border }, pressed && { backgroundColor: palette.muted }, disabled && styles.dimmed]}
                  >
                    <TagDot color={tag.color} />
                    <Text style={styles.flex} variant="body">{tag.name}</Text>
                    {checked ? <Icon color={palette.primary} name="check" size={16} /> : null}
                  </Pressable>
                )
              })}
            </View>
          </View>
        </>
      ) : null}
      <Divider />
      <View style={styles.section}>
        <View style={styles.head}>
          <Text accessibilityRole="header" variant="metaStrong">{t('transactions.moreFilters')}</Text>
        </View>
        <TextField editable={!disabled} label={t('transactions.merchantFilter')} onChangeText={onMerchantDraftChange} placeholder={t('transactions.merchantPlaceholder')} value={merchantDraft} />
        {!perAccount && accountOptions.length > 1 ? (
          <ReportMultiSelectPicker
            disabled={disabled}
            label={t('transactions.accountFilter')}
            maxResults={Infinity}
            onChange={(chosen) => onFiltersChange({ ...filters, accountIds: orNone(chosen.map(Number)) })}
            options={accountOptions}
            palette={palette}
            placeholder={t('transactions.allAccounts')}
            searchable={accountOptions.length >= SEARCH_FROM}
            selected={accountIds.map(String)}
            summary={summary(labelsOf(accountOptions, accountIds), accountIds.length)}
          />
        ) : null}
        {categoryOptions.length > 0 ? (
          <ReportMultiSelectPicker
            disabled={disabled}
            label={t('transactions.categoryFilter')}
            maxResults={Infinity}
            onChange={(chosen) => onFiltersChange({ ...filters, categoryIds: orNone(changeCategoryFilter(categoryOptions, categoryIds, chosen.map(Number))) })}
            options={categoryOptions.map(({ id, label }) => ({ id: String(id), label }))}
            palette={palette}
            placeholder={t('transactions.allCategories')}
            searchable={categoryOptions.length >= SEARCH_FROM}
            selected={categoryIds.map(String)}
            summary={summary(chosenCategories, chosenCategories.length || categoryIds.length)}
          />
        ) : null}
        {typeOptions.length > 1 ? (
          <ReportMultiSelectPicker
            disabled={disabled}
            label={t('transactions.typeFilter')}
            maxResults={Infinity}
            onChange={(chosen) => onFiltersChange({ ...filters, transactionTypes: orNone(chosen) })}
            options={typeOptions}
            palette={palette}
            placeholder={t('transactions.allTypes')}
            searchable={typeOptions.length >= SEARCH_FROM}
            selected={types}
            summary={summary(labelsOf(typeOptions, types), types.length)}
          />
        ) : null}
      </View>
    </Sheet>
  )
}

function ToggleRow({ label, value, onChange, disabled }: { label: string; value: boolean; onChange: (value: boolean) => void; disabled: boolean }) {
  return (
    <View style={[styles.toggleRow, disabled && styles.dimmed]}>
      <Text style={styles.flex} variant="body">{label}</Text>
      <Toggle accessibilityLabel={label} disabled={disabled} onValueChange={onChange} value={value} />
    </View>
  )
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  section: { gap: themeTokens.spacing[3] },
  head: { gap: themeTokens.spacing[1] },
  option: { minHeight: themeTokens.touchTarget.minimum, flexDirection: 'row', alignItems: 'center', gap: themeTokens.spacing[3], paddingVertical: themeTokens.spacing[2] },
  toggleRow: { minHeight: themeTokens.touchTarget.minimum, flexDirection: 'row', alignItems: 'center', gap: themeTokens.spacing[3] },
  dimmed: { opacity: 0.5 },
})
