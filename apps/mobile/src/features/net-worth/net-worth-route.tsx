import { setupChecklist } from '@wondermoney/shared/onboarding-goals'
import { canPromoteReview } from '@wondermoney/shared/return-visit'
import { type Href, useIsFocused, useRouter } from 'expo-router'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { useProductRuntime } from '@/components/providers/product-runtime-provider'
import { accountMark, portfolioMark } from '@/components/ui/entity-mark'
import { mapCategorySpending } from '@/features/account-insights/insights-view-model'
import { useTopSpendingCategory } from '@/features/account-insights/use-top-spending-category'
import { useAccounts } from '@/features/accounts/use-accounts'
import { useCreditCardSummaries } from '@/features/accounts/use-credit-card-summaries'
import { useInsights } from '@/features/insights/use-insights'
import { useBankAlertBanner } from '@/features/banking/use-bank-alerts'
import { useBankLinkCredential } from '@/features/banking/use-bank-link-credential'
import { useEnableBankingCredential } from '@/features/banking/use-enable-banking-setup'
import { mapBudget } from '@/features/budgets/budgets-view-model'
import { useBudgets } from '@/features/budgets/use-budgets'
import { mapGoalListItem } from '@/features/goals/goals-view-model'
import { useGoals } from '@/features/goals/use-goals'
import { effectiveMemberFilter, memberKeysParam, type MemberFilter } from '@/features/household/member-attribution'
import { useHouseholdMembers } from '@/features/household/use-household-members'
import { useHouseholdWriteAccess } from '@/features/household/use-write-access'
import { useLoans } from '@/features/loans/use-loans'
import { classifyPortfolioLinkFailure, useLinkPortfolioAccount } from '@/features/portfolios/use-portfolio-account-link'
import { useOnboardingBootstrap } from '@/features/onboarding/use-onboarding-bootstrap'
import { useIntroOnboardingGoals, useSaveOnboardingGoals } from '@/features/onboarding/use-onboarding-goals'
import { useDashboardLayout } from '@/features/preferences/use-dashboard-layout'
import { useRatingPrompt } from '@/features/rating/use-rating-prompt'
import { useRecurringOccurrences } from '@/features/recurring/use-recurring-occurrences'
import { useProfile } from '@/features/self/use-self-resource'
import { useTransactions } from '@/features/transactions/use-transactions'
import { hasBankSyncedTransaction, hasRealTransaction } from '@/features/transactions/real-transactions'
import { useTransactionReviewSummary } from '@/features/transactions/use-transaction-review-summary'
import { ApiError } from '@/lib/api/errors'
import { useConfirmedFeature, useInstanceKnown } from '@/lib/server/use-instance'

import {
  cashflowScale,
  isCurrentCashflowMonth,
  monthComparisonRange,
  monthSummary,
  monthTotalsOf,
  bankKeyWaitingCard,
  noAccountsCard,
  oldestRefresh,
  savingsSummary,
  upcomingLoanPayments,
  type ResolvedHistoryPoint,
} from './home-model'
import type { BudgetMonthRow, InsightsState, SectionState } from './home-sections'
import { addDaysTo, dayKey, DAYS_AHEAD, DAYS_BACK, timelineDays, upcomingPayments } from './home-timeline'
import { monthlyHistoryPoints } from './net-worth-history-view-model'
import { NetWorthScreen, type HomeSections, type InsightState, type NetWorthViewState } from './net-worth-screen'
import { useReturnVisit } from './return-visit-provider'
import { useHomeBudgetMonths, useHomeCashflow, useHomeCashflowComparison, useHomeDailyCashflow, useHomePortfolios } from './use-home-data'
import { useFirstArrangement } from './use-first-arrangement'
import { useNetWorth } from './use-net-worth'
import { useNetWorthHistory } from './use-net-worth-history'
import { transactionDisplayDate } from '@/lib/dates/transaction-date'
import { mapNetWorthSummary } from './net-worth-view-model'
import { showsPortfolioLinkSuggestion, type PortfolioLinkSuggestionModel } from './portfolio-link-suggestion'
import { usePortfolioLinkSuggestionDismissal } from './use-portfolio-link-suggestion-dismissal'
import { useSetupChecklistDismissal } from './use-setup-checklist-dismissal'
import { useToday } from './use-today'

/** Twelve month-closing points: web's home reads "since the end of December 2025" in November 2026. */
const HOME_HISTORY_MONTHS = 12
/** Web's latest-transactions section shows a fixed six. */
const LATEST_SHOWN = 6
const ALL_TRANSACTIONS = {} as const

type QueryLike<T> = { isLoading: boolean; data?: T; error?: unknown }

function sectionOf<T, R>(query: QueryLike<T>, map: (data: T) => R): SectionState<R> {
  if (query.data !== undefined) return { status: 'loaded', data: map(query.data) }
  if (query.isLoading) return { status: 'loading' }
  if (query.error) return { status: 'error' }
  return { status: 'loading' }
}

export function NetWorthRoute() {
  const router = useRouter()
  const { signOut } = useProductRuntime()
  const { t } = useTranslation()
  // One "today" per calendar day, so the month windows and keys stay stable; it moves on when the
  // app returns to the foreground or Home is pulled to refresh on a later day.
  const { today, refreshToday } = useToday()
  // The member filter (households of more than one): net worth, its history, cash flow, the top
  // category, the latest transactions and the credit cards follow it; budgets stay the household's.
  const members = useHouseholdMembers()
  const { access } = useHouseholdWriteAccess()
  const canWrite = access === 'allowed'
  const [memberChoice, setMemberChoice] = useState<MemberFilter>(null)
  const memberFilter = effectiveMemberFilter(memberChoice, members)
  const member = memberKeysParam(memberFilter)
  const latestFilters = useMemo(() => (memberFilter === null ? ALL_TRANSACTIONS : { memberKeys: [memberFilter] }), [memberFilter])

  const query = useNetWorth(member)
  const history = useNetWorthHistory(HOME_HISTORY_MONTHS, member)
  const accounts = useAccounts()
  const budgets = useBudgets()
  const budgetList = useMemo(() => budgets.data?.budgets ?? [], [budgets.data])
  // Each budget in its own current month, which its start day decides: the budget list says which.
  const budgetMonths = useHomeBudgetMonths(budgetList.map((budget) => ({ budgetId: budget.budgetKey, year: budget.year, month: budget.month })))
  const cashflow = useHomeCashflow(today, member)
  const cashflowComparison = useHomeCashflowComparison(today, member)
  const comparisonRange = useMemo(() => monthComparisonRange(today), [today])
  const loans = useLoans()
  // The accounts list says whether there is a card at all; without one Home asks nothing more.
  const hasCreditCard = (accounts.data?.accounts ?? []).some((account) => account.creditCard && account.closed !== true)
  const creditCards = useCreditCardSummaries(member, hasCreditCard)
  const latest = useTransactions(latestFilters)
  const returning = useReturnVisit()
  const onboarding = useOnboardingBootstrap()
  const reviewSummary = useTransactionReviewSummary()
  // The cash flow timeline. With a member's filter it only looks back, over the same span: bills,
  // loans and cards are the household's and do not take the filter.
  const household = memberFilter === null
  const daysBack = household ? DAYS_BACK : DAYS_BACK + DAYS_AHEAD
  const daily = useHomeDailyCashflow(today, daysBack, member)
  const until = addDaysTo(today, DAYS_AHEAD)
  const occurrences = useRecurringOccurrences(dayKey(addDaysTo(today, -DAYS_BACK)), dayKey(until))
  const portfolios = useHomePortfolios()
  const insight = useTopSpendingCategory(today, member)
  const insights = useInsights()
  const setupDismissal = useSetupChecklistDismissal()
  const linkDismissal = usePortfolioLinkSuggestionDismissal()
  const linkPortfolio = useLinkPortfolioAccount()
  const bankAlerts = useBankAlertBanner()
  const bankKey = useEnableBankingCredential()
  const bankLink = useBankLinkCredential()
  const dashboardLayout = useDashboardLayout()
  const { onboardingGoals } = dashboardLayout
  const spendingPreview = !!dashboardLayout.previewFeatures
  const reviewPromoted = returning?.promoted && (!spendingPreview || !!returning.offeredAt)
  const enableBanking = useConfirmedFeature((features) => features.bankSyncProviders?.includes('enable_banking') ?? features.bankSync)
  const simplefin = useConfirmedFeature((features) => features.bankSyncProviders?.includes('simplefin'))
  const focused = useIsFocused()
  const profile = useProfile()
  const instanceKnown = useInstanceKnown()
  const fileStorage = useConfirmedFeature((features) => features.fileStorage)

  // On a new day the dated windows (cash flow, the top category, each budget's month) get new keys
  // and fetch themselves. These ask the server about "now" under keys without a date: ask again.
  // A pull to refresh that moved the day waits on these refetches (`awaitNewDay`).
  const dayShown = useRef(today)
  const awaitNewDay = useRef<((refetched: Promise<unknown>) => void) | null>(null)
  useEffect(() => {
    if (dayShown.current === today) return
    dayShown.current = today
    const refetched = Promise.all([history.refetch(), budgets.refetch(), insights.refetch()])
    awaitNewDay.current?.(refetched)
    awaitNewDay.current = null
  }, [budgets, history, insights, today])

  let state: NetWorthViewState
  if (query.isLoading) state = { status: 'loading' }
  else if (query.data) {
    const mapped = mapNetWorthSummary(query.data)
    const data = {
      primaryCurrency: mapped.currencyCode,
      total: mapped.totalNetWorth,
      rows: mapped.rows,
      completeness: mapped.completeness,
      unsupportedAccountCount: mapped.unsupportedCurrencies?.accounts ?? 0,
      unsupportedLoanCount: mapped.unsupportedCurrencies?.loans ?? 0,
      unsupportedPortfolioCount: mapped.unsupportedCurrencies?.portfolios ?? 0,
      unsupportedManualAssetCount: mapped.unsupportedCurrencies?.manualAssets ?? 0,
      unconvertedCurrencies: mapped.unconvertedCurrencies ?? [],
    }
    state = query.isRefreshFailure
      ? { status: 'refresh-error', data, refreshing: query.isRefreshing }
      : { status: 'loaded', data, refreshing: query.isRefreshing }
  } else if (query.error instanceof ApiError && query.error.code === 'invalid-response') {
    state = { status: 'invalid-response' }
  } else state = { status: 'error' }

  const historyState = sectionOf(history, (data): readonly ResolvedHistoryPoint[] => monthlyHistoryPoints(data.points)
    .flatMap((point) => point.totalNetWorth !== null ? [{ date: point.date, isComplete: point.isComplete, value: point.totalNetWorth }] : []))

  const monthRows = sectionOf(budgets, () => budgetList.map((budget, index): BudgetMonthRow => {
    const monthQuery = budgetMonths[index]
    return {
      id: budget.budgetKey,
      name: budget.name,
      year: budget.year,
      month: budget.month,
      period: budget.period ?? null,
      href: `/budgets/${budget.budgetKey}/${budget.year}/${budget.month}`,
      onRetry: () => void monthQuery?.refetch(),
      state: sectionOf(monthQuery ?? { isLoading: true }, (data) => {
        const mapped = mapBudget(data.budget, t, { year: budget.year, month: budget.month })
        return { summary: monthSummary(mapped), currency: mapped.currencyCode }
      }),
    }
  }))

  const loansState = sectionOf(loans, (data) => ({ upcoming: upcomingLoanPayments(data.loans, today), hasLoans: data.loans.length > 0 }))
  const creditCardsState = hasCreditCard ? sectionOf(creditCards, (data) => data.creditCards) : null
  // "Up to today": a transaction dated ahead is not in it yet.
  const tomorrow = addDaysTo(today, 1)
  const latestState = sectionOf(latest, (data) => ({
    review: reviewPromoted || !canWrite || reviewSummary.isError ||
      accounts.data?.accounts.every(account => account.myAccess === 'read') ? null : reviewSummary.data ?? null,
    transactions: data.transactions.filter((row) => transactionDisplayDate(row.transactionDate) < tomorrow).slice(0, LATEST_SHOWN),
  }))
  const cardsBusy = accounts.isLoading || (hasCreditCard && creditCards.isLoading)
  const payments = household
    ? upcomingPayments({
        bills: occurrences.data?.items ?? [],
        installments: occurrences.data?.installments,
        transactions: latest.data?.transactions,
        loans: loans.data?.loans ?? [],
        cards: creditCards.data?.creditCards ?? [],
        today,
        until,
      })
    : []
  const upcoming = household ? {
    payments,
    busy: occurrences.isLoading || loans.isLoading || cardsBusy,
    failed: [occurrences, loans, accounts].some((source) => source.error && !source.data) || Boolean(hasCreditCard && creditCards.error && !creditCards.data),
  } : null
  const timelineState = sectionOf(daily, (data) => {
    // A server from before daily rows answers by month: nothing to draw, and the lists stand.
    const currency = data.groupBy === 'day' ? data.completeness?.currencyCode ?? null : null
    return {
      completeness: currency === null ? undefined : data.completeness,
      currency,
      days: timelineDays({ cashflow: data.cashflow, payments, currency, today, back: daysBack, ahead: household ? DAYS_AHEAD : 0 }),
    }
  })

  const accountMarks = useMemo(() => new Map((accounts.data?.accounts ?? []).map((account) => [
    account.accountKey,
    accountMark({ logoUrl: account.accountFinancialInstitutionKey?.logoUrl, institutionName: account.accountFinancialInstitutionKey?.displayName, type: account.accountType }),
  ])), [accounts.data])
  const portfolioMarks = useMemo(() => new Map((portfolios.data?.portfolios ?? []).map((portfolio) => [
    portfolio.portfolioKey,
    portfolioMark({ name: portfolio.broker?.displayName }),
  ])), [portfolios.data])

  const portfolioLink = useMemo((): PortfolioLinkSuggestionModel | null => {
    if (!showsPortfolioLinkSuggestion({ suggested: query.data?.suggestPortfolioLink, dismissalLoaded: linkDismissal.loaded, dismissed: linkDismissal.dismissed })) return null
    return {
      portfolios: (portfolios.data?.portfolios ?? [])
        .filter((portfolio) => !portfolio.accountLink)
        .map((portfolio) => ({ portfolioKey: portfolio.portfolioKey, name: portfolio.name })),
      accounts: accounts.data?.accounts ?? [],
    }
  }, [accounts.data, linkDismissal.dismissed, linkDismissal.loaded, portfolios.data, query.data?.suggestPortfolioLink])

  const freshness = accounts.data ? oldestRefresh(accounts.data.accounts, new Date()) : null

  const canSetUp = canWrite && accounts.data !== undefined
  // "Hide for now" puts away the checklist only, never the spending card.
  const setupReady = canSetUp && !setupDismissal.dismissed
  const hasTransactions = hasRealTransaction(latest.data?.transactions)
  const saveGoals = useSaveOnboardingGoals()
  const noAccounts = noAccountsCard({ accounts: accounts.data?.accounts, readOnly: !canWrite, fileStorage })
  // A fast Finish later can arrive before the first preference upload. Only the principal
  // who claimed the phone's answer can use it while waiting for the account to have one.
  const introGoals = useIntroOnboardingGoals(Boolean(noAccounts && !onboardingGoals?.length))
  // A goal, a budget or a portfolio can be the first thing someone creates, before an account.
  const goals = useGoals(true, !!noAccounts || (setupReady && hasTransactions && !!onboardingGoals?.includes('financial_freedom')))
  const firstGoal = noAccounts && goals.data?.goals.find((goal) => goal.status !== 'archived')
  const onlyPortfolio = household && portfolios.data?.portfolios.length === 1 ? portfolios.data.portfolios[0] : undefined
  const setup = setupReady && !noAccounts ? {
    account: accounts.data!.accounts.length > 0,
    // "Add your transactions": done once a real one exists, an opening balance not counting.
    transactions: hasTransactions,
    onboardingGoals,
    card: hasCreditCard,
    goal: goals.data && goals.data.goals.length > 0,
    budget: budgets.data && budgetList.length > 0,
    portfolio: portfolios.data && portfolios.data.portfolios.length > 0,
  } : null

  let insightState: InsightState
  if (insight.isLoading || insight.isAccessTransition) insightState = { status: 'loading' }
  else if (insight.data) {
    const [top] = mapCategorySpending(insight.data.categorySpending, 1)
    insightState = top ? { status: 'loaded', data: { name: top.name, isSystemCategory: top.isSystemCategory, amount: top.amount, currency: top.currency } } : { status: 'hidden' }
  } else if (insight.error) insightState = { status: 'error' }
  else insightState = { status: 'hidden' }

  const fallback = insightState.status === 'loaded' ? insightState.data : null
  let insightsState: InsightsState
  if (insights.isLoading) insightsState = { status: 'loading' }
  else if (insights.data) insightsState = { status: 'loaded', data: { fallback, insights: insights.data.insights } }
  else if (insights.error) insightsState = { status: 'error' }
  else insightsState = { status: 'hidden' }

  const waiting = bankKeyWaitingCard({ credential: bankKey.data ?? undefined, keyRequired: enableBanking && bankLink.status === 'credential-required', readOnly: !canWrite })
  const visible = (id: string) => dashboardLayout.layout.some(entry => entry.id === id && !entry.hidden)
  // The summary is household-wide. The card can only take the place of a visible review row.
  const reviewReady = instanceKnown && dashboardLayout.settled && members.roleConfirmed && bankAlerts.settled &&
    onboarding.isSuccess && !onboarding.isFetching && accounts.isSuccess && !accounts.isFetching &&
    (!enableBanking || (bankKey.isSuccess && !bankKey.isFetching && bankLink.status !== 'loading'))
  const reviewUnfit = onboarding.data?.onboarding.completed !== true || !canPromoteReview(members.viewerRole, accounts.data?.accounts)
  const homeBlocked = !!noAccounts || !canWrite || dashboardLayout.isLoadError ||
    bankAlerts.failed || !!bankAlerts.banner || !!waiting || !visible('latest-transactions')
  const reviewBlocked = !focused || memberChoice !== null || homeBlocked || (reviewReady && reviewUnfit)
  // While a read runs or after one failed, the weekly summary stays only if it belonged on the page when
  // everything was last known, and whatever is known now that speaks against it counts at once.
  const weeklyFits = !homeBlocked && !reviewUnfit
  const [weeklyFitted, setWeeklyFitted] = useState(false)
  if (reviewReady && weeklyFits !== weeklyFitted) setWeeklyFitted(weeklyFits)
  const weeklyReady = linkDismissal.loaded && latest.isSuccess && !latest.isFetching &&
    state.status === 'loaded' && !state.refreshing && (!visible('insights') || (insights.isSuccess && !insights.isFetching))
  const weeklyBlocked = latestState.status !== 'loaded' || !hasRealTransaction(latestState.data.transactions) ||
    !!(setup && setupChecklist(onboardingGoals, setup).steps.some(step => !setup[step])) ||
    (visible('balance-sheet') && !!portfolioLink) || (visible('insights') && !!insights.data?.insights.length)
  const confirmedWriter = profile.isSuccess && profile.data?.profile.demo === false && members.roleConfirmed &&
    (members.viewerRole === 'owner' || members.viewerRole === 'admin' || members.viewerRole === 'member')
  const showAnswer = canSetUp && !noAccounts && spendingPreview && household && !returning?.offeredAt && !waiting && !bankAlerts.banner && !bankAlerts.failed
  // What decides which parts stand on the page, and in what order. An empty Home and the setup
  // checklist read a few more answers than a Home with data and no checklist.
  const arranged = useFirstArrangement(!(
    query.isLoading || accounts.isLoading || access === 'checking' || dashboardLayout.isLoading || !bankAlerts.settled || !setupDismissal.loaded
    || bankKey.isLoading || bankLink.status === 'loading'
    || (noAccounts && (introGoals === undefined || portfolios.isLoading || budgets.isLoading || goals.isLoading || loans.isLoading || occurrences.isLoading))
    || (setup && (latest.isLoading || budgets.isLoading || portfolios.isLoading || goals.isLoading))
  ))
  const sections: HomeSections = {
    firstAnswer: showAnswer,
    weeklySummaryBlocked: reviewBlocked || !weeklyFits || !(reviewReady || (weeklyFitted && members.viewerRole !== null)),
    catchUp: returning?.offeredAt || (!spendingPreview && returning?.weekly) ? {
      visit: returning.visit,
      role: members.viewerRole,
      weekly: returning.weekly,
      promoted: returning.promoted,
      ready: reviewReady && (!returning.weekly || weeklyReady),
      blocked: reviewBlocked || (!!returning.weekly && weeklyReady && weeklyBlocked),
    } : undefined,
    history: historyState,
    freshness,
    setup: reviewPromoted ? null : setup,
    noAccounts: noAccounts && {
      ...noAccounts,
      enableBanking,
      simplefin,
      goals: onboardingGoals?.length ? onboardingGoals : introGoals,
      hasPortfolio: Boolean(portfolios.data?.portfolios.length),
      unvaluedPortfolioId: onlyPortfolio?.balance === 0 ? onlyPortfolio.portfolioKey : undefined,
      budget: budgetList.length > 0,
      savingsGoal: firstGoal ? mapGoalListItem(firstGoal) : undefined,
      pending: dashboardLayout.isLoading || introGoals === undefined || portfolios.isLoading || budgets.isLoading || goals.isLoading || bankKey.isLoading,
    },
    homeFocused: focused,
    measureChoices: accounts.isSuccess && instanceKnown && !dashboardLayout.isLoadError &&
      portfolios.isSuccess && budgets.isSuccess && goals.isSuccess && (!enableBanking || bankKey.isSuccess) &&
      !bankAlerts.failed && bankAlerts.settled && loans.isSuccess && !upcoming?.failed && !upcoming?.busy &&
      confirmedWriter,
    bankAlert: bankAlerts.banner,
    bankKeyWaiting: waiting,
    measureWaiting: confirmedWriter && instanceKnown && enableBanking && bankKey.isSuccess,
    month: monthRows,
    cashflow: sectionOf(cashflow, (data) => {
      const previous = cashflowComparison.data
      const comparable = data.completeness?.isComplete !== false && previous?.completeness?.isComplete !== false
      return {
        ...cashflowScale(data.cashflow),
        completeness: data.completeness,
        summary: savingsSummary(
          monthTotalsOf(data.cashflow.find((row) => isCurrentCashflowMonth(row.date, today))),
          comparable ? monthTotalsOf(previous?.cashflow[0]) : null,
          comparisonRange,
        ),
      }
    }),
    loans: loansState,
    creditCards: creditCardsState,
    latest: latestState,
    timeline: timelineState,
    upcoming,
    insights: insightsState,
    insight: insightState,
    accountMarks,
    portfolioMarks,
    portfolioLink,
  }

  const ratingPrompt = useRatingPrompt({
    loaded: !reviewPromoted && !waiting && state.status === 'loaded' && state.data.rows.length > 0 && accounts.data !== undefined && latest.data !== undefined,
    trouble: bankAlerts.banner !== null || (accounts.data?.accounts ?? []).some((account) => account.syncStatus?.staleness === 'error'),
    synced: hasBankSyncedTransaction(latest.data?.transactions),
  })

  return (
    <NetWorthScreen
      arranged={arranged}
      onDismissBankAlert={bankAlerts.dismiss}
      onDismissPortfolioLink={linkDismissal.dismiss}
      onLinkPortfolio={async (portfolioId, accountLink) => {
        try {
          await linkPortfolio.mutateAsync({ portfolioId, accountLink })
          return { status: 'saved' }
        } catch (error) {
          return { status: 'failed', ...classifyPortfolioLinkFailure(error) }
        }
      }}
      onDismissSetup={setupDismissal.dismiss}
      onChangeGoal={saveGoals}
      onLogout={signOut}
      onNavigate={(href) => router.push(href as Href)}
      onRefresh={async () => {
        const undated = [query.refetch(), accounts.refetch(), ...(noAccounts ? [goals.refetch(), portfolios.refetch()] : []), loans.refetch(), latest.refetch(), reviewSummary.refetch(), bankAlerts.refetch(), ...(hasCreditCard ? [creditCards.refetch()] : [])]
        if (refreshToday()) {
          // A new day: the dated windows load under their new keys and the effect above asks
          // history, budgets and insights again; refetching this render's queries would only
          // fetch yesterday's windows, so the spinner waits on the effect's refetches instead.
          const newDay = new Promise<unknown>((resolve) => { awaitNewDay.current = (refetched) => resolve(refetched) })
          await Promise.all([...undated, newDay])
          return
        }
        await Promise.all([
          ...undated,
          history.refetch(),
          budgets.refetch(),
          ...budgetMonths.map((monthQuery) => monthQuery.refetch()),
          cashflow.refetch(),
          cashflowComparison.refetch(),
          daily.refetch(),
          occurrences.refetch(),
          insight.refetch(),
          insights.refetch(),
        ])
      }}
      onTouch={ratingPrompt.onTouch}
      onRetryBudgets={() => void budgets.refetch()}
      onRetryCashflow={() => {
        void cashflow.refetch()
        void cashflowComparison.refetch()
      }}
      onRetryHistory={() => void history.refetch()}
      onRetryLatest={() => void latest.refetch()}
      onRetryTimeline={() => void daily.refetch()}
      onRetryLoans={() => void loans.refetch()}
      onRetryCreditCards={() => void creditCards.refetch()}
      onViewHistory={() => router.push('/net-worth/history' as unknown as Href)}
      layout={dashboardLayout.layout}
      onCustomize={() => router.push('/home/customize' as Href)}
      sections={sections}
      state={state}
      today={today}
      memberFilter={members.multiMember ? { model: members, value: memberFilter, onChange: setMemberChoice } : undefined}
    />
  )
}
