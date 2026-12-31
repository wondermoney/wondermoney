import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ActivityIndicator, Pressable, StyleSheet, View } from 'react-native'

import { Button } from '@/components/ui/button'
import { FormRow } from '@/components/ui/form-row'
import { Icon } from '@/components/ui/icon'
import { Sheet } from '@/components/ui/sheet'
import { Text } from '@/components/ui/text'
import { TextField } from '@/features/transactions/form-field'
import { themeTokens } from '@/theme/tokens'
import { usePalette } from '@/theme/use-palette'

import type { ListField } from './rules-view-model'
import { missingLabel, type RuleOption, type RuleOptionList } from './use-rule-lookups'

/** A list longer than this gets a search field. */
const SEARCH_FROM = 9

/**
 * A form row holding several values of a rule: the accounts, categories, types or currencies of a
 * condition, or the tags to add. It opens a sheet with one checkbox per choice. A value the list
 * does not have (its tag was deleted) shows first and by what it is, so it can be taken out.
 */
export function RuleValuesRow({ field, label, title, list, selected, withheld, emptyHint, disabled = false, error, onChange }: {
  field: ListField | 'tags'
  label: string
  /** The sheet's title: what is chosen ("Account"). */
  title: string
  list: RuleOptionList
  selected: readonly string[]
  /** Values the API would refuse from this person, offered only where the rule already has them. */
  withheld?: ReadonlySet<string>
  /** What to say when there is nothing to choose from. */
  emptyHint?: string
  disabled?: boolean
  error?: string | null
  onChange: (selected: readonly string[]) => void
}) {
  const { t } = useTranslation()
  const palette = usePalette()
  const [open, setOpen] = useState(false)
  const [search, setSearch] = useState('')
  // Kept from when the sheet opened, so a missing value that was unticked can be ticked again.
  const [atOpen, setAtOpen] = useState(selected)

  const known = new Map(list.options.map((option) => [option.value, option.label]))
  const labelOf = (value: string) => known.get(value) ?? (list.loaded ? missingLabel(field, value, t) : '…')
  const kept = new Set([...atOpen, ...selected])
  const missing: readonly RuleOption[] = [...kept]
    .filter((value) => !known.has(value))
    .map((value) => ({ value, label: labelOf(value) }))
  const text = search.trim().toLocaleLowerCase()
  const shown = [...missing, ...list.options.filter((option) => !withheld?.has(option.value) || kept.has(option.value))]
    .filter((option) => option.label.toLocaleLowerCase().includes(text))
  const toggle = (value: string) => onChange(selected.includes(value) ? selected.filter((candidate) => candidate !== value) : [...selected, value])

  return (
    <>
      <FormRow
        disabled={disabled}
        error={error}
        expanded={open}
        label={label}
        onPress={() => { setSearch(''); setAtOpen(selected); setOpen(true) }}
        placeholder={t('rules.editor.choose')}
        value={selected.map(labelOf).join(', ')}
      />
      <Sheet
        closeLabel={t('common.close')}
        footer={<Button block label={t('common.done')} onPress={() => setOpen(false)} />}
        onClose={() => setOpen(false)}
        title={title}
        visible={open}
      >
        <View style={styles.body}>
          {list.options.length >= SEARCH_FROM ? (
            <TextField
              autoCapitalize="none"
              autoCorrect={false}
              label={t('rules.editor.searchValues')}
              onChangeText={setSearch}
              returnKeyType="search"
              value={search}
            />
          ) : null}
          {shown.map((option) => {
            const checked = selected.includes(option.value)
            return (
              <Pressable
                accessibilityLabel={option.label}
                accessibilityRole="checkbox"
                accessibilityState={{ checked }}
                key={option.value}
                onPress={() => toggle(option.value)}
                style={({ pressed }) => [styles.option, pressed && { backgroundColor: palette.muted }]}
                testID={`rule-value-${option.value}`}
              >
                <View style={[styles.box, { borderColor: palette.primary }, checked && { backgroundColor: palette.primary }]}>
                  {checked ? <Icon color={palette.primaryForeground} name="check" size={14} /> : null}
                </View>
                <Text style={styles.label} variant="body">{option.label}</Text>
              </Pressable>
            )
          })}
          {!list.loaded ? (
            list.onRetry ? (
              <View style={styles.failed}>
                <Text accessibilityRole="alert" tone="muted" variant="meta">{t('common.unavailable')}</Text>
                <Button label={t('common.retry')} onPress={list.onRetry} size="sm" variant="outline" />
              </View>
            ) : <ActivityIndicator accessibilityLabel={t('loading')} color={palette.mutedForeground} />
          ) : shown.length === 0 ? (
            <Text tone="muted" variant="meta">{(text ? null : emptyHint) ?? t('rules.editor.noValues')}</Text>
          ) : null}
        </View>
      </Sheet>
    </>
  )
}

const styles = StyleSheet.create({
  body: { gap: themeTokens.spacing[1], paddingBottom: themeTokens.spacing[2] },
  option: { minHeight: themeTokens.touchTarget.minimum, flexDirection: 'row', alignItems: 'center', gap: themeTokens.spacing[3], paddingVertical: themeTokens.spacing[2] },
  box: { width: 20, height: 20, borderWidth: 1.5, borderRadius: themeTokens.radius.sm, alignItems: 'center', justifyContent: 'center' },
  label: { flex: 1 },
  failed: { alignItems: 'flex-start', gap: themeTokens.spacing[2] },
})
