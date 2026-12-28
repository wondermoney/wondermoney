import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { StyleSheet, View } from 'react-native'

import { PageHeader } from '@/components/ui/page-header'
import { Section } from '@/components/ui/section'
import { BudgetLead } from '@/features/budgets/budget-lead'
import { CategoryGroup } from '@/features/budgets/budget-month-screen'
import { MeasureKey, UnplannedCategories } from '@/features/budgets/budget-parts'
import { budgetMonthTitle, type BudgetViewModel, isUnplanned, mapBudgets, overPlanLineCount } from '@/features/budgets/budgets-view-model'
import { RowsSkeleton } from '@/features/net-worth/home-sections'
import { themeTokens } from '@/theme/tokens'

import { ExampleError, ExampleNoBudget, ExamplePage } from './example-page'
import { useExampleBudgets } from './use-example'

/** The example household's budget this month, category by category. */
export function ExampleBudgets() {
  const { t } = useTranslation()
  const { data, isError, refetch } = useExampleBudgets()
  const budgets = useMemo(() => (data ? mapBudgets(data, t) : null), [data, t])
  if (budgets && budgets.length > 0) return <ExamplePage>{budgets.map((budget) => <BudgetMonth budget={budget} key={budget.id} />)}</ExamplePage>
  return (
    <ExamplePage>
      <PageHeader title={t('navigation.budgets')} />
      {budgets ? <ExampleNoBudget /> : isError ? <ExampleError onRetry={() => void refetch()} /> : <RowsSkeleton label={t('budgets.loading')} rows={6} />}
    </ExamplePage>
  )
}

function BudgetMonth({ budget }: { budget: BudgetViewModel }) {
  const { t, i18n } = useTranslation()
  const locale = i18n.resolvedLanguage ?? i18n.language
  const { categories, currencyCode, month, totals, year } = budget
  const over = overPlanLineCount(categories)
  // As on the person's own budget: categories with no plan and nothing spent wait behind one line.
  const [showUnplanned, setShowUnplanned] = useState(false)
  const planned = categories.filter((category) => !isUnplanned(category))
  const unplanned = planned.length > 0 ? categories.filter(isUnplanned) : []
  const visible = showUnplanned || unplanned.length === 0 ? categories : planned
  return (
    <View style={styles.budget}>
      <PageHeader description={budgetMonthTitle(year, month, locale)} title={budget.name} />
      <BudgetLead
        available={totals.planned}
        currency={currencyCode}
        locale={locale}
        name={new Intl.DateTimeFormat(locale, { month: 'long', timeZone: 'UTC' }).format(new Date(Date.UTC(year, month - 1, 15)))}
        overPlanCount={over}
        period={budget.period}
        planned={totals.budgeted}
        spent={totals.spent}
      />
      <Section title={t('budgetMonth.categories')} variant="open">
        <View>
          {/* With nothing to save or remove with, the rows carry no menu. */}
          {visible.map((category, index) => (
            <CategoryGroup category={category} currency={currencyCode} key={category.id} locale={locale} month={month} pending={false} separated={index > 0} year={year} />
          ))}
          {over > 0 ? <View style={styles.key}><MeasureKey /></View> : null}
          {unplanned.length > 0 ? <UnplannedCategories categories={unplanned} onToggle={() => setShowUnplanned((shown) => !shown)} shown={showUnplanned} /> : null}
        </View>
      </Section>
    </View>
  )
}

const styles = StyleSheet.create({
  budget: { gap: themeTokens.spacing[8] },
  key: { paddingTop: themeTokens.spacing[4] },
})
