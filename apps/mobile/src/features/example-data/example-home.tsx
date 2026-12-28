import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { StyleSheet, View } from 'react-native'

import { Button } from '@/components/ui/button'
import { PageHeader } from '@/components/ui/page-header'
import { Section } from '@/components/ui/section'
import { mapBudgets } from '@/features/budgets/budgets-view-model'
import { balanceSheet, monthSummary } from '@/features/net-worth/home-model'
import { BalanceSheetSection, type BudgetMonthRow, RowsSkeleton, type SectionState, ThisMonthSection } from '@/features/net-worth/home-sections'
import { monthlyHistoryPoints } from '@/features/net-worth/net-worth-history-view-model'
import { type NetWorthData, NetWorthHero, type NetWorthViewState, unvaluedIn } from '@/features/net-worth/net-worth-screen'
import { mapNetWorthSummary } from '@/features/net-worth/net-worth-view-model'
import { LatestTransactionRow } from '@/features/transactions/latest-transaction-row'
import { mapTransactions } from '@/features/transactions/transactions-view-model'
import { themeTokens } from '@/theme/tokens'

import { ExampleError, ExampleNoBudget, ExamplePage } from './example-page'
import type { ExampleScreenName } from './example-screen'
import { useExampleBudgets, useExampleNetWorth, useExampleNetWorthHistory, useExampleTransactions } from './use-example'

const LATEST = 6

/** Home, of the example household: net worth, the latest transactions and this month's budget. */
export function ExampleHome({ onOpen }: { onOpen: (screen: ExampleScreenName) => void }) {
  const { t } = useTranslation()
  return (
    <ExamplePage>
      <View style={styles.lead}>
        <PageHeader title={t('navigation.home')} />
        <NetWorth />
      </View>
      <BalanceSheet />
      <Latest onOpen={onOpen} />
      <Month onOpen={onOpen} />
    </ExamplePage>
  )
}

function useNetWorthData(): NetWorthData | null {
  const { data } = useExampleNetWorth()
  return useMemo(() => {
    if (!data) return null
    const mapped = mapNetWorthSummary(data)
    return {
      primaryCurrency: mapped.currencyCode,
      total: mapped.totalNetWorth,
      rows: mapped.rows,
      completeness: mapped.completeness,
      unsupportedAccountCount: mapped.unsupportedCurrencies.accounts ?? 0,
      unsupportedLoanCount: mapped.unsupportedCurrencies.loans,
      unsupportedPortfolioCount: mapped.unsupportedCurrencies.portfolios,
      unsupportedManualAssetCount: mapped.unsupportedCurrencies.manualAssets ?? 0,
      unconvertedCurrencies: mapped.unconvertedCurrencies,
    }
  }, [data])
}

function NetWorth() {
  const { i18n } = useTranslation()
  const netWorth = useExampleNetWorth()
  const history = useExampleNetWorthHistory()
  const data = useNetWorthData()
  const today = useMemo(() => new Date(), [])
  const state: NetWorthViewState = data ? { status: 'loaded', data } : { status: netWorth.isError ? 'error' : 'loading' }
  const points = useMemo(
    () => (history.data ? monthlyHistoryPoints(history.data.data).map((point) => ({ date: point.date, value: point.netWorth, isComplete: point.isComplete })) : null),
    [history.data],
  )
  return (
    <NetWorthHero
      locale={i18n.resolvedLanguage ?? i18n.language}
      onRefresh={() => void netWorth.refetch()}
      onRetryHistory={() => void history.refetch()}
      sections={{ freshness: null, history: points ? { status: 'loaded', data: points } : { status: history.isError ? 'error' : 'loading' } }}
      state={state}
      today={today}
    />
  )
}

function BalanceSheet() {
  const { i18n } = useTranslation()
  const data = useNetWorthData()
  if (!data) return null
  return <BalanceSheetSection currency={data.primaryCurrency} locale={i18n.resolvedLanguage ?? i18n.language} sheet={balanceSheet(data.rows, unvaluedIn(data))} />
}

function Latest({ onOpen }: { onOpen: (screen: ExampleScreenName) => void }) {
  const { t, i18n } = useTranslation()
  const { data, isError, refetch } = useExampleTransactions()
  const title = t('home.timeline.untilToday')
  return (
    <Section action={<Button label={t('home.latest.all')} onPress={() => onOpen('transactions')} variant="link" />} testID="example-latest" title={title} variant="open">
      {data ? (
        <View>{mapTransactions(data).slice(0, LATEST).map((row) => <LatestTransactionRow key={row.id} locale={i18n.resolvedLanguage ?? i18n.language} row={row} />)}</View>
      ) : isError ? <ExampleError onRetry={() => void refetch()} /> : <RowsSkeleton label={title} rows={LATEST} />}
    </Section>
  )
}

function Month({ onOpen }: { onOpen: (screen: ExampleScreenName) => void }) {
  const { t, i18n } = useTranslation()
  const { data, isError, refetch } = useExampleBudgets()
  const today = useMemo(() => new Date(), [])
  const retry = () => void refetch()
  if (data?.budgets.length === 0) return <Section title={t('home.month.title')} variant="open"><ExampleNoBudget /></Section>
  const state: SectionState<readonly BudgetMonthRow[]> = data
    ? {
        status: 'loaded',
        data: mapBudgets(data, t).map((budget) => ({
          id: budget.id,
          name: budget.name,
          href: 'budgets',
          year: budget.year,
          month: budget.month,
          period: budget.period ?? null,
          state: { status: 'loaded', data: { summary: monthSummary(budget), currency: budget.currencyCode } },
          onRetry: retry,
        })),
      }
    : { status: isError ? 'error' : 'loading' }
  // A budget's name opens the example's own Budgets, never the person's.
  return <ThisMonthSection locale={i18n.resolvedLanguage ?? i18n.language} onNavigate={() => onOpen('budgets')} onRetry={retry} state={state} today={today} />
}

const styles = StyleSheet.create({ lead: { gap: themeTokens.spacing[6] } })
