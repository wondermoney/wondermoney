import { StyleSheet, View } from 'react-native'

import { Amount } from '@/components/ui/amount'
import { Text } from '@/components/ui/text'
import { themeTokens } from '@/theme/tokens'
import { usePalette } from '@/theme/use-palette'

/**
 * Up to three supporting figures under a page's main one (web's `LeadStat`s): the label above,
 * one size on every page, wrapping when the row is full.
 */
export function LeadStats({ children, note, testID }: { children: React.ReactNode; /** What they all cover ("Current month"). */ note?: string; testID?: string }) {
  const row = <View style={styles.row} testID={testID}>{children}</View>
  return note ? <View style={styles.noted}>{row}<Text tone="muted" variant="label">{note}</Text></View> : row
}

/**
 * One of them: money by `value` and `currency`, a figure that is already text (a date, a
 * percentage) as `text`, read as one with its label, or anything else as `children`.
 */
export function LeadStat({ label, text, tone, children, testID, ...money }: { label: string; testID?: string } & (
  | { children: React.ReactNode; text?: never; tone?: never; value?: never; currency?: never; locale?: never }
  | { text: string; tone?: 'default' | 'muted' | 'success' | 'destructive'; children?: never; value?: never; currency?: never; locale?: never }
  | { children?: never; text?: never; tone?: never; value: number | null; currency: string | null; locale: string }
)) {
  return (
    <View accessibilityLabel={text === undefined ? undefined : `${label}, ${text}`} accessible={text !== undefined} style={styles.stat} testID={testID}>
      <Text tone="muted" variant="meta">{label}</Text>
      {text !== undefined
        ? <Text tone={tone} variant="amountLarge">{text}</Text>
        : children ?? <Amount currency={money.currency} locale={money.locale ?? 'en'} size="amountLarge" value={money.value ?? null} />}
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
  noted: { gap: spacing[2] },
  // Never wider than the page, so a long figure shrinks to it instead of running off.
  stat: { gap: spacing[1], maxWidth: '100%' },
  skeleton: { width: 112, height: 48, borderRadius: radius.md },
})
