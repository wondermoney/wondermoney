import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { StyleSheet, View } from 'react-native'

import { SelectTrigger } from '@/components/ui/select-trigger'
import { OptionSheet } from '@/components/ui/sheet'
import { Text } from '@/components/ui/text'
import { themeTokens } from '@/theme/tokens'

import { formatMonthLabel, monthPickerOptions } from './month-comparison-months'

export function MonthPickerField({ label, value, onChange, testID }: { label: string; value: string; onChange: (monthKey: string) => void; testID?: string }) {
  const { t, i18n } = useTranslation()
  const [open, setOpen] = useState(false)
  const locale = i18n.resolvedLanguage ?? i18n.language ?? 'en'
  const options = monthPickerOptions()
  return (
    <View style={styles.picker}>
      <Text tone="muted" variant="label">{label}</Text>
      <SelectTrigger accessibilityLabel={label} icon="calendar" onPress={() => setOpen(true)} testID={testID} value={formatMonthLabel(value, locale)} />
      <OptionSheet
        dismissLabel={t('common.cancel')}
        onClose={() => setOpen(false)}
        onSelect={(next) => { setOpen(false); onChange(next) }}
        options={options.map((monthKey) => ({ label: formatMonthLabel(monthKey, locale), value: monthKey }))}
        title={label}
        value={value}
        visible={open}
      />
    </View>
  )
}

const styles = StyleSheet.create({
  picker: { flexGrow: 1, gap: themeTokens.spacing[1] },
})
