import { zeroIfUnshown } from '@wondermoney/shared/budget-recurrence'
import { useTranslation } from 'react-i18next'
import { StyleSheet, View } from 'react-native'

import { HeadlineFigure } from '@/components/ui/headline-figure'
import { LeadStat, LeadStats } from '@/components/ui/lead-stats'
import { Text } from '@/components/ui/text'
import { useMoneyLabel } from '@/lib/formatters/money-display'
import { themeTokens } from '@/theme/tokens'
import { usePalette } from '@/theme/use-palette'

import { FigurePhrase, formatPercent, shareOf } from './budget-parts'
import type { BudgetPeriodDto } from './budgets-contract'
import { budgetPace, type BudgetPace } from './budgets-view-model'

/**
 * Web's `BudgetLead`: how a budget's month or year opens. What is left to spend (or how far past
 * the plan it is), what was spent and planned, and the plan as a bar against the calendar.
 */
export function BudgetLead({ name, span = 'month', planned, available = planned, spent, period, overPlanCount, currency, locale, stats, children }: {
  /** The month's name, or the year. */
  name: string
  span?: 'month' | 'year'
  planned: number
  /** Plan plus what rollover carried in and the adjustments; what is left is measured against it. */
  available?: number
  spent: number
  period?: BudgetPeriodDto | null
  /** How many lines are past their plan; absent where the page lists them. */
  overPlanCount?: number
  currency: string
  locale: string
  /** More `LeadStat`s. */
  stats?: React.ReactNode
  /** Notes on what the figures leave out. */
  children?: React.ReactNode
}) {
  const { t } = useTranslation()
  const moneyLabel = useMoneyLabel()
  const left = zeroIfUnshown(available - spent, currency)
  const over = left < 0
  const pace = budgetPace(period)
  const days = pace?.daysLeft ?? 0
  const line = span === 'year'
    ? t(over ? 'budgetPage.overLineYear' : 'budgetPage.leftLineYear', { year: name })
    : days > 0
      ? t(over ? 'budgetPage.overLineDays' : 'budgetPage.leftLineDays', { month: name, count: days })
      : t(over ? 'budgetPage.overLine' : 'budgetPage.leftLine', { month: name })
  return (
    <View style={styles.lead} testID="budget-lead">
      <View accessibilityLabel={`${moneyLabel(Math.abs(left), { locale, currency })} ${line}`} accessible style={styles.figure}>
        <HeadlineFigure currency={currency} locale={locale} tone={over ? 'destructive' : undefined} value={Math.abs(left)} />
        <Text tone="muted" variant="meta">{line}</Text>
      </View>
      {children}
      <LeadStats>
        <LeadStat currency={currency} label={t('budgetMonth.spent')} locale={locale} value={spent} />
        <LeadStat currency={currency} label={t('budgetMonth.planned')} locale={locale} value={planned} />
        {overPlanCount === undefined ? null : (
          <LeadStat label={t('budgetMonth.overPlan')} testID="budget-over-plan">
            {overPlanCount === 0 ? <Text variant="body">{t('budgetPage.overPlanNone')}</Text> : (
              <Text tone="destructive" variant="amountLarge">{`${overPlanCount} `}<Text tone="destructive" variant="meta">{t('budgetMonth.overPlanUnit', { count: overPlanCount })}</Text></Text>
            )}
          </LeadStat>
        )}
        {stats}
      </LeadStats>
      <PaceBar available={available} currency={currency} locale={locale} over={over} pace={pace} planned={planned} span={span} spent={spent} />
    </View>
  )
}

/**
 * The plan as one bar, with a mark where today falls in the period: spending short of the mark is
 * slower than the calendar, past it is faster.
 */
function PaceBar({ planned, spent, available, currency, over, pace, span, locale }: { planned: number; spent: number; available: number; currency: string; over: boolean; pace: BudgetPace | null; span: 'month' | 'year'; locale: string }) {
  const { t } = useTranslation()
  const palette = usePalette()
  const share = shareOf(spent, available)
  // Carried money and adjustments make what a month can spend more or less than its plan.
  const differs = zeroIfUnshown(available - planned, currency) !== 0
  const width = over ? 100 : Math.min(Math.max((share ?? 0) * 100, 0), 100)
  const day = pace ? new Intl.DateTimeFormat(locale, { day: 'numeric', ...(span === 'year' ? { month: 'short' } : {}), timeZone: 'UTC' }).format(pace.today) : ''
  return (
    <View style={styles.pace}>
      {pace ? (
        // The label leans over the bar's ends: the space either side is shared as the period is.
        <View style={styles.tagRow}>
          <View style={{ flex: pace.passed }} />
          <View style={[styles.tag, { backgroundColor: palette.foreground }]}><Text numberOfLines={1} tone="onFill" variant="label">{t('budgetPage.today', { day })}</Text></View>
          <View style={{ flex: 1 - pace.passed }} />
        </View>
      ) : null}
      <View>
        <View style={[styles.track, { backgroundColor: palette.border }]}>
          <View style={[styles.fill, { width: `${width}%`, backgroundColor: over ? palette.destructive : palette.chart1 }]} testID="budget-pace-fill" />
        </View>
        {pace ? <View style={[styles.mark, { left: `${pace.passed * 100}%`, backgroundColor: palette.foreground }]} testID="budget-pace-today" /> : null}
      </View>
      <View style={styles.captions}>
        {share === null
          ? <Text tone="muted" variant="meta">{t(planned > 0 ? 'budgetPage.nothingAvailable' : 'budgetPage.nothingPlanned')}</Text>
          : <FigurePhrase figure={formatPercent(share, locale)} phrase={(slot) => t(differs ? 'budgetPage.availableSpent' : 'budgetPage.planSpent', { share: slot })} />}
        {pace ? <FigurePhrase figure={formatPercent(pace.passed, locale)} phrase={(slot) => t(span === 'year' ? 'budgetPage.yearPassed' : 'budgetPage.monthPassed', { share: slot })} /> : null}
      </View>
    </View>
  )
}

const { radius, spacing } = themeTokens

const styles = StyleSheet.create({
  lead: { gap: spacing[6] },
  figure: { gap: spacing[1] },
  pace: { gap: spacing[3] },
  tagRow: { flexDirection: 'row', marginBottom: -spacing[1] },
  tag: { flexShrink: 0, borderRadius: radius.sm, paddingHorizontal: spacing[2], paddingVertical: 2 },
  track: { height: 16, borderRadius: radius.pill, overflow: 'hidden' },
  fill: { height: '100%', borderRadius: radius.pill },
  mark: { position: 'absolute', top: -spacing[2], bottom: -6, width: 1 },
  captions: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', columnGap: spacing[6], rowGap: spacing[1] },
})
