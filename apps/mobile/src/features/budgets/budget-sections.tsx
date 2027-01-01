import { zeroIfUnshown } from '@wondermoney/shared/budget-recurrence'
import { useTranslation } from 'react-i18next'
import { Pressable, StyleSheet, View } from 'react-native'

import { Button } from '@/components/ui/button'
import { EntityMark } from '@/components/ui/entity-mark'
import { useFigureRow } from '@/components/ui/figure-row'
import { LeadStat, LeadStats } from '@/components/ui/lead-stats'
import { List } from '@/components/ui/list-row'
import { ProgressBar } from '@/components/ui/progress-bar'
import { Section } from '@/components/ui/section'
import { Text } from '@/components/ui/text'
import { useLargeText } from '@/components/ui/use-large-text'
import { goalProgressLabelKey, type GoalListItemViewModel } from '@/features/goals/goals-view-model'
import { Amount } from '@/components/ui/amount'
import { useFormatMoney } from '@/lib/formatters/money-display'
import { themeTokens } from '@/theme/tokens'
import { usePalette } from '@/theme/use-palette'

import { FigurePhrase, formatPercent, shareOf, SpentBar } from './budget-parts'
import { closestToLimit, type BudgetPlanTotals, type BudgetViewModel } from './budgets-view-model'

const LINES = 4

/** A category with what is left of it, which goes under a name large text leaves no room for. */
function LineHead({ name, children }: { name: string; children: React.ReactNode }) {
  const line = useFigureRow(name, 'bodyStrong')
  return (
    <View style={[styles.head, line.row]}>
      <Text numberOfLines={2} style={line.name} variant="bodyStrong">{name}</Text>
      <View style={line.figure}>{children}</View>
    </View>
  )
}

/** Web's `BudgetsNearLimit`: the lines to watch this month, those past their plan first. */
export function BudgetsNearLimit({ budgets, monthName, locale, onOpenBudget }: { budgets: readonly BudgetViewModel[]; monthName: string; locale: string; onOpenBudget: (budgetId: number, year: number, month: number) => void }) {
  const formatMoney = useFormatMoney()
  const { t } = useTranslation()
  const lines = closestToLimit(budgets, LINES)
  const [only] = budgets.length === 1 ? budgets : []
  return (
    <Section
      action={only ? <Button label={t('budgetPage.seeMonth', { month: monthName })} onPress={() => onOpenBudget(only.id, only.year, only.month)} size="sm" variant="link" /> : undefined}
      testID="budgets-near-limit"
      title={t('budgetPage.nearLimit')}
      variant="open"
    >
      {lines.length === 0 ? <Text tone="muted" variant="meta">{t('budgetPage.nearLimitEmpty')}</Text> : (
        <List divided>
          {lines.map(({ budget, line, progress }) => {
            const amount = formatMoney(Math.abs(line.remaining), { locale, currency: budget.currencyCode })
            const phrase = (money: string) => t(line.overspent ? 'budgetPage.amountOver' : 'budgetPage.amountLeft', { money })
            return (
              <Pressable
                accessibilityLabel={[line.name, only ? null : budget.name, phrase(amount), progress === null ? null : formatPercent(progress, locale)].filter(Boolean).join(', ')}
                accessibilityRole="button"
                key={`${budget.id}-${line.id}`}
                onPress={() => onOpenBudget(budget.id, budget.year, budget.month)}
                style={({ pressed }) => [styles.row, pressed && styles.pressed]}
              >
                <EntityMark icon={{ name: line.icon, bgColor: line.bgColor, textColor: line.textColor }} />
                <View style={styles.main}>
                  <LineHead name={line.name}><FigurePhrase figure={amount} over={line.overspent} phrase={phrase} /></LineHead>
                  <SpentBar currency={budget.currencyCode} line={line} locale={locale} />
                  {only ? null : <Text numberOfLines={1} tone="muted" variant="label">{budget.name}</Text>}
                </View>
              </Pressable>
            )
          })}
        </List>
      )}
    </Section>
  )
}

/** A goal and its status, with its amounts at the end of the line or, with large text, under them. */
function GoalHead({ name, note, children }: { name: string; note: React.ReactNode; children: React.ReactNode }) {
  const line = useFigureRow(name, 'bodyStrong')
  const largeText = useLargeText()
  return (
    <View style={styles.goalRow}>
      <EntityMark glyph="target" />
      <View style={[styles.goalMain, line.row]}>
        <View style={line.name}>
          <Text numberOfLines={largeText ? 2 : 1} variant="bodyStrong">{name}</Text>
          {note}
        </View>
        <View style={[styles.goalFigures, line.figure]}>{children}</View>
      </View>
    </View>
  )
}

/** Web's `GoalsBudgetSection`: what each goal holds of its target, and what it lacks this month. */
export function BudgetGoalsSection({ goals, locale, onOpenGoal, onOpenGoals }: { goals: readonly GoalListItemViewModel[]; locale: string; onOpenGoal: (goalId: number) => void; onOpenGoals: () => void }) {
  const formatMoney = useFormatMoney()
  const { t } = useTranslation()
  const palette = usePalette()
  if (goals.length === 0) return null
  return (
    <Section action={<Button label={t('budgetPage.allGoals')} onPress={onOpenGoals} size="sm" variant="link" />} testID="budget-goals" title={t('budgetPage.goalsReserves')} variant="open">
      <List divided>
        {goals.map((goal) => {
          const money = (value: number) => formatMoney(value, { locale, currency: goal.currencyCode })
          const behind = goal.effectiveStatus === 'behind'
          const status = t(goalProgressLabelKey(goal.effectiveStatus, goal.payoff))
          const note = behind && (goal.monthlyShortfall ?? 0) > 0 ? t('budgetPage.goalShort', { status, amount: money(goal.monthlyShortfall!) }) : status
          const target = goal.targetAmount > 0 ? t('budgetPage.ofAmount', { amount: money(goal.targetAmount) }) : null
          return (
            <Pressable
              accessibilityLabel={[goal.name, note, [money(goal.availableAmount), target].filter(Boolean).join(' ')].join(', ')}
              accessibilityRole="button"
              key={goal.goalId}
              onPress={() => onOpenGoal(goal.goalId)}
              style={({ pressed }) => [styles.goal, pressed && styles.pressed]}
            >
              <GoalHead
                name={goal.name}
                note={<Text tone={behind ? 'warning' : 'muted'} variant="meta">{note}</Text>}
              >
                <Amount align="right" currency={goal.currencyCode} locale={locale} size="amountBase" value={goal.availableAmount} />
                {target ? <Text align="right" tone="muted" variant="amountSmall">{target}</Text> : null}
              </GoalHead>
              {target ? <ProgressBar color={palette.chart1} track="border" value={goal.meterPercentage} /> : null}
            </Pressable>
          )
        })}
      </List>
    </Section>
  )
}

/**
 * Web's `YearExtraStats`: what a year may spend on top of its plans, each only when there is one:
 * what the year before carried in, and the adjustments of its months.
 */
export function YearExtraStats({ totals, currency, locale }: { totals: YearSummaryTotals; currency: string; locale: string }) {
  const { t } = useTranslation()
  return (
    <>
      {zeroIfUnshown(totals.rolledOver, currency) === 0 ? null : <LeadStat currency={currency} label={t('budgetForecast.carried')} locale={locale} value={totals.rolledOver} />}
      {zeroIfUnshown(totals.adjustment, currency) === 0 ? null : <LeadStat currency={currency} label={t('budgetForecast.adjustments')} locale={locale} value={totals.adjustment} />}
    </>
  )
}

export type YearSummaryTotals = Pick<BudgetPlanTotals, 'adjustment' | 'budgeted' | 'planned' | 'rolledOver' | 'spent'>

/**
 * Web's `BudgetYearSummary`: the whole year beside one of its months. What is left is measured
 * against what the year may spend: its plans, what the year before carried in and the adjustments.
 */
export function BudgetYearSummary({ year, totals, currency, locale, children }: { year: number; totals: YearSummaryTotals; currency: string; locale: string; children?: React.ReactNode }) {
  const { t } = useTranslation()
  const palette = usePalette()
  const { budgeted, planned: available, spent } = totals
  const left = zeroIfUnshown(available - spent, currency)
  const leftShare = shareOf(left, available)
  const spentShare = shareOf(spent, available)
  return (
    <Section
      aside={leftShare === null || left < 0 ? undefined : t('budgetPage.shareLeft', { share: formatPercent(leftShare, locale) })}
      testID="budget-year-summary"
      title={t('budgetPage.yearHeading', { year: String(year) })}
      variant="open"
    >
      {spentShare === null ? null : <ProgressBar color={left < 0 ? palette.destructive : palette.chart1} track="border" value={spentShare * 100} />}
      <LeadStats>
        <LeadStat currency={currency} label={t('budgetMonth.spent')} locale={locale} value={spent} />
        <LeadStat currency={currency} label={t('budgetMonth.planned')} locale={locale} value={budgeted} />
        <YearExtraStats currency={currency} locale={locale} totals={totals} />
        <LeadStat label={t('budgetPage.left')}><Amount currency={currency} locale={locale} size="amountLarge" tone={left < 0 ? 'destructive' : undefined} value={left} /></LeadStat>
      </LeadStats>
      {children}
    </Section>
  )
}

const { spacing } = themeTokens

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing[3], paddingVertical: spacing[3] },
  pressed: { opacity: 0.68 },
  main: { flex: 1, minWidth: 0, gap: spacing[2] },
  head: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', gap: spacing[3] },
  goal: { gap: spacing[3], paddingVertical: spacing[3] },
  goalRow: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing[3] },
  goalMain: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'flex-start', columnGap: spacing[3] },
  goalFigures: { alignItems: 'flex-end' },
})
