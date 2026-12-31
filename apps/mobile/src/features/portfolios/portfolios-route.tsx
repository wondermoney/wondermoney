import { type Href, useRouter } from 'expo-router'
import { useState } from 'react'

import { useProductRuntime } from '@/components/providers/product-runtime-provider'
import { effectiveMemberFilter, type MemberFilter, memberKeysParam } from '@/features/household/member-attribution'
import { useHouseholdWriteAccess } from '@/features/household/use-write-access'
import { useHouseholdMembers } from '@/features/household/use-household-members'

import { mapPortfolioDividendIncome } from './portfolio-activity-view-model'
import type { PortfolioPerformanceState } from './portfolio-performance-chart'
import { mapPortfolioPerformance } from './portfolio-performance-view-model'
import { type PortfolioOverviewSections, PortfoliosScreen, type PortfoliosViewState } from './portfolios-screen'
import {
  createAggregateDividendIncomeEndpoint,
  createAggregatePortfolioHoldingsEndpoint,
  createPortfolioAllocationAggregateEndpoint,
  createPortfolioCalendarEndpoint,
  createPortfolioMetricsEndpoint,
  portfolioFromDate,
  createPortfolioPerformanceEndpoint,
  type PortfolioPerformancePeriod,
} from './portfolios-contract'
import { mapHoldings, mapPortfolioOverview } from './portfolios-view-model'
import { aggregatePortfolioHoldingsKey, portfolioAnalyticsKey, portfolioCalendarKey, portfolioMetricsKey, portfolioPerformanceKey } from './query-keys'
import { type PortfolioResourceState, usePortfolioResource } from './use-portfolio-resource'
import { usePortfolios } from './use-portfolios'
import { useDividendsAvailable } from './use-dividends-available'
import { useRealizedGains } from './use-realized-gains'

function mapState<T, U>(state: PortfolioResourceState<T>, map: (data: T) => U): PortfolioResourceState<U> {
  return state.status === 'loaded' ? { status: 'loaded', data: map(state.data) } : state
}

export function PortfoliosRoute() {
  const [period, setPeriod] = useState<PortfolioPerformancePeriod>('YTD')
  // One member filter for the whole tab (households of more than one), held like the budgets
  // list's: the summary, the portfolios and every section keep the portfolios the chosen member
  // owns, a former member's under Shared. The portfolio list stays the household's.
  const members = useHouseholdMembers()
  const [memberChoice, setMemberChoice] = useState<MemberFilter>(null)
  const memberFilter = effectiveMemberFilter(memberChoice, members)
  const member = memberKeysParam(memberFilter)
  const query = usePortfolios(period, member)
  const { signOut } = useProductRuntime()
  const router = useRouter()
  const canWrite = useHouseholdWriteAccess().access === 'allowed'
  const dividendsAvailable = useDividendsAvailable()
  const hasPortfolios = (query.data?.portfolios.portfolios.length ?? 0) > 0

  // The sections web loads alongside the summary. Each loads, fails and retries on its own.
  const metrics = usePortfolioResource((epoch) => portfolioMetricsKey(epoch, period, member), () => createPortfolioMetricsEndpoint(member, portfolioFromDate(period)), hasPortfolios)
  const performance = usePortfolioResource((epoch) => portfolioPerformanceKey(epoch, 'aggregate', period, member), () => createPortfolioPerformanceEndpoint(null, period, member), hasPortfolios)
  const allocation = usePortfolioResource((epoch) => portfolioAnalyticsKey(epoch, 'allocation', member), () => createPortfolioAllocationAggregateEndpoint(member), hasPortfolios)
  const dividends = usePortfolioResource((epoch) => portfolioAnalyticsKey(epoch, 'dividends', member), () => createAggregateDividendIncomeEndpoint(member), hasPortfolios)
  const holdings = usePortfolioResource((epoch) => aggregatePortfolioHoldingsKey(epoch, member), () => createAggregatePortfolioHoldingsEndpoint(member), hasPortfolios)
  const calendar = usePortfolioResource((epoch) => portfolioCalendarKey(epoch, member), () => createPortfolioCalendarEndpoint(member), hasPortfolios && dividendsAvailable)
  const gains = useRealizedGains(null, { enabled: hasPortfolios, member })

  let state: PortfoliosViewState
  if (query.isAccessTransition) state = { status: 'access-transition' }
  else if (query.isInitialLoading) state = { status: 'loading' }
  else if (query.data) {
    const data = mapPortfolioOverview(query.data.portfolios, query.data.dashboard, member !== undefined)
    state = query.isRefreshFailure ? { status: 'refresh-error', data, refreshing: query.isRefreshing } : { status: 'loaded', data, refreshing: query.isRefreshing }
  } else if (query.isInvalidResponse) state = { status: 'invalid-response' }
  else state = { status: 'error' }

  const currency = query.data?.dashboard.summary.currency ?? null
  const performanceState: PortfolioPerformanceState = performance.state.status === 'loaded'
    ? { status: 'loaded', data: mapPortfolioPerformance(performance.state.data) }
    : performance.state
  const sections: PortfolioOverviewSections = {
    metrics: metrics.state,
    performance: performanceState,
    allocation: allocation.state,
    dividends: mapState(dividends.state, (data) => mapPortfolioDividendIncome(data, currency)),
    holdings: mapState(holdings.state, mapHoldings),
    calendar: calendar.state,
    dividendsAvailable,
    onRetryCalendar: () => { void calendar.refetch() },
    gains: gains.model,
  }

  const refresh = async () => {
    await Promise.all([query.refetch(), metrics.refetch(), performance.refetch(), allocation.refetch(), dividends.refetch(), holdings.refetch(), gains.refetch(), ...(dividendsAvailable ? [calendar.refetch()] : [])])
  }

  return (
    <PortfoliosScreen
      state={state}
      sections={sections}
      period={period}
      onSelectPeriod={setPeriod}
      onCreatePortfolio={canWrite ? () => router.push('/portfolio/create') : undefined}
      onAddTransaction={canWrite ? (portfolioId) => router.push(`/portfolio/${portfolioId}/transaction-create` as Href) : undefined}
      onOpenHolding={(holding) => { if (holding.portfolioId) router.push(`/portfolio/${holding.portfolioId}/holding/${holding.id}` as Href) }}
      onRefresh={refresh}
      onLogout={signOut}
      memberFilter={members.multiMember ? { model: members, value: memberFilter, onChange: setMemberChoice } : undefined}
      onSelectPortfolio={(portfolioId) => router.push({ pathname: '/portfolio/[portfolioId]', params: { portfolioId: String(portfolioId) } } as unknown as Href)}
    />
  )
}
