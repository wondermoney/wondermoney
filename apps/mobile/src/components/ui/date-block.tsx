import { useTranslation } from 'react-i18next'
import { StyleSheet, useWindowDimensions, View } from 'react-native'

import { Text } from '@/components/ui/text'

/** How far the date follows the system font size before it takes too much of its row. */
const MAX_GROWTH = 1.3
const WIDTH = 36
// French's "mars 2027" is the widest.
const WIDTH_WITH_YEAR = 64

/**
 * A date at the start of a row (web's `DateBlock`): the day large, its short month under it, so a
 * list can be scanned by day. Read out as one date.
 *
 * @param withYear "Dec 2026" under the day, for a list that runs over years.
 * @param date In local time (`transactionDisplayDate` for a transaction's own date).
 */
export function DateBlock({ date, tone = 'default', withYear = false, testID }: { date: Date; withYear?: boolean; tone?: 'default' | 'overdue'; testID?: string }) {
  const { i18n } = useTranslation()
  const { fontScale } = useWindowDimensions()
  const locale = i18n.resolvedLanguage ?? i18n.language
  if (Number.isNaN(date.getTime())) return null
  const overdue = tone === 'overdue'
  // The column grows with its text, so the year is never cut.
  const width = Math.ceil((withYear ? WIDTH_WITH_YEAR : WIDTH) * Math.min(Math.max(fontScale, 1), MAX_GROWTH))
  return (
    <View
      accessibilityLabel={new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'long', ...(withYear ? { year: 'numeric' } : {}) }).format(date)}
      accessible
      style={[styles.block, { width }]}
      testID={testID}
    >
      <Text maxFontSizeMultiplier={MAX_GROWTH} numberOfLines={1} style={styles.day} tone={overdue ? 'destructive' : 'default'} variant="heading">{date.getDate()}</Text>
      <Text maxFontSizeMultiplier={MAX_GROWTH} numberOfLines={1} tone={overdue ? 'destructive' : 'muted'} variant="label">
        {/* Put together by hand, as web does: asked for both, pt-PT answers "10/2026". */}
        {`${new Intl.DateTimeFormat(locale, { month: 'short' }).format(date)}${withYear ? ` ${date.getFullYear()}` : ''}`}
      </Text>
    </View>
  )
}

const styles = StyleSheet.create({
  block: { alignItems: 'center' },
  day: { lineHeight: 24, fontVariant: ['tabular-nums'] },
})
