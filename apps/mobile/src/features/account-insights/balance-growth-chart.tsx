import { useTranslation } from 'react-i18next'
import { StyleSheet, View } from 'react-native'

import { Text } from '@/components/ui/text'
import { type AccountsCompleteness, UnconvertedAmountsNote } from '@/components/ui/unconverted-amounts-note'
import { NetWorthChart } from '@/features/net-worth/net-worth-chart'
import { themeTokens } from '@/theme/tokens'

import type { BalancePoint } from './balance-growth'

/**
 * The account's balance day by day, on the chart every other page draws. An account no exchange
 * rate converts is left out of the line, and the note under it says so.
 */
export function BalanceGrowthChart({ points, currency, locale, testID, completeness }: { points: readonly BalancePoint[]; currency: string | null; locale: string; testID?: string; completeness?: AccountsCompleteness }) {
  const { t } = useTranslation()
  const label = (day: string) => new Intl.DateTimeFormat(locale, { month: 'short', day: 'numeric' }).format(new Date(`${day}T12:00:00`))
  return (
    <View testID={testID}>
      {!currency || points.length < 2 ? <Text style={styles.empty} tone="muted" variant="meta">{t('accountsOverview.emptyChart')}</Text> : (
        <NetWorthChart
          accessibilityLabel={t('accountsOverview.balanceGrowth')}
          currency={currency}
          locale={locale}
          points={points.map(({ x, balance }) => ({ date: localDay(x), value: balance }))}
          timeAxis={{ curve: 'linear', formatLabel: label }}
        />
      )}
      <UnconvertedAmountsNote completeness={completeness} testID="balance-chart-unconverted" />
    </View>
  )
}

function localDay(time: number): string {
  const date = new Date(time)
  return [date.getFullYear(), date.getMonth() + 1, date.getDate()].map((part) => String(part).padStart(2, '0')).join('-')
}

const styles = StyleSheet.create({
  empty: { paddingVertical: themeTokens.spacing[6], textAlign: 'center' },
})
