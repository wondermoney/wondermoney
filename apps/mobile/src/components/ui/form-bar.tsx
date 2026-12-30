import { useTranslation } from 'react-i18next'
import { ActivityIndicator, Pressable, StyleSheet, View } from 'react-native'

import { Text } from '@/components/ui/text'
import { themeTokens } from '@/theme/tokens'
import { usePalette } from '@/theme/use-palette'

/**
 * One fixed row for focused tasks. Leave the safe area to the enclosing screen. The title gets
 * half the row and may take a second line; the actions share the rest and stay on one line.
 */
export function FormBar({
  title,
  onClose,
  closeLabel,
  closeDisabled = false,
  onSave,
  next = false,
  saveLabel,
  saveDisabled = false,
  saving = false,
  testID,
}: {
  title?: string
  onClose: () => void
  /** "Close". */
  closeLabel: string
  closeDisabled?: boolean
  onSave?: () => void
  /** Advances to another step, without writing the data yet. */
  next?: boolean
  /** What the save does, read by screen readers ("Save", "Review transaction"). */
  saveLabel?: string
  saveDisabled?: boolean
  saving?: boolean
  testID?: string
}) {
  const { t } = useTranslation()
  const palette = usePalette()
  const submitLabel = next ? t('common.next') : t('common.save')
  return (
    <View style={[styles.bar, { borderBottomColor: palette.border }]} testID={testID}>
      <Pressable
        accessibilityLabel={closeLabel}
        accessibilityRole="button"
        accessibilityState={{ disabled: closeDisabled, busy: false }}
        disabled={closeDisabled}
        onPress={onClose}
        style={({ pressed }) => [styles.action, (pressed || closeDisabled) && styles.dim]}
        testID={testID ? `${testID}-close` : undefined}
      >
        <Text adjustsFontSizeToFit minimumFontScale={0.7} numberOfLines={1} tone="primary" variant="action">{onSave ? t('common.cancel') : t('common.close')}</Text>
      </Pressable>
      <View style={styles.titleSlot}>
        {title ? <Text accessibilityRole="header" align="center" variant="title">{title}</Text> : null}
      </View>
      {onSave ? (
        <Pressable
          accessibilityLabel={saveLabel ?? submitLabel}
          accessibilityRole="button"
          accessibilityState={{ disabled: saveDisabled || saving, busy: saving }}
          disabled={saveDisabled || saving}
          onPress={onSave}
          style={({ pressed }) => [styles.action, styles.end, (pressed || saveDisabled) && styles.dim]}
          testID={testID ? `${testID}-save` : undefined}
        >
          {saving ? <ActivityIndicator color={palette.primary} /> : <Text adjustsFontSizeToFit align="right" minimumFontScale={0.7} numberOfLines={1} tone="primary" variant="action">{submitLabel}</Text>}
        </Pressable>
      ) : <View style={styles.action} />}
    </View>
  )
}

const styles = StyleSheet.create({
  bar: {
    minHeight: themeTokens.size.topBar,
    flexDirection: 'row',
    alignItems: 'center',
    gap: themeTokens.spacing[2],
    paddingHorizontal: themeTokens.layout.screenPadding,
    borderBottomWidth: 1,
  },
  action: {
    flex: 1,
    minWidth: themeTokens.touchTarget.minimum,
    minHeight: themeTokens.touchTarget.minimum,
    alignItems: 'flex-start',
    justifyContent: 'center',
  },
  end: { alignItems: 'flex-end' },
  dim: { opacity: 0.5 },
  // Yoga hands out each minWidth before the flex shares, so the title's is also twice an
  // action's. With 0 here it got a third of the row and broke long words.
  titleSlot: { flex: 2, minWidth: themeTokens.touchTarget.minimum * 2 },
})
