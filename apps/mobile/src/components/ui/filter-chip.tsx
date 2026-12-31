import { Pressable, StyleSheet, View } from 'react-native'

import { Icon } from '@/components/ui/icon'
import { Text } from '@/components/ui/text'
import { themeTokens } from '@/theme/tokens'
import { usePalette } from '@/theme/use-palette'

export type FilterChipProps = Readonly<{
  /** The dimension ("Categories"); left out where the value says it itself. */
  label?: string
  /** The selection ("Groceries"). */
  value: string
  /** Removes this filter alone. */
  onRemove: () => void
  /** What screen readers announce: "Remove Groceries filter". */
  removeLabel: string
  disabled?: boolean
  testID?: string
}>

/**
 * Web's `FilterChip`: an applied filter, named where the figures are and removable in place, since
 * a count on a closed filter sheet does not say what is being left out. The whole chip is the
 * target on a phone, where the ✕ alone would be too small.
 */
export function FilterChip({ label, value, onRemove, removeLabel, disabled = false, testID }: FilterChipProps) {
  const palette = usePalette()
  return (
    <Pressable
      accessibilityLabel={removeLabel}
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      disabled={disabled}
      hitSlop={{ top: SLOP, bottom: SLOP }}
      onPress={onRemove}
      style={({ pressed }) => [styles.chip, { backgroundColor: pressed ? palette.muted : palette.card, borderColor: palette.border }]}
      testID={testID}
    >
      {label ? <Text tone="muted" variant="label">{label}</Text> : null}
      <Text numberOfLines={1} style={styles.value} variant="label">{value}</Text>
      <Icon color={palette.mutedForeground} name="x" size={14} />
    </Pressable>
  )
}

/** The row the chips live in. It wraps, with room for each row's own 44pt target. */
export function FilterChipBar({ children }: { children: React.ReactNode }) {
  return <View style={styles.row}>{children}</View>
}

const HEIGHT = 32
const SLOP = (themeTokens.touchTarget.minimum - HEIGHT) / 2

const styles = StyleSheet.create({
  row: { flexDirection: 'row', flexWrap: 'wrap', columnGap: themeTokens.spacing[2], rowGap: 2 * SLOP },
  chip: {
    minHeight: HEIGHT,
    maxWidth: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    gap: themeTokens.spacing[2],
    borderWidth: 1,
    borderRadius: themeTokens.radius.pill,
    paddingHorizontal: themeTokens.spacing[3],
    paddingVertical: themeTokens.spacing[1],
  },
  value: { flexShrink: 1, fontWeight: '600' },
})
