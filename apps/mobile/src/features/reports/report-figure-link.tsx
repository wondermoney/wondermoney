import { useTranslation } from 'react-i18next'
import { Pressable, StyleSheet, View } from 'react-native'

import { Icon } from '@/components/ui/icon'
import { themeTokens } from '@/theme/tokens'
import { usePalette } from '@/theme/use-palette'

/**
 * A report's figure that opens the transactions behind it: a line under it and a chevron, since a
 * phone has no hover to show it is one. The caller gives the figure its label and a 44pt target.
 */
export function ReportFigureLink({ children, label, onPress, style, testID }: Readonly<{
  children: React.ReactNode
  /** What the figure is and its amount: "Groceries, Spent, €120.00". */
  label: string
  onPress: () => void
  style?: React.ComponentProps<typeof View>['style']
  testID?: string
}>) {
  const { t } = useTranslation()
  return (
    <Pressable
      accessibilityLabel={`${label}. ${t('reports.transactions.view')}`}
      accessibilityRole="link"
      onPress={onPress}
      style={({ pressed }) => [styles.link, style, pressed && styles.pressed]}
      testID={testID}
    >
      {children}
    </Pressable>
  )
}

/** The figure itself as a link draws it. */
export function LinkedFigure({ children }: { children: React.ReactNode }) {
  const palette = usePalette()
  return (
    <View style={styles.figure}>
      <View style={[styles.underline, { borderBottomColor: palette.input }]}>{children}</View>
      <Icon color={palette.mutedForeground} name="chevron-right" size={14} />
    </View>
  )
}

const styles = StyleSheet.create({
  link: { minHeight: themeTokens.touchTarget.minimum, justifyContent: 'center' },
  pressed: { opacity: 0.72 },
  figure: { flexDirection: 'row', alignItems: 'center', gap: themeTokens.spacing[1], flexShrink: 1 },
  underline: { flexShrink: 1, borderBottomWidth: 1 },
})
