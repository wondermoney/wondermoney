import { useTranslation } from 'react-i18next'
import { StyleSheet, useWindowDimensions, View } from 'react-native'

import { Button, SMALL_BUTTON_INSET } from '@/components/ui/button'
import { useFigureRow } from '@/components/ui/figure-row'
import { longestWordWidth } from '@/components/ui/text-width'
import { themeTokens } from '@/theme/tokens'

/**
 * The one control row of a ledger: the date range at the start and "Filters" with its count at the
 * end, or under it when large text leaves the range no room for a whole date.
 */
export function RangeAndFilters({ rangeLabel, onOpenRange, filtersLabel, filterCount, onOpenFilters, disabled, fill = false, testID }: {
  rangeLabel: string
  onOpenRange: () => void
  /** What a screen reader says for "Filters", with the count in it. */
  filtersLabel: string
  filterCount: number
  onOpenFilters: () => void
  /** Locks the range, not the filters. */
  disabled?: boolean
  /** The range takes all the width "Filters" leaves. */
  fill?: boolean
  testID?: string
}) {
  const { t } = useTranslation()
  // Room for a whole date, not only for its longest word: "Dec 31, 2026" would take three lines.
  const dates = rangeLabel.split(' – ').map((date) => date.replaceAll(' ', '\u00a0')).join(' – ')
  const line = useFigureRow(dates, 'action', SMALL_BUTTON_INSET)
  const { width, fontScale } = useWindowDimensions()
  // A date too long for the page's width still breaks at its spaces, not inside a word.
  const wholeDates = longestWordWidth(dates, 'action', fontScale) + SMALL_BUTTON_INSET <= width - themeTokens.layout.screenPadding * 2
  return (
    <View accessibilityLabel={t('transactions.filters')} style={[line.row, styles.row]}>
      <Button
        accessibilityLabel={`${t('transactions.dateRange')}, ${rangeLabel}`}
        disabled={disabled}
        icon="calendar"
        label={wholeDates ? dates : rangeLabel}
        onPress={onOpenRange}
        size="sm"
        style={line.row || fill ? line.name : styles.range}
        testID={testID}
        variant="secondary"
      />
      <Button
        accessibilityLabel={filtersLabel}
        count={filterCount}
        countTone="secondary"
        icon="filter"
        label={t('transactions.filtersTitle')}
        onPress={onOpenFilters}
        size="sm"
        style={line.figure}
        variant="secondary"
      />
    </View>
  )
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', columnGap: themeTokens.spacing[2], rowGap: themeTokens.spacing[2] },
  range: { flexShrink: 1 },
})
