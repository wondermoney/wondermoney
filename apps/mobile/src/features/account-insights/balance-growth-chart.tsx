import { useTranslation } from 'react-i18next'
import { StyleSheet, View } from 'react-native'

import { Text } from '@/components/ui/text'
import { type AccountsCompleteness, UnconvertedAmountsNote } from '@/components/ui/unconverted-amounts-note'
import { NetWorthChart } from '@/features/net-worth/net-worth-chart'
import { formatTransactionDate } from '@/lib/dates/transaction-date'
import { labelValue } from '@/lib/formatters/label-value'
import { useMoneyLabel } from '@/lib/formatters/money-display'
import { themeTokens } from '@/theme/tokens'
import { usePalette } from '@/theme/use-palette'

import type { BalancePoint } from './balance-growth'

/**
 * The account's balance day by day, on the chart every other page draws. An account no exchange
 * rate converts is left out of the line, and the note under it says so.
 *
 * `projection` continues it after today (`projectionAfter`): a dashed line, named in the key below
 * and in what a screen reader hears, so an expected balance never passes for a recorded one.
 */
export function BalanceGrowthChart({ points, currency, locale, testID, completeness, projection = [] }: { points: readonly BalancePoint[]; currency: string | null; locale: string; testID?: string; completeness?: AccountsCompleteness; projection?: readonly BalancePoint[] }) {
  const { t } = useTranslation()
  const moneyLabel = useMoneyLabel()
  const today = points.at(-1)
  const last = projection.at(-1)
  const summary = currency && today && last ? [
    labelValue(t('accountForecast.today'), moneyLabel(today.balance, { locale, currency }), locale),
    labelValue(`${t('accountForecast.projectedBalance')}, ${formatTransactionDate(localDay(last.x), locale)}`, moneyLabel(last.balance, { locale, currency }), locale),
  ] : []
  const label = (day: string) => new Intl.DateTimeFormat(locale, { month: 'short', day: 'numeric' }).format(new Date(`${day}T12:00:00`))
  return (
    <View testID={testID}>
      {!currency || points.length < 2 ? <Text style={styles.empty} tone="muted" variant="meta">{t('accountsOverview.emptyChart')}</Text> : (
        <>
          <NetWorthChart
            accessibilityLabel={[t('accountsOverview.balanceGrowth'), ...summary].join(', ')}
            currency={currency}
            locale={locale}
            points={points.map(chartPoint)}
            projection={last ? { points: projection.map(chartPoint), startLabel: t('accountForecast.today') } : undefined}
            timeAxis={{ curve: 'linear', formatLabel: label }}
          />
          {last ? <ProjectionKey /> : null}
        </>
      )}
      <UnconvertedAmountsNote completeness={completeness} testID="balance-chart-unconverted" />
    </View>
  )
}

/** What the solid and the dashed line are. The chart itself is one image to a screen reader, which hears this in its name. */
function ProjectionKey() {
  const { t } = useTranslation()
  const palette = usePalette()
  const swatch = (parts: number) => (
    <View style={styles.swatch}>{Array.from({ length: parts }, (_, index) => <View key={index} style={[styles.stroke, { backgroundColor: palette.chart1 }]} />)}</View>
  )
  return (
    <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={styles.key} testID="projection-key">
      <View style={styles.keyItem}>{swatch(1)}<Text tone="muted" variant="label">{t('accountForecast.balance')}</Text></View>
      <View style={styles.keyItem}>{swatch(3)}<Text tone="muted" variant="label">{t('accountForecast.projectedBalance')}</Text></View>
    </View>
  )
}

const chartPoint = ({ x, balance }: BalancePoint) => ({ date: localDay(x), value: balance })

function localDay(time: number): string {
  const date = new Date(time)
  return [date.getFullYear(), date.getMonth() + 1, date.getDate()].map((part) => String(part).padStart(2, '0')).join('-')
}

const styles = StyleSheet.create({
  key: { flexDirection: 'row', flexWrap: 'wrap', columnGap: themeTokens.spacing[4], rowGap: themeTokens.spacing[1], paddingTop: themeTokens.spacing[2] },
  keyItem: { flexDirection: 'row', alignItems: 'center', gap: themeTokens.spacing[2] },
  swatch: { width: 20, height: 2, flexDirection: 'row', gap: 3 },
  stroke: { flex: 1 },
  empty: { paddingVertical: themeTokens.spacing[6], textAlign: 'center' },
})
