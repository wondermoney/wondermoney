import { useTranslation } from 'react-i18next'

import { FilterChip, FilterChipBar } from '@/components/ui/filter-chip'
import { memberFilterLabel, NO_HOUSEHOLD_MEMBERS } from '@/features/household/member-attribution'

import { mapTagFilterOptions, type ReportFilterOption } from './report-filter-options'
import type { useReportFilterOptions } from './use-report-filter-options'
import type { useReportFilters } from './use-report-filters'

/**
 * One chip per chosen value, as web's `ReportFiltersBar`: it names the filter and removes it alone.
 * The member, pending and transfer filters have a chip too, since their controls are in the sheet
 * here and on the page on web. `statusToggles` is off for a report the last two do not change.
 */
export function ReportFilterChips({ filterState, filterOptions, statusToggles }: Readonly<{
  filterState: ReturnType<typeof useReportFilters>
  filterOptions: ReturnType<typeof useReportFilterOptions>
  statusToggles: boolean
}>) {
  const { t } = useTranslation()
  const { fields } = filterState
  const members = filterOptions.members ?? NO_HOUSEHOLD_MEMBERS
  const { merchantSearch } = filterOptions

  const chosen = (id: string, label: string, options: readonly ReportFilterOption[], keys: readonly string[], onChange: (keys: readonly string[]) => void) => (
    keys.map((key) => ({
      id: `${id}-${key}`,
      label,
      value: options.find((option) => option.id === key)?.label ?? t('common.unavailable'),
      remove: () => onChange(keys.filter((other) => other !== key)),
    }))
  )
  const chips: { id: string; label?: string; value: string; remove: () => void }[] = [
    ...(fields.member === null ? [] : [{
      id: 'member', label: t('memberAttribution.filterTitle'), value: memberFilterLabel(fields.member, members, t), remove: () => filterState.setMember(null),
    }]),
    ...chosen('account', t('reports.filters.accounts'), filterOptions.accounts, fields.accountKeys, filterState.setAccountKeys),
    ...chosen('category', t('reports.filters.categories'), filterOptions.categories, fields.categoryKeys, filterState.setCategoryKeys),
    // A chosen merchant can be outside the page of results on hand, so its name is kept with the search.
    ...chosen('merchant', t('reports.filters.merchants'), [...(merchantSearch?.selectedOptions ?? []), ...filterOptions.merchants], fields.merchantKeys, (keys) => {
      merchantSearch?.onSelectionChange(keys)
      filterState.setMerchantKeys(keys)
    }),
    ...chosen('tag', t('reports.filters.tags'), mapTagFilterOptions(filterOptions.tags ?? []), fields.tagKeys, filterState.setTagKeys),
    ...(fields.currencyKey ? [{ id: 'currency', label: t('reports.filters.currency'), value: fields.currencyKey, remove: () => filterState.setCurrencyKey(undefined) }] : []),
    ...(statusToggles && fields.includePending ? [{ id: 'pending', value: t('reports.filters.withPending'), remove: () => filterState.setIncludePending(false) }] : []),
    ...(statusToggles && fields.includeTransfers ? [{ id: 'transfers', value: t('reports.filters.withTransfers'), remove: () => filterState.setIncludeTransfers(false) }] : []),
  ]
  if (chips.length === 0) return null

  return (
    <FilterChipBar>
      {chips.map((chip) => (
        <FilterChip
          key={chip.id}
          label={chip.label}
          onRemove={chip.remove}
          removeLabel={t('reports.filters.remove', { name: chip.value })}
          testID={`report-filter-${chip.id}`}
          value={chip.value}
        />
      ))}
    </FilterChipBar>
  )
}
