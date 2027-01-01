import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Pressable, StyleSheet, View } from 'react-native'

import { Button } from '@/components/ui/button'
import { FormScrollView } from '@/components/ui/form-scroll-view'
import { Modal } from '@/components/ui/modal'
import { FullScreenSafeAreaView } from '@/components/ui/screen-safe-area'
import { Text } from '@/components/ui/text'
import { themeTokens, type Palette } from '@/theme/tokens'
import { usePalette } from '@/theme/use-palette'

import { NO_HOUSEHOLD_MEMBERS } from '@/features/household/member-attribution'
import { MemberFilterField } from '@/features/household/member-filter-control'

import { mapTagFilterOptions } from './report-filter-options'
import { ReportCurrencyPicker } from './report-currency-picker'
import { Icon } from '@/components/ui/icon'
import { ReportMultiSelectPicker } from './report-multi-select-picker'
import { ReportIconButton } from './report-screen-parts'
import type { useReportFilterOptions } from './use-report-filter-options'
import type { useReportFilters } from './use-report-filters'

export type ReportFilterPanelProps = Readonly<{
  filterState: ReturnType<typeof useReportFilters>
  filterOptions: ReturnType<typeof useReportFilterOptions>
  /**
   * The pending and transfer checkboxes; off for a report they do not change (budget vs actual,
   * which counts what the budget counts).
   */
  statusToggles?: boolean
  /** @deprecated read from the colour scheme; accepted so older call sites compile. */
  palette?: Palette
}>

/**
 * Web's "Filters" outline button and the sheet it opens (`ReportFiltersBar`):
 * one labelled control per row — accounts, categories, merchants, tags, currency —
 * then the pending/transfers checkboxes (unless `statusToggles` is off). The
 * reset lives on the bar, beside the trigger, as on web.
 */
export function ReportFilterPanel({ filterState, filterOptions, statusToggles = true }: ReportFilterPanelProps) {
  const { t } = useTranslation()
  const palette = usePalette()
  const [open, setOpen] = useState(false)
  const { fields, activeFilterCount, setAccountKeys, setCategoryKeys, setMerchantKeys, setTagKeys, setCurrencyKey, setIncludePending, setIncludeTransfers, setMember } = filterState
  // Older callers and test doubles may not carry the household; it then reads as one member.
  const members = filterOptions.members ?? NO_HOUSEHOLD_MEMBERS

  // No tags, or a server too old to have any: no control.
  const tagOptions = mapTagFilterOptions(filterOptions.tags ?? [])

  const triggerLabel = t('reports.filters.openLabel', { suffix: activeFilterCount > 0 ? t('reports.filters.activeCount', { count: activeFilterCount }) : '' })
  const title = t('reports.filters.title')

  return (
    <>
      <Button
        accessibilityLabel={triggerLabel}
        icon="filter"
        count={activeFilterCount}
        label={title}
        onPress={() => setOpen(true)}
        variant="outline"
      />
      <Modal animationType="slide" onRequestClose={() => setOpen(false)} presentationStyle="pageSheet" visible={open}>
        <FullScreenSafeAreaView style={[styles.sheet, { backgroundColor: palette.background }]}>
          <View style={[styles.sheetHead, { borderBottomColor: palette.border }]}>
            <Text accessibilityRole="header" variant="section">{title}</Text>
            <ReportIconButton icon="x" label={t('reports.filters.close')} onPress={() => setOpen(false)} />
          </View>
          <FormScrollView contentContainerStyle={styles.sheetBody}>
            <View style={styles.fields}>
              <MemberFilterField model={members} onChange={setMember} value={fields.member ?? null} />
              <ReportMultiSelectPicker label={t('reports.filters.accounts')} options={filterOptions.accounts} selected={fields.accountKeys} onChange={setAccountKeys} palette={palette} loadStatus={filterOptions.accountsLoad} />
              <ReportMultiSelectPicker label={t('reports.filters.categories')} options={filterOptions.categories} selected={fields.categoryKeys} onChange={setCategoryKeys} palette={palette} loadStatus={filterOptions.categoriesLoad} />
              <ReportMultiSelectPicker label={t('reports.filters.merchants')} options={filterOptions.merchants} selected={fields.merchantKeys} onChange={setMerchantKeys} palette={palette} remoteSearch={filterOptions.merchantSearch} />
              {tagOptions.length > 0 ? (
                <ReportMultiSelectPicker label={t('reports.filters.tags')} options={tagOptions} selected={fields.tagKeys} onChange={setTagKeys} palette={palette} />
              ) : null}
              <ReportCurrencyPicker currencies={filterOptions.currencies} selected={fields.currencyKey} onChange={setCurrencyKey} palette={palette} />
            </View>
            {statusToggles ? (
              <View style={styles.toggles}>
                <ReportFilterToggle label={t('reports.filters.includePending')} value={fields.includePending} onToggle={setIncludePending} />
                <ReportFilterToggle label={t('reports.filters.includeTransfers')} value={fields.includeTransfers} onToggle={setIncludeTransfers} />
              </View>
            ) : null}
          </FormScrollView>
        </FullScreenSafeAreaView>
      </Modal>
    </>
  )
}

/** Web's `Checkbox` + label: a 16pt input-stroke square, filled primary with a check when on. */
function ReportFilterToggle({ label, value, onToggle }: { label: string; value: boolean; onToggle: (next: boolean) => void }) {
  const palette = usePalette()
  return (
    <Pressable
      accessibilityRole="switch"
      accessibilityLabel={label}
      accessibilityState={{ checked: value }}
      onPress={() => onToggle(!value)}
      style={({ pressed }) => [styles.toggleRow, pressed && styles.pressed]}
    >
      <View style={[styles.checkbox, { borderColor: value ? palette.primary : palette.input, backgroundColor: value ? palette.primary : 'transparent' }]}>
        {value ? <Icon color={palette.primaryForeground} name="check" size={14} /> : null}
      </View>
      <Text style={styles.toggleLabel} variant="meta">{label}</Text>
    </Pressable>
  )
}

const styles = StyleSheet.create({
  sheet: { flex: 1 },
  sheetHead: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: themeTokens.layout.screenPadding,
    paddingVertical: themeTokens.spacing[3],
    borderBottomWidth: 1,
  },
  sheetBody: { padding: themeTokens.layout.screenPadding, gap: themeTokens.spacing[4] },
  fields: { gap: themeTokens.spacing[4] },
  toggles: { gap: themeTokens.spacing[1] },
  toggleRow: { minHeight: themeTokens.touchTarget.minimum, flexDirection: 'row', alignItems: 'center', gap: themeTokens.spacing[2] },
  checkbox: { width: 16, height: 16, borderWidth: 1, borderRadius: themeTokens.radius.sm, alignItems: 'center', justifyContent: 'center' },
  toggleLabel: { flex: 1 },
  pressed: { opacity: 0.72 },
})
