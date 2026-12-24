import { StyleSheet, View } from 'react-native'

import { Text } from '@/components/ui/text'
import { useFormatMoney, useMoneyLabel } from '@/lib/formatters/money-display'
import { themeTokens } from '@/theme/tokens'
import { usePalette } from '@/theme/use-palette'

import { formatMonthName, isCurrentCashflowMonth, type CashflowScale } from './home-model'

const MONTHS_HEIGHT = 120
/** Room over the tallest bar for its figure. */
const MONTHS_TOP = 24
/** Above this many months the figures over the bars would run into each other. */
const FIGURES_UP_TO = 6

/**
 * What was left each month, money in less money out, as bars on one zero line: this month solid,
 * the months before it pale. Every bar carries its figure, so nothing rests on colour; on a long
 * range only this month's is drawn and the rest are read out. Web's `MonthBars`.
 */
export function MonthBars({ scale, currency, today, locale, testID }: { scale: CashflowScale; currency: string | null; today: Date; locale: string; testID?: string }) {
  const palette = usePalette()
  const formatMoney = useFormatMoney()
  const moneyLabel = useMoneyLabel()
  const whole = { locale, currency, minimumFractionDigits: 0, maximumFractionDigits: 0 }
  // `zero` is the share of the scale that months that ran short take, under the line.
  const zeroAt = MONTHS_HEIGHT * (1 - scale.zero / 100)
  const figures = scale.bars.length <= FIGURES_UP_TO
  return (
    <View style={styles.months} testID={testID}>
      {scale.bars.map((bar) => {
        const current = isCurrentCashflowMonth(bar.date, today)
        const month = formatMonthName(new Date(bar.date), locale, { short: true, utc: true })
        const size = (bar.width / 100) * MONTHS_HEIGHT
        const short = bar.amount < 0
        return (
          <View key={bar.date} accessibilityLabel={`${month}, ${moneyLabel(bar.amount, whole)}`} accessible style={styles.monthColumn}>
            <View style={styles.monthPlot}>
              <View
                style={[
                  short ? styles.monthBarDown : styles.monthBarUp,
                  { backgroundColor: palette.primary, height: size, opacity: current ? 1 : 0.25 },
                  short ? { top: MONTHS_TOP + zeroAt } : { bottom: MONTHS_HEIGHT - zeroAt },
                ]}
              />
              {current || figures ? (
                <View style={[styles.monthFigure, { bottom: MONTHS_HEIGHT - zeroAt + (short ? 0 : size) + 4 }]}>
                  <Text adjustsFontSizeToFit maxFontSizeMultiplier={1.2} minimumFontScale={0.7} numberOfLines={1} style={current ? styles.current : null} tone={current ? 'default' : 'muted'} variant="amountSmall">
                    {formatMoney(bar.amount, whole)}
                  </Text>
                </View>
              ) : null}
            </View>
            <Text maxFontSizeMultiplier={1.3} numberOfLines={1} style={current ? styles.current : null} tone={current ? 'default' : 'muted'} variant="label">{month}</Text>
          </View>
        )
      })}
    </View>
  )
}

const { spacing } = themeTokens

const styles = StyleSheet.create({
  months: { flexDirection: 'row', gap: spacing[2] },
  monthColumn: { flex: 1, minWidth: 0, alignItems: 'center', gap: spacing[2] },
  monthPlot: { height: MONTHS_TOP + MONTHS_HEIGHT, alignSelf: 'stretch' },
  monthBarUp: { position: 'absolute', left: 0, right: 0, borderTopLeftRadius: 4, borderTopRightRadius: 4 },
  monthBarDown: { position: 'absolute', left: 0, right: 0, borderBottomLeftRadius: 4, borderBottomRightRadius: 4 },
  monthFigure: { position: 'absolute', left: -4, right: -4, alignItems: 'center' },
  current: { fontWeight: '600' },
})
