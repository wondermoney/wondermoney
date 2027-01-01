import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { StyleSheet, View } from 'react-native'

import { Amount } from '@/components/ui/amount'
import { Button } from '@/components/ui/button'
import { List, ListRow } from '@/components/ui/list-row'
import { Notice } from '@/components/ui/notice'
import { Section } from '@/components/ui/section'
import { SegmentedControl } from '@/components/ui/segmented-control'
import { Text } from '@/components/ui/text'
import { formatCurrencyList } from '@/components/ui/unconverted-amounts-note'
import { useLargeText } from '@/components/ui/use-large-text'
import { formatMonthName } from '@/features/net-worth/home-model'
import { formatTransactionDate } from '@/lib/dates/transaction-date'
import { labelValue } from '@/lib/formatters/label-value'
import { useMoneyLabel } from '@/lib/formatters/money-display'
import { themeTokens } from '@/theme/tokens'
import { usePalette } from '@/theme/use-palette'

import { BUDGET_FORECAST_MONTHS, type BudgetForecastDto, type BudgetForecastMonthDto, type BudgetForecastMonths } from './budget-forecast-contract'
import { BudgetForecastChart, expectedSpendInk } from './budget-forecast-chart'

export type BudgetForecastState =
  | { status: 'loading' }
  | { status: 'error' }
  /** `updating`: still another number of months, until the chosen one arrives. */
  | { status: 'loaded'; forecast: BudgetForecastDto; updating?: boolean }

/**
 * Web's `BudgetForecast` at phone width: this month and the next ones, what each plans, what this
 * one has spent, what recurring items are expected to take and what is left of the planned income.
 * Every figure is the API's. Only this month's "Spent so far" is actual, and the section says what
 * the rest stands on.
 */
export function BudgetForecastSection({ state, months, onSelectMonths, onRetry, locale }: {
  state: BudgetForecastState
  months: BudgetForecastMonths
  onSelectMonths: (months: BudgetForecastMonths) => void
  onRetry: () => void | Promise<void>
  locale: string
}) {
  const { t } = useTranslation()
  return (
    <Section
      action={(
        <SegmentedControl
          accessibilityLabel={t('budgetForecast.monthsLabel')}
          onChange={(value) => { const next = BUDGET_FORECAST_MONTHS.find((option) => String(option) === value); if (next && next !== months) onSelectMonths(next) }}
          options={BUDGET_FORECAST_MONTHS.map((option) => ({ value: String(option), label: t('budgetForecast.monthsOption', { months: option }) }))}
          size="sm"
          value={String(months)}
        />
      )}
      testID="budget-forecast"
      title={t('budgetForecast.title')}
      variant="open"
    >
      {state.status === 'loading' ? (
        <Text accessibilityRole="progressbar" tone="muted" variant="meta">{t('budgetForecast.loading')}</Text>
      ) : state.status === 'error' ? (
        <Notice action={<Button label={t('common.retry')} onPress={onRetry} size="sm" variant="outline" />} message={t('budgetForecast.error')} />
      ) : (
        <View accessibilityState={{ busy: Boolean(state.updating) }} style={[styles.body, state.updating && styles.updating]}>
          <BudgetForecastView forecast={state.forecast} locale={locale} />
        </View>
      )}
    </Section>
  )
}

function BudgetForecastView({ forecast, locale }: { forecast: BudgetForecastDto; locale: string }) {
  const { t } = useTranslation()
  const palette = usePalette()
  const [showItems, setShowItems] = useState(false)
  const currency = forecast.currencyCode
  const items = forecast.basis.recurringItems
  // Only the budget that counts goals has them.
  const countsGoals = forecast.months.some((month) => month.goals > 0)
  const unconverted = forecast.completeness?.unconvertedCurrencies ?? []
  return (
    <>
      <View style={styles.notes}>
        <Text tone="muted" variant="meta">{t('budgetForecast.basis', { count: items.length, date: formatTransactionDate(forecast.asOf, locale) })}</Text>
        {forecast.months.some((month) => !month.complete) ? (
          <Text tone="muted" variant="meta">
            {unconverted.length > 0 ? t('budgetForecast.incompleteCurrencies', { currencies: formatCurrencyList(unconverted, locale) }) : t('budgetForecast.incomplete')}
          </Text>
        ) : null}
      </View>

      <View style={styles.chart}>
        <BudgetForecastChart
          accessibilityLabel={t('budgetForecast.chartLabel')}
          currency={currency}
          locale={locale}
          months={forecast.months}
        />
        <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={styles.key}>
          <KeyItem color={palette.chart1} label={t('budgetForecast.plannedIncome')} />
          <KeyItem color={expectedSpendInk(palette.chart1)} label={t('budgetForecast.expectedSpending')} />
        </View>
        <Text tone="muted" variant="label">{t('budgetForecast.chartCaption')}</Text>
      </View>

      <View>
        {forecast.months.map((month) => <ForecastMonth countsGoals={countsGoals} currency={currency} key={`${month.year}-${month.month}`} locale={locale} month={month} />)}
      </View>

      {items.length > 0 ? (
        <View>
          <View style={styles.toggle}>
            <Button
              label={showItems ? t('budgetForecast.hideRecurringItems') : t('budgetForecast.recurringItems', { count: items.length })}
              onPress={() => setShowItems((shown) => !shown)}
              trailingIcon={showItems ? 'chevron-up' : 'chevron-down'}
              variant="link"
            />
          </View>
          {showItems ? (
            <List>
              {items.map((item, index) => (
                <ListRow
                  figure={<Amount currency={currency} locale={locale} value={item.amount} />}
                  key={item.recurringSeriesKey}
                  meta={[item.cadence ? t(`budgetForecast.cadence.${item.cadence}`) : null]}
                  separated={index > 0}
                  title={item.name}
                />
              ))}
            </List>
          ) : null}
        </View>
      ) : null}
    </>
  )
}

/**
 * One month, as web's table shows a row on a phone: its name and whether it is actual or projected,
 * what is left over, then its other figures two by two. A screen reader hears it as one.
 */
function ForecastMonth({ month, countsGoals, currency, locale }: { month: BudgetForecastMonthDto; countsGoals: boolean; currency: string; locale: string }) {
  const { t } = useTranslation()
  const palette = usePalette()
  const moneyLabel = useMoneyLabel()
  const largeText = useLargeText()
  const name = formatMonthName(new Date(Date.UTC(month.year, month.month - 1, 1)), locale, { utc: true, withYear: true })
  const kind = [t(month.kind === 'current' ? 'budgetForecast.kindCurrent' : 'budgetForecast.kindFuture'), month.complete ? null : t('budgetForecast.monthIncomplete')].filter(Boolean).join(' · ')
  const figures: readonly (readonly [label: string, value: number | null, overdrawn?: boolean])[] = [
    [t('budgetForecast.planned'), month.budgeted],
    // Nothing carried is a dash, as on web.
    [t('budgetForecast.carried'), month.carriedIn === 0 ? null : month.carriedIn, month.carriedIn < 0],
    // Few budgets have one, so only a month that does says so.
    ...(month.adjustment === 0 ? [] : [[t('budgetForecast.adjustments'), month.adjustment] as const]),
    // Only the current month has spending; a later one shows a dash, never a zero.
    [t('budgetForecast.spentSoFar'), month.spent],
    [t('budgetForecast.recurringProjected'), month.projectedSpend],
    [t('budgetForecast.expectedSpending'), month.expectedSpend],
    ...(countsGoals ? [[t('budgetIncome.goals'), month.goals] as const] : []),
    [t('budgetForecast.plannedIncome'), month.income],
  ]
  const spoken = (label: string, value: number | null) => labelValue(label, value === null ? t('common.unavailable') : moneyLabel(value, { locale, currency }), locale)
  return (
    <View
      accessibilityLabel={[name, kind, spoken(t('budgetForecast.net'), month.net), ...figures.map(([label, value]) => spoken(label, value))].join(', ')}
      accessible
      style={[styles.month, { borderTopColor: palette.border }]}
      testID={`budget-forecast-${month.year}-${month.month}`}
    >
      <View style={[styles.head, largeText && styles.stacked]}>
        <View style={styles.name}>
          <Text variant="metaStrong">{name}</Text>
          <Text tone="muted" variant="label">{kind}</Text>
        </View>
        <View style={largeText ? undefined : styles.net}>
          <Text align={largeText ? undefined : 'right'} tone="muted" variant="label">{t('budgetForecast.net')}</Text>
          <Amount align={largeText ? undefined : 'right'} currency={currency} locale={locale} tone={month.net < 0 ? 'destructive' : undefined} value={month.net} />
        </View>
      </View>
      <View style={styles.figures}>
        {figures.map(([label, value, overdrawn]) => (
          <View key={label} style={largeText ? styles.wide : styles.figure}>
            <Text tone="muted" variant="label">{label}</Text>
            <Amount currency={currency} locale={locale} tone={overdrawn ? 'destructive' : undefined} value={value} />
          </View>
        ))}
      </View>
    </View>
  )
}

function KeyItem({ color, label }: { color: string; label: string }) {
  return (
    <View style={styles.keyItem}>
      <View style={[styles.dot, { backgroundColor: color }]} />
      <Text tone="muted" variant="label">{label}</Text>
    </View>
  )
}

const { spacing } = themeTokens

const styles = StyleSheet.create({
  body: { gap: spacing[6] },
  updating: { opacity: 0.5 },
  notes: { gap: spacing[1] },
  chart: { gap: spacing[2] },
  key: { flexDirection: 'row', flexWrap: 'wrap', columnGap: spacing[4], rowGap: spacing[1] },
  keyItem: { flexDirection: 'row', alignItems: 'center', gap: spacing[2] },
  dot: { width: 8, height: 8, borderRadius: 4 },
  month: { borderTopWidth: 1, gap: spacing[3], paddingVertical: spacing[4] },
  head: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: spacing[3] },
  stacked: { flexDirection: 'column' },
  name: { flexShrink: 1, gap: 2 },
  net: { alignItems: 'flex-end', gap: 2 },
  figures: { flexDirection: 'row', flexWrap: 'wrap', rowGap: spacing[3] },
  figure: { width: '50%', gap: 2, paddingRight: spacing[2] },
  wide: { width: '100%', gap: 2 },
  toggle: { flexDirection: 'row' },
})
