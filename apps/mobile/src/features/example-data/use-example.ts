import { QueryCache, QueryClient, useQuery } from '@tanstack/react-query'
import { createContext, useContext } from 'react'
import { z } from 'zod'

import { budgetsEndpoint } from '@/features/budgets/budgets-contract'
import { netWorthEndpoint } from '@/features/net-worth/net-worth-contract'
import { aggregatePortfolioHoldingsEndpoint, createAggregatePortfolioDashboardEndpoint } from '@/features/portfolios/portfolios-contract'
import { createNetWorthHistoryReportEndpoint } from '@/features/reports/reports-contract'
import { createAggregateTransactionsEndpoint } from '@/features/transactions/transactions-contract'
import { ApiError } from '@/lib/api/errors'
import { readEndpoint, type ReadEndpoint } from '@/lib/api/runtime-schema'
import { localCalendarDay, localDayRange, onDeviceCalendar } from '@/lib/dates/transaction-date'

import type { ExampleReader } from './example-reader'

/** The API's answers for "there is no example for you": signed out, refused, or gone. */
const CLOSED = new Set([401, 403, 404])

const isClosed = (error: unknown) => error instanceof ApiError && error.status !== undefined && CLOSED.has(error.status)

/**
 * The example's own query cache, made for one visit and dropped with it. The app's cache holds the
 * person's household, so the two never share one. In memory only, as the app's is. `onClosed` is
 * called when the API no longer lets the person look, which is once their household has an account.
 */
export function createExampleQueryClient({ onClosed, onMfaRequired }: { onClosed: () => void; onMfaRequired: () => void }): QueryClient {
  return new QueryClient({
    defaultOptions: { queries: { gcTime: Infinity, refetchOnReconnect: false, refetchOnWindowFocus: false, retry: false, staleTime: Infinity } },
    queryCache: new QueryCache({
      onError: (error) => {
        if (error instanceof ApiError && error.code === 'mfa-required') onMfaRequired()
        else if (isClosed(error)) onClosed()
      },
    }),
  })
}

/** The reader of the visit on screen; there is none outside one. */
export const ExampleReaderContext = createContext<ExampleReader | null>(null)

function useExampleQuery<Value>(name: string, endpoint: () => ReadEndpoint<Value>) {
  const reader = useContext(ExampleReaderContext)
  if (!reader) throw new Error('The example data is read only inside a visit to it')
  return useQuery({ queryKey: ['example', name], queryFn: () => reader.read(endpoint()) })
}

/** The reader puts it under `/v1/example/`, whose root names the household. */
const householdEndpoint = readEndpoint({ method: 'GET', path: '/v1/', schema: z.object({ household: z.object({ name: z.string() }) }) })

export const useExampleHousehold = () => useExampleQuery('household', () => householdEndpoint)

export const useExampleNetWorth = () => useExampleQuery('net-worth', () => onDeviceCalendar(netWorthEndpoint))

const daysAgo = (days: number, today = new Date()) => new Date(today.getFullYear(), today.getMonth(), today.getDate() - days)

/** The last twelve months, as Home's chart shows them. */
export const useExampleNetWorthHistory = () => useExampleQuery('net-worth-history', () => {
  const today = new Date()
  const from = new Date(today.getFullYear(), today.getMonth() - 12, 1)
  return onDeviceCalendar(createNetWorthHistoryReportEndpoint(localDayRange(localCalendarDay(from), localCalendarDay(today))))
})

export const EXAMPLE_TRANSACTION_DAYS = 30

export const useExampleTransactions = () => useExampleQuery('transactions', () => (
  createAggregateTransactionsEndpoint(localDayRange(localCalendarDay(daysAgo(EXAMPLE_TRANSACTION_DAYS - 1)), localCalendarDay(new Date())))
))

export const useExampleBudgets = () => useExampleQuery('budgets', () => budgetsEndpoint)

export const useExamplePortfolio = () => useExampleQuery('portfolio', () => createAggregatePortfolioDashboardEndpoint('YTD'))

export const useExampleHoldings = () => useExampleQuery('holdings', () => aggregatePortfolioHoldingsEndpoint)
