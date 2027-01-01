import { useTranslation } from 'react-i18next'
import { StyleSheet, View } from 'react-native'
import { CartesianChart, Line } from 'victory-native'

import { Section } from '@/components/ui/section'
import { Text } from '@/components/ui/text'
import { formatPercentagePoints } from '@/lib/formatters/financial'
import { useMoneyLabel } from '@/lib/formatters/money-display'
import { roundHalfUp } from '@/lib/formatters/number-format'
import { themeTokens, type Palette } from '@/theme/tokens'

import { NetWorthChart } from '@/features/net-worth/net-worth-chart'

import type { PortfolioPerformanceViewModel } from './portfolio-performance-view-model'

export type PortfolioPerformanceState =
  | { status: 'loading' }
  | { status: 'error' }
  | { status: 'loaded'; data: PortfolioPerformanceViewModel }

export type PortfolioPerformanceChartProps = Readonly<{
  state: PortfolioPerformanceState
  palette: Palette
  /** The currency the history is valued in (the viewer's), when the API does not name it. */
  currency?: string | null
}>

export function PortfolioBenchmarkChart({ state, palette }: Pick<PortfolioPerformanceChartProps, 'state' | 'palette'>) {
  const { t, i18n } = useTranslation()
  const comparison = state.status === 'loaded' ? state.data.benchmark : undefined
  const last = comparison?.points.filter((point) => point.portfolio !== null && point.benchmark !== null).at(-1)
  // Rounded first, so a return too small to show has no sign.
  const percent = (value: number) => formatPercentagePoints(roundHalfUp(value, 1), i18n.resolvedLanguage ?? i18n.language, { maximumFractionDigits: 1 })
  return (
    <Section title={t('portfolioDetail.benchmark.title')} variant="open">
      {comparison?.status === 'ready' && last ? (
        <>
          <View accessible accessibilityLabel={t('portfolioDetail.benchmark.summary', { symbol: comparison.symbol, portfolio: percent(last.portfolio!), benchmark: percent(last.benchmark!) })} style={styles.chart}>
            <CartesianChart data={[...comparison.points]} xKey="x" yKeys={['portfolio', 'benchmark']}>
              {({ points }) => <><Line points={points.portfolio} color={palette.chart1} strokeWidth={2} curveType="linear" /><Line points={points.benchmark} color={palette.chart2} strokeWidth={2} curveType="linear" /></>}
            </CartesianChart>
          </View>
          <Text variant="meta">{t('portfolioDetail.benchmark.summary', { symbol: comparison.symbol, portfolio: percent(last.portfolio!), benchmark: percent(last.benchmark!) })}</Text>
        </>
      ) : (
        <Text accessibilityRole={state.status === 'error' ? 'alert' : undefined} tone="muted" variant="meta">{t(state.status === 'loading' ? 'portfolioDetail.performance.loading' : state.status === 'error' ? 'portfolioDetail.performance.error' : 'portfolioDetail.benchmark.unavailable')}</Text>
      )}
    </Section>
  )
}

/** 'YYYY-MM-DD' → "1 Jul 2026" in the reader's locale, read as a calendar day (UTC). */
export function formatDay(date: string, locale: string): string {
  try {
    return new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${date}T00:00:00.000Z`))
  } catch {
    return date
  }
}

/**
 * What the portfolio was worth each day of the period, sized for a page's lead (web's
 * `PortfolioPerformanceChart`), with a small marker on each day money went in or out: a deposit
 * lifts the value without being a gain. The returns, which those flows don't move, have their own
 * section.
 */
export function PortfolioPerformanceChart({ state, palette, currency = null }: PortfolioPerformanceChartProps) {
  const { t, i18n } = useTranslation()
  const moneyLabel = useMoneyLabel()
  const locale = i18n.resolvedLanguage ?? i18n.language ?? 'en'
  if (state.status === 'loading') {
    return <View accessible accessibilityRole="progressbar" accessibilityLabel={t('portfolioDetail.performance.loading')} style={[styles.placeholder, { backgroundColor: palette.muted }]} testID="portfolio-performance" />
  }
  if (state.status === 'error') return <Text accessibilityRole="alert" testID="portfolio-performance" tone="destructive" variant="meta">{t('portfolioDetail.performance.error')}</Text>
  const { data } = state
  if (data.historyStatus !== 'ready' || data.points.length < 2) {
    return <Text testID="portfolio-performance" tone="muted" variant="meta">{t(data.historyStatus === 'empty' ? 'portfolioDetail.performance.empty' : 'portfolioDetail.performance.insufficientHistory')}</Text>
  }
  // The history's own currency when the API names it, else the page's (both are the viewer's).
  const valueCurrency = data.currencyCode ?? currency
  const value = (amount: number) => moneyLabel(amount, { locale, currency: valueCurrency })
  const start = data.startDate ? formatDay(data.startDate, locale) : null
  const end = data.endDate ? formatDay(data.endDate, locale) : null
  // The canvas has nothing a screen reader can visit, so its container says where it starts and ends.
  const summary = [t('portfolioDetail.performance.heading'), start ? `${start}: ${value(data.points[0]!.value)}` : null, end ? `${end}: ${value(data.points.at(-1)!.value)}` : null].filter(Boolean).join(', ')
  return (
    <View style={styles.block} testID="portfolio-performance">
      <NetWorthChart
        accessibilityLabel={summary}
        currency={valueCurrency ?? ''}
        locale={locale}
        markedDates={new Set(data.flows.map((flow) => flow.date))}
        points={data.points}
        timeAxis={{ curve: 'linear', formatLabel: (date) => formatDay(date, locale) }}
      />
      {data.flows.length > 0 ? <Text tone="muted" variant="label">{t('portfolioDetail.performance.flowMarkers')}</Text> : null}
      {data.currencyIncomplete ? <Text tone="warning" variant="label">{t('portfolioDetail.performance.currencyIncomplete')}</Text> : null}
    </View>
  )
}

const styles = StyleSheet.create({
  block: { gap: themeTokens.spacing[2] },
  placeholder: { width: '100%', height: 200, borderRadius: themeTokens.radius.md },
  chart: { width: '100%', height: 200 },
})
