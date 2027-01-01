import { Fragment, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { RefreshControl, ScrollView, StyleSheet, View } from 'react-native'

import { Amount } from '@/components/ui/amount'
import { Button } from '@/components/ui/button'
import { pageColumn } from '@/components/ui/content-column'
import { LeadStat } from '@/components/ui/lead-stats'
import { Notice } from '@/components/ui/notice'
import { SafeAreaView } from '@/components/ui/screen-safe-area'
import { Section } from '@/components/ui/section'
import { Text } from '@/components/ui/text'
import { themeTokens } from '@/theme/tokens'
import { usePalette } from '@/theme/use-palette'

import { BudgetDetailHeader, BudgetLine, BudgetOverviewTable, MeasureKey, UnplannedCategories, type BudgetView } from './budget-parts'
import { BudgetForecastSection } from './budget-forecast-section'
import { BudgetLead } from './budget-lead'
import { YearExtraStats } from './budget-sections'
import { setUnplannedAside, type BudgetYearViewModel } from './budgets-view-model'
import { BudgetFailure, BudgetLoading, StaleBanner } from './budgets-screen'

export type BudgetYearViewState =
  | { status: 'loading' | 'access-transition' }
  | { status: 'error' | 'invalid-response' | 'not-found' | 'invalid-route' }
  | { status: 'loaded' | 'refresh-error'; year: BudgetYearViewModel; toDate: BudgetYearViewModel | null; toDateStatus?: 'loading' | 'error'; refreshing?: boolean }

export type BudgetYearScreenProps = Readonly<{
  state: BudgetYearViewState
  onBack: () => void
  onRetry: () => void | Promise<void>
  onRetryToDate?: () => void | Promise<void>
  /** Web's "Accounts linked" button; omitted, the header has none. */
  accountsReadOnly?: boolean
  onManageAccounts?: () => void
  /** The "Month" segment of web's "View by" control. */
  onViewMonth?: () => void
  /** The budget's months are calendar months, so its year is the calendar's and today has a place in it. */
  startsWithTheYear?: boolean
  /** The budget's next months, at the end of the page. They start at the current one in any year, as on web. */
  forecast?: Omit<React.ComponentProps<typeof BudgetForecastSection>, 'locale'>
}>

/**
 * The year view: the budget header with the year and the Month | Year control, what is left to
 * spend in the year with the planned income and result beside it; the annual budget lines as flat
 * rows in an open section (no row actions, as web's `noActions`), the ones with no plan and no
 * spending set aside at the end; then Year to Date against Full year, and the forecast.
 */
export function BudgetYearScreen({ state, onBack, onRetry, onRetryToDate = onRetry, accountsReadOnly, onManageAccounts, onViewMonth, startsWithTheYear = false, forecast }: BudgetYearScreenProps) {
  const { t, i18n } = useTranslation()
  const palette = usePalette()
  const [showUnplanned, setShowUnplanned] = useState(false)
  if (state.status === 'access-transition') return null
  if (state.status === 'loading') return <BudgetLoading label={t('budgetYear.loading')} palette={palette} />
  if (state.status !== 'loaded' && state.status !== 'refresh-error') {
    const copyKey = state.status === 'invalid-response' ? 'invalid' : state.status === 'not-found' ? 'notFound' : state.status === 'invalid-route' ? 'invalidRoute' : 'error'
    return <BudgetFailure title={t(`budgetYear.${copyKey}Title`)} message={t(`budgetYear.${copyKey}Message`)} onRetry={state.status === 'invalid-route' ? undefined : onRetry} onBack={onBack} backLabel={t('budgetYear.back')} palette={palette} />
  }
  const { year: full, toDate } = state
  const locale = i18n.resolvedLanguage ?? i18n.language ?? 'en'
  const result = full.totalIncome - full.totals.budgeted
  const { unplanned, visible } = setUnplannedAside(full.categories, showUnplanned)
  const hasOver = full.categories.some((category) => category.overspent || category.children.some((child) => child.overspent))
  const onChangeView = onViewMonth ? (view: BudgetView) => { if (view === 'month') onViewMonth() } : undefined

  return (
    <SafeAreaView style={[styles.safeArea, { backgroundColor: palette.background }]}>
      <ScrollView contentContainerStyle={styles.content} refreshControl={<RefreshControl refreshing={Boolean(state.refreshing)} onRefresh={() => void onRetry()} tintColor={palette.primary} />}>
        <View style={styles.page}>
          <BudgetDetailHeader
            accountCount={accountsReadOnly ? null : full.accounts.length}
            description={full.description}
            figure={(
              <>
                {state.status === 'refresh-error' ? <StaleBanner label={t('budgetYear.stale')} palette={palette} /> : null}
                <BudgetLead
                  available={full.totals.planned}
                  currency={full.currencyCode}
                  locale={locale}
                  name={String(full.year)}
                  // A budget whose months start later in the calendar has no such year.
                  period={startsWithTheYear ? { firstDay: `${full.year}-01-01`, lastDay: `${full.year}-12-31` } : null}
                  planned={full.totals.budgeted}
                  span="year"
                  spent={full.totals.spent}
                  stats={(
                    <>
                      <YearExtraStats currency={full.currencyCode} locale={locale} totals={full.totals} />
                      <LeadStat currency={full.currencyCode} label={t('budgetYear.incomePlanned')} locale={locale} value={full.totalIncome} />
                      <LeadStat label={t('budgetYear.yearlyResult')}><Amount currency={full.currencyCode} locale={locale} size="amountLarge" tone={result < 0 ? 'destructive' : undefined} value={result} /></LeadStat>
                    </>
                  )}
                >
                  {full.rolloverIncomplete ? <Text tone="muted" variant="meta">{t('budgetPage.rolloverIncomplete')}</Text> : null}
                </BudgetLead>
              </>
            )}
            lead={<Text accessibilityRole="header" variant="bodyStrong">{String(full.year)}</Text>}
            name={full.name}
            onBack={onBack}
            onChangeView={onChangeView}
            onManageAccounts={onManageAccounts}
            period={String(full.year)}
            personal={full.visibility === 'personal'}
            view="year"
          />

          <Section title={t('budgetMonth.categories')} variant="open">
            <View>
              {full.categories.length === 0 ? (
                <Text style={styles.empty} tone="muted" variant="meta">{t('budgetYear.noCategories')}</Text>
              ) : visible.map((category, index) => (
                <Fragment key={category.id}>
                  <BudgetLine carriedFrom={full.year - 1} category={category} currency={full.currencyCode} locale={locale} separated={index > 0} view="year" />
                  {category.children.map((child) => (
                    <BudgetLine key={child.id} carriedFrom={full.year - 1} category={child} currency={full.currencyCode} indented locale={locale} view="year" />
                  ))}
                </Fragment>
              ))}
              {hasOver ? <View style={styles.key}><MeasureKey /></View> : null}
              {unplanned.length > 0 ? <UnplannedCategories categories={unplanned} onToggle={() => setShowUnplanned((shown) => !shown)} shown={showUnplanned} /> : null}
            </View>
          </Section>

          {state.toDateStatus === 'loading' ? (
            <Text accessibilityRole="progressbar" tone="muted" variant="meta">{t('budgetYear.toDateLoading')}</Text>
          ) : state.toDateStatus === 'error' ? (
            <Notice
              action={<Button label={t('common.retry')} loading={state.refreshing} onPress={onRetryToDate} size="sm" variant="outline" />}
              message={t('budgetYear.toDateError')}
            />
          ) : null}
          <BudgetOverviewTable
            carriedFrom={full.year - 1}
            currency={full.currencyCode}
            locale={locale}
            rows={[
              ...(toDate ? [{ name: t('budgetYear.yearToDate'), totals: toDate.totals }] : []),
              { name: t('budgetYear.fullYear'), totals: full.totals },
            ]}
          />
          {forecast ? <BudgetForecastSection {...forecast} locale={locale} /> : null}
        </View>
      </ScrollView>
    </SafeAreaView>
  )
}

const styles = StyleSheet.create({
  safeArea: { flex: 1 },
  content: { flexGrow: 1, padding: themeTokens.layout.screenPadding, paddingBottom: themeTokens.spacing[8] },
  page: { ...pageColumn, gap: themeTokens.layout.pageGap },
  key: { paddingTop: themeTokens.spacing[3] },
  empty: { paddingVertical: themeTokens.spacing[6] },
})
