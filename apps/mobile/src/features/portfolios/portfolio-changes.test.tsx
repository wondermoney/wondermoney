import { type QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, renderHook, waitFor } from '@testing-library/react-native'
import type { ReactNode } from 'react'

import { useHomePortfolios } from '@/features/net-worth/use-home-data'
import { createQueryClient } from '@/lib/query/query-client'

import { useCreatePortfolioTransaction } from './use-create-portfolio-transaction'
import { useDeletePortfolio } from './use-delete-portfolio'
import { useDeletePortfolioTransaction } from './use-delete-portfolio-transaction'
import { useHoldingTotals } from './use-holding-totals'
import { usePortfolioActivity } from './use-portfolio-activity'
import { usePortfolioAnalytics } from './use-portfolio-analytics'
import { usePortfolioCurrencies } from './use-portfolio-currencies'
import { usePortfolioDetail } from './use-portfolio-detail'
import { usePortfolioDividendIncome } from './use-portfolio-dividend-income'
import { usePortfolioPerformance } from './use-portfolio-performance'
import { usePortfolios } from './use-portfolios'
import { useRealizedGains } from './use-realized-gains'

/**
 * A server that counts what is read: a portfolio screen left before a trade and opened again after
 * it must ask again, and must not when nothing changed.
 */
const mockRead = jest.fn(async (_endpoint: { path: string }): Promise<unknown> => ({ transactions: [], nextCursor: null, byYear: [] }))
const mockWrite = jest.fn(async (_endpoint: unknown, options: { commit: (value: unknown) => void }): Promise<unknown> => {
  options.commit(undefined)
  return undefined
})
const mockRuntime = { epochId: 7, apiClient: { read: mockRead, write: mockWrite } }
jest.mock('@/components/providers/product-runtime-provider', () => ({ useProductRuntime: () => ({ runtime: mockRuntime, blockAccess: jest.fn() }) }))
jest.mock('@/lib/telemetry/error-reporting', () => ({ captureError: jest.fn() }))

/** Each screen's own reads, as its hook makes them. */
const screens: Record<string, () => unknown> = {
  'the portfolios list': function useList() { return usePortfolios() },
  "Home's portfolios": useHomePortfolios,
  'a portfolio': function useOne() { return usePortfolioDetail(3) },
  'its activity': function useActivity() { return usePortfolioActivity(3, {}) },
  'its performance': function usePerformance() { return usePortfolioPerformance(3, 'YTD') },
  'its dividends': function useDividends() { return usePortfolioDividendIncome(3) },
  'its sales': function useSales() { return useRealizedGains(3, { enabled: true }) },
  'a holding': function useHolding() { return useHoldingTotals(3, 8) },
  'the allocation': function useAllocation() { return usePortfolioAnalytics(true) },
}

const trade = { assetSymbol: 'VWCE', financialTransactionTypeId: 1, notes: '', quantity: '2', settlementCurrencyId: 2, transactionDate: '2026-01-05', unitPrice: '100' }
const useChanges = () => ({ add: useCreatePortfolioTransaction(3), removeTrade: useDeletePortfolioTransaction(), removePortfolio: useDeletePortfolio() })
const changes: [string, (writes: ReturnType<typeof useChanges>) => Promise<unknown>][] = [
  ['adding a trade', ({ add }) => add.mutateAsync(trade)],
  ['deleting a trade', ({ removeTrade }) => removeTrade.mutateAsync({ portfolioId: 3, transactionId: 9 })],
  ['deleting another portfolio', ({ removePortfolio }) => removePortfolio.mutateAsync(4)],
]

let client: QueryClient
const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>
const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) })

/** Opens a screen, lets it load, leaves it, and says which paths it read. */
async function visit(useScreen: () => unknown): Promise<string[]> {
  mockRead.mockClear()
  const view = await renderHook(useScreen, { wrapper })
  await settle()
  await waitFor(() => expect(client.isFetching()).toBe(0))
  await view.unmount()
  return mockRead.mock.calls.map(([endpoint]) => endpoint.path).sort()
}

describe('a portfolio screen opened again', () => {
  beforeEach(() => { client = createQueryClient() })
  afterEach(() => { client.clear() })

  it.each(changes.flatMap(([name, change]) => Object.keys(screens).map((screen) => [screen, name, change] as const)))('%s is read again after %s', async (screen, _name, change) => {
    const first = await visit(screens[screen]!)
    expect(first.length).toBeGreaterThan(0)
    const writes = await renderHook(useChanges, { wrapper })
    await act(async () => { await change(writes.result.current) })
    await writes.unmount()

    expect(await visit(screens[screen]!)).toEqual(first)
  })

  it.each(Object.keys(screens))('%s is not read again with nothing changed', async (screen) => {
    await visit(screens[screen]!)
    expect(await visit(screens[screen]!)).toEqual([])
  })

  it('the currency list is not read again after a trade, which cannot change it', async () => {
    await visit(usePortfolioCurrencies)
    const writes = await renderHook(useChanges, { wrapper })
    await act(async () => { await writes.result.current.add.mutateAsync(trade) })
    await writes.unmount()
    expect(await visit(usePortfolioCurrencies)).toEqual([])
  })
})
