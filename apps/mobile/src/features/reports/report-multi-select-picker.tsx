import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native'

import { themeTokens, type Palette } from '@/theme/tokens'
import { textStyles } from '@/theme/typography'

import { Icon } from '@/components/ui/icon'

import type { ReportFilterOption } from './report-filter-options'

export type ReportPickerStatus = Readonly<{
  isLoading: boolean
  isError: boolean
  onRetry: () => void
}>

export type ReportPickerSearch = ReportPickerStatus & Readonly<{
  value: string
  onChange: (query: string) => void
  selectedOptions: readonly ReportFilterOption[]
  onSelectionChange: (selected: readonly string[]) => void
}>

export type ReportMultiSelectPickerProps = Readonly<{
  label: string
  options: readonly ReportFilterOption[]
  selected: readonly string[]
  onChange: (selected: readonly string[]) => void
  palette: Palette
  remoteSearch?: ReportPickerSearch
  loadStatus?: ReportPickerStatus
}>

const MAX_VISIBLE_RESULTS = 50

/** Same searchable/capped-list shape as markets' CanonicalValuePicker, adapted for multi-select
 * (checkbox rows, toggling membership in `selected` rather than replacing a single value). Used
 * for the reports account/category/merchant filters — each list can run from a handful of entries
 * to hundreds of merchants. */
export function ReportMultiSelectPicker({ label, options, selected, onChange, palette, remoteSearch, loadStatus }: ReportMultiSelectPickerProps) {
  const { t } = useTranslation()
  const [expanded, setExpanded] = useState(false)
  const [localQuery, setLocalQuery] = useState('')
  const query = remoteSearch?.value ?? localQuery
  const status = remoteSearch ?? loadStatus
  const selectedSet = useMemo(() => new Set(selected), [selected])

  const filtered = useMemo(() => {
    const trimmed = query.trim().toLowerCase()
    const matches = remoteSearch || trimmed === '' ? options : options.filter((option) => option.label.toLowerCase().includes(trimmed))
    if (!remoteSearch) return matches.slice(0, MAX_VISIBLE_RESULTS)
    const picked = remoteSearch.selectedOptions.filter((option) => selectedSet.has(option.id) && (trimmed === '' || option.label.toLowerCase().includes(trimmed)))
    const pickedIds = new Set(picked.map((option) => option.id))
    return [...picked, ...matches.filter((option) => !pickedIds.has(option.id)).slice(0, MAX_VISIBLE_RESULTS)]
  }, [options, query, selectedSet, remoteSearch])

  const summary = selected.length === 0
    ? t('reports.filters.placeholderAny')
    : t('reports.filters.selectedCount', { count: selected.length })

  const toggle = (id: string) => {
    const next = selectedSet.has(id) ? selected.filter((value) => value !== id) : [...selected, id]
    remoteSearch?.onSelectionChange(next)
    onChange(next)
  }

  return (
    <View style={styles.field}>
      <Text allowFontScaling style={[styles.label, { color: palette.mutedForeground }]}>{label}</Text>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${label}, ${summary}`}
        accessibilityState={{ expanded }}
        onPress={() => setExpanded((value) => !value)}
        style={({ pressed }) => [styles.summary, { borderColor: palette.input, backgroundColor: palette.background }, pressed && { opacity: 0.72 }]}
      >
        <Text allowFontScaling numberOfLines={1} style={[styles.summaryValue, { color: selected.length > 0 ? palette.foreground : palette.mutedForeground }]}>{summary}</Text>
        <Icon color={palette.mutedForeground} name={expanded ? 'chevron-up' : 'chevron-down'} />
      </Pressable>

      {expanded ? (
        <View style={[styles.panel, { borderColor: palette.border, backgroundColor: palette.card }]}>
          {selected.length > 0 ? (
            <Pressable accessibilityRole="button" onPress={() => { remoteSearch?.onSelectionChange([]); onChange([]) }} style={styles.clearRow}>
              <Text allowFontScaling style={[styles.clearLabel, { color: palette.primary }]}>{t('reports.filters.clearAll')}</Text>
            </Pressable>
          ) : null}
          <TextInput
            accessibilityLabel={t('reports.filters.searchPlaceholder', { label })}
            onChangeText={(value) => { if (remoteSearch) remoteSearch.onChange(value); else setLocalQuery(value) }}
            maxLength={remoteSearch ? 200 : undefined}
            placeholder={t('reports.filters.searchPlaceholder', { label })}
            placeholderTextColor={palette.mutedForeground}
            style={[styles.search, { color: palette.foreground, borderColor: palette.border }]}
            value={query}
          />
          {status?.isLoading ? <ActivityIndicator accessibilityLabel={t('loading')} color={palette.mutedForeground} /> : status?.isError ? (
            <View>
              <Text accessibilityRole="alert" allowFontScaling style={[styles.empty, { color: palette.mutedForeground }]}>{t('common.unavailable')}</Text>
              <Pressable accessibilityRole="button" onPress={status.onRetry} style={styles.clearRow}>
                <Text allowFontScaling style={[styles.clearLabel, { color: palette.primary }]}>{t('common.retry')}</Text>
              </Pressable>
            </View>
          ) : (
            <ScrollView style={styles.list} keyboardShouldPersistTaps="handled" nestedScrollEnabled>
              {filtered.map((item) => (
                <Pressable
                  key={item.id}
                  accessibilityRole="checkbox"
                  accessibilityLabel={item.label}
                  accessibilityState={{ checked: selectedSet.has(item.id) }}
                  onPress={() => toggle(item.id)}
                  style={styles.optionRow}
                >
                  <View style={[styles.checkbox, { borderColor: palette.primary }, selectedSet.has(item.id) && { backgroundColor: palette.primary }]} />
                  <Text allowFontScaling style={[styles.optionLabel, { color: palette.foreground }]}>{item.label}</Text>
                </Pressable>
              ))}
              {filtered.length === 0 ? <Text allowFontScaling style={[styles.empty, { color: palette.mutedForeground }]}>{t('reports.filters.noResults')}</Text> : null}
            </ScrollView>
          )}
        </View>
      ) : null}
    </View>
  )
}

const styles = StyleSheet.create({
  field: { gap: themeTokens.spacing[2] },
  summary: { minHeight: themeTokens.size.control, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: themeTokens.spacing[2], borderWidth: 1, borderRadius: themeTokens.radius.md, paddingHorizontal: themeTokens.spacing[3] },
  label: { ...textStyles.label, fontWeight: '500' as const },
  summaryValue: { ...textStyles.meta, flexShrink: 1 },
  panel: { borderWidth: 1, borderRadius: themeTokens.radius.md, padding: themeTokens.spacing[3], gap: themeTokens.spacing[2], maxHeight: 320 },
  clearRow: { minHeight: themeTokens.touchTarget.minimum, justifyContent: 'center' },
  clearLabel: { ...textStyles.bodyStrong, fontWeight: '600' as const },
  search: { ...textStyles.input, minHeight: themeTokens.touchTarget.minimum, borderWidth: 1, borderRadius: themeTokens.radius.sm, paddingHorizontal: themeTokens.spacing[3] },
  list: { flexGrow: 0 },
  optionRow: { minHeight: themeTokens.touchTarget.minimum, flexDirection: 'row', alignItems: 'center', gap: themeTokens.spacing[3], paddingHorizontal: themeTokens.spacing[1] },
  checkbox: { width: 20, height: 20, borderWidth: 1.5, borderRadius: themeTokens.radius.sm },
  optionLabel: { ...textStyles.body, flex: 1 },
  empty: { ...textStyles.body, paddingVertical: themeTokens.spacing[2] },
})
