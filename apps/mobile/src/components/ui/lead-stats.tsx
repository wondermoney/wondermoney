import { StyleSheet, View } from 'react-native'

import { Amount } from '@/components/ui/amount'
import { Text } from '@/components/ui/text'
import { themeTokens } from '@/theme/tokens'
import { usePalette } from '@/theme/use-palette'

/**
 * Up to three supporting figures under a page's main one (web's `LeadStat`s): the label above,
 * one size on every page, wrapping when the row is full.
 */
export function LeadStats({ children, testID }: { children: React.ReactNode; testID?: string }) {
  return <View style={styles.row} testID={testID}>{children}</View>
}

/**
 * One of them: money by `value` and `currency`, anything else (a count, a percentage, a figure
 * that can be unknown) as `children`.
 */
export function LeadStat({ label, children, testID, ...money }: { label: string; testID?: string } & (
  | { children: React.ReactNode; value?: never; currency?: never; locale?: never }
  | { children?: never; value: number | null; currency: string | null; locale: string }
)) {
  return (
    <View style={styles.stat} testID={testID}>
      <Text tone="muted" variant="meta">{label}</Text>
      {children ?? <Amount currency={money.currency} locale={money.locale ?? 'en'} size="amountLarge" value={money.value ?? null} />}
    </View>
  )
}

/** Holds the row's place while its figures load. */
export function LeadStatsSkeleton({ label, count = 2, testID }: { label: string; count?: number; testID?: string }) {
  const palette = usePalette()
  return (
    <View accessibilityLabel={label} accessibilityRole="progressbar" accessible style={styles.row} testID={testID}>
      {Array.from({ length: count }, (_, index) => <View key={index} style={[styles.skeleton, { backgroundColor: palette.muted }]} />)}
    </View>
  )
}

const { radius, spacing } = themeTokens

const styles = StyleSheet.create({
  row: { flexDirection: 'row', flexWrap: 'wrap', columnGap: spacing[8], rowGap: spacing[4] },
  // Never wider than the page, so a long figure shrinks to it instead of running off.
  stat: { gap: spacing[1], maxWidth: '100%' },
  skeleton: { width: 112, height: 48, borderRadius: radius.md },
})
