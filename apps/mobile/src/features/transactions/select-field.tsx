import { useState } from 'react'
import { StyleSheet, View } from 'react-native'

import { SelectTrigger } from '@/components/ui/select-trigger'
import { OptionSheet, type SheetOption } from '@/components/ui/sheet'
import { Text } from '@/components/ui/text'
import { themeTokens } from '@/theme/tokens'

/**
 * One form row that opens an `OptionSheet`: the label, then the current choice
 * (or a placeholder) in a single input-shaped control.
 */
export function SelectField<T extends string | number>({
  label,
  options,
  value,
  onChange,
  placeholder,
  disabled = false,
  searchable,
  testID,
}: {
  label: string
  options: readonly SheetOption<T>[]
  value: T | null
  onChange: (value: T) => void
  placeholder: string
  disabled?: boolean
  /** A long list gets a search field. */
  searchable?: boolean
  testID?: string
}) {
  const [open, setOpen] = useState(false)
  const current = options.find((option) => option.value === value) ?? null
  return (
    <View style={styles.field}>
      <Text variant="metaStrong">{label}</Text>
      <SelectTrigger
        accessibilityLabel={current ? label : `${label}, ${placeholder}`}
        block
        disabled={disabled}
        expanded={open}
        onPress={() => setOpen(true)}
        placeholder={placeholder}
        testID={testID}
        value={current?.label}
      />
      <OptionSheet
        onClose={() => setOpen(false)}
        onSelect={onChange}
        options={options}
        searchable={searchable}
        title={label}
        value={value}
        visible={open}
      />
    </View>
  )
}

const styles = StyleSheet.create({
  field: { gap: themeTokens.spacing[2] },
})
