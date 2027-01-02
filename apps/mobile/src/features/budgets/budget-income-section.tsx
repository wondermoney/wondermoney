import { incomePayment, leftToPlan } from '@wondermoney/shared/budget-recurrence'
import { useTranslation } from 'react-i18next'
import { StyleSheet, View } from 'react-native'

import { Amount } from '@/components/ui/amount'
import { Button } from '@/components/ui/button'
import { LeadStat, LeadStats } from '@/components/ui/lead-stats'
import { List, ListRow } from '@/components/ui/list-row'
import { Notice } from '@/components/ui/notice'
import { Section } from '@/components/ui/section'
import { Text } from '@/components/ui/text'
import { formatCurrencyList } from '@/components/ui/unconverted-amounts-note'
import { midPhrase } from '@/lib/formatters/mid-phrase'
import { useFormatMoney } from '@/lib/formatters/money-display'
import { themeTokens } from '@/theme/tokens'

import type { GoalContributionsDto } from './budgets-contract'
import { monthlyIncome, occurrencesPerYear, type BudgetIncomeViewModel } from './budgets-view-model'

type PlanProps = Readonly<{
  incomes: readonly BudgetIncomeViewModel[]
  /** The month's plan, without what rollover carried in. */
  planned: number
  /** What the month takes off for goals; null in a budget that doesn't count them. */
  goals: GoalContributionsDto | null
  currency: string
  locale: string
}>

/** Web's `OverIncomeWarning`: the month's plan asks for more than comes in; nothing otherwise. */
export function OverIncomeWarning({ incomes, planned, goals, currency, locale }: PlanProps) {
  const { t } = useTranslation()
  const formatMoney = useFormatMoney()
  const left = leftToPlan(incomes, planned, currency, goals?.amount)
  if (left === null || left >= 0) return null
  return <Notice message={t(goals?.amount ? 'budgetIncome.overWithGoals' : 'budgetIncome.over', { amount: formatMoney(-left, { locale, currency }) })} testID="budget-over-income" tone="warning" />
}

/** The selected month's income and what the plan leaves of it. */
export function BudgetIncomeSection({ incomes, planned, goals, currency, locale, disabled = false, onOpenIncome }: PlanProps & Readonly<{
  disabled?: boolean
  /** Opens an income to change it, or a new one with null. Without it the section is read-only. */
  onOpenIncome?: (incomeId: number | null) => void
}>) {
  const { t } = useTranslation()
  const formatMoney = useFormatMoney()
  const left = leftToPlan(incomes, planned, currency, goals?.amount)
  return (
    <Section
      action={onOpenIncome ? <Button disabled={disabled} label={t('budgetCreate.income.add')} onPress={() => onOpenIncome(null)} size="sm" variant="link" /> : undefined}
      testID="budget-income"
      title={t('budgetIncome.title')}
      variant="open"
    >
      {incomes.length === 0 ? <Text tone="muted" variant="meta">{t('budgetIncome.empty')}</Text> : (
        <View style={styles.body}>
          <List divided>
            {incomes.map((income, index) => {
              const { id, name, amount, recurrence } = income
              const monthly = formatMoney(amount, { locale, currency })
              // What is paid each time, where that is not the monthly figure beside it.
              const payment = income.oneTimeMonth != null
                ? t('budgetCreate.income.oneTime')
                : recurrence === null || recurrence === 'MONTHLY'
                  ? null
                  : `${formatMoney(incomePayment(amount, occurrencesPerYear[recurrence], currency), { locale, currency })}, ${midPhrase(t(`budgetMonth.recurrence.${recurrence}`), locale)}`
              return (
                <ListRow
                  accessibilityLabel={[name, payment, income.oneTimeMonth != null ? monthly : t('budgetIncome.aMonth', { amount: monthly })].filter(Boolean).join(', ')}
                  figure={<Amount currency={currency} locale={locale} size="amount" value={amount} />}
                  key={id ?? `income-${index}`}
                  meta={[payment]}
                  onPress={onOpenIncome && id !== null && !disabled ? () => onOpenIncome(id) : undefined}
                  testID="budget-income-row"
                  title={name}
                />
              )
            })}
          </List>
          <LeadStats>
            <LeadStat currency={currency} label={t('budgetIncome.monthly')} locale={locale} value={monthlyIncome(incomes)} />
            <LeadStat currency={currency} label={t('budgetMonth.planned')} locale={locale} value={planned} />
            {goals && (goals.amount > 0 || goals.unconvertedGoals > 0) ? <LeadStat currency={currency} label={t('budgetIncome.goals')} locale={locale} testID="budget-goal-contributions" value={goals.amount} /> : null}
            {left === null ? null : <LeadStat label={t('budgetIncome.left')}><Amount currency={currency} locale={locale} size="amountLarge" tone={left < 0 ? 'destructive' : undefined} value={left} /></LeadStat>}
          </LeadStats>
          {goals && goals.unconvertedGoals > 0 ? <Text tone="muted" variant="meta">{t('budgetIncome.goalsUnconverted', { count: goals.unconvertedGoals, currencies: formatCurrencyList(goals.unconvertedCurrencies, locale) })}</Text> : null}
        </View>
      )}
    </Section>
  )
}

const styles = StyleSheet.create({
  body: { gap: themeTokens.spacing[4] },
})
