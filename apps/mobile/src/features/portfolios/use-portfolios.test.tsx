import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, renderHook, waitFor } from '@testing-library/react-native'
import type { ReactNode } from 'react'

import { ApiError } from '@/lib/api/errors'
import { refetchOnMountWhenInvalidated } from '@/lib/query/refetch-on-mount'
import { inTimeZone } from '@/test/time-zone'

import { createAggregateDividendIncomeEndpoint } from './portfolios-contract'
import { portfolioAnalyticsKey } from './query-keys'
import { usePortfolioDetail } from './use-portfolio-detail'
import { usePortfolioResource } from './use-portfolio-resource'
import { usePortfolios } from './use-portfolios'

const mockRead = jest.fn()
const mockWrite = jest.fn()
const mockBlockAccess = jest.fn()
jest.mock('@/components/providers/product-runtime-provider', () => ({
  useProductRuntime: () => ({ runtime: { epochId: 7, apiClient: { read: mockRead, write: mockWrite } }, blockAccess: mockBlockAccess }),
}))

const list = { portfolios: [] }
const aggregate = { portfolios: [], summary: { assetCount: 0, currency: 'EUR', lastUpdated: '2026-07-19T10:00:00.000Z', periodLabel: 'YTD', periodReturn: 0, portfolioCount: 0, realizedGains: 0, totalGainLoss: 0, totalGainLossPercent: 0, totalValue: 0, unrealizedGains: 0 } }
const metadata = { portfolio: { currencyKey: { code: 'EUR' }, name: 'Broker', portfolioKey: 3 } }
const individual = { quickStats: { bestPerformer: null, biggestPosition: null, holdingsCount: 0, worstPerformer: null }, summary: { ...aggregate.summary, portfolioCount: undefined } }
delete (individual.summary as { portfolioCount?: number }).portfolioCount
const holdings = { holdings: [] }

function setup() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>
  return { client, wrapper }
}

describe('portfolio query hooks', () => {
  inTimeZone('Europe/Madrid')
  beforeEach(() => { mockRead.mockReset(); mockWrite.mockReset(); mockBlockAccess.mockReset() })

  it('loads aggregate data with exactly two reads and no automatic refetch behavior', async () => {
    mockRead.mockImplementation((endpoint) => Promise.resolve(endpoint.path === '/v1/portfolio' ? list : aggregate))
    const { client, wrapper } = setup()
    const hook = await renderHook(() => usePortfolios(), { wrapper })
    await waitFor(() => expect(hook.result.current.data).toBeDefined())
    expect(mockRead).toHaveBeenCalledTimes(2)
    expect(mockRead.mock.calls.map(([endpoint]) => endpoint.path).sort()).toEqual(['/v1/portfolio', '/v1/portfolio/dashboard?period=YTD&include=feeConversion,periodReturns,completeness&timezone=Europe%2FMadrid'])
    for (const query of client.getQueryCache().getAll()) expect(query.options).toMatchObject({ refetchOnMount: refetchOnMountWhenInvalidated, refetchOnReconnect: false, refetchOnWindowFocus: false, staleTime: Infinity })
    await hook.rerender({})
    expect(mockRead).toHaveBeenCalledTimes(2)
    expect(mockWrite).not.toHaveBeenCalled()
    await hook.unmount()
    client.clear()
  })

  it('withholds the previous selection’s summary and dividends during a member change', async () => {
    mockRead.mockImplementation((endpoint) => {
      if (endpoint.path.includes('memberKeys=')) return new Promise(() => {})
      if (endpoint.path === '/v1/portfolio') return Promise.resolve(list)
      return Promise.resolve(aggregate)
    })
    const { client, wrapper } = setup()
    const hook = await renderHook(({ member }: { member?: string }) => ({
      summary: usePortfolios('YTD', member),
      dividends: usePortfolioResource(
        (epoch) => portfolioAnalyticsKey(epoch, 'dividends', member),
        () => createAggregateDividendIncomeEndpoint(member),
      ),
    }), { wrapper, initialProps: {} })
    await waitFor(() => {
      expect(hook.result.current.summary.data).toBeDefined()
      expect(hook.result.current.dividends.state.status).toBe('loaded')
    })
    await hook.rerender({ member: '12' })
    expect(hook.result.current.summary.data).toBeUndefined()
    expect(hook.result.current.summary.isInitialLoading).toBe(true)
    expect(hook.result.current.dividends.state).toEqual({ status: 'loading' })
    await hook.unmount()
    client.clear()
  })

  it('keeps a portfolio on screen while its next period loads, and never shows it as another portfolio', async () => {
    mockRead.mockImplementation((endpoint) => {
      if (endpoint.path.includes('period=1M') || endpoint.path.startsWith('/v1/portfolio/4/dashboard')) return new Promise(() => {})
      return Promise.resolve(endpoint.path.includes('/dashboard') ? individual : endpoint.path.endsWith('/holdings?timezone=Europe%2FMadrid') ? holdings : metadata)
    })
    const { client, wrapper } = setup()
    const hook = await renderHook(({ id, period }: { id: number; period: 'YTD' | '1M' }) => usePortfolioDetail(id, period), { wrapper, initialProps: { id: 3, period: 'YTD' } })
    await waitFor(() => expect(hook.result.current.data).toBeDefined())
    await hook.rerender({ id: 3, period: '1M' })
    expect(hook.result.current.data).toBeDefined()
    expect(hook.result.current.isRefreshing).toBe(true)
    await hook.rerender({ id: 4, period: 'YTD' })
    await waitFor(() => expect(mockRead.mock.calls.some(([endpoint]) => endpoint.path.startsWith('/v1/portfolio/4/dashboard'))).toBe(true))
    expect(hook.result.current.data).toBeUndefined()
    await hook.unmount()
    client.clear()
  })

  it('loads metadata before the two market-data detail reads and manual refresh makes three reads', async () => {
    let releaseMetadata!: () => void
    const metadataReady = new Promise<void>((resolve) => { releaseMetadata = resolve })
    mockRead.mockImplementation((endpoint) => endpoint.path.endsWith('/portfolio/3')
      ? metadataReady.then(() => metadata)
      : Promise.resolve(endpoint.path.endsWith('/dashboard?period=YTD&include=feeConversion,periodReturns,completeness&timezone=Europe%2FMadrid') ? individual : holdings))
    const { client, wrapper } = setup()
    const hook = await renderHook(() => usePortfolioDetail(3), { wrapper })
    expect(mockRead).toHaveBeenCalledTimes(1)
    expect(mockRead.mock.calls[0]?.[0].path).toBe('/v1/portfolio/3')
    releaseMetadata()
    await waitFor(() => expect(hook.result.current.data).toBeDefined())
    expect(mockRead).toHaveBeenCalledTimes(3)
    await act(async () => { await hook.result.current.refetch() })
    expect(mockRead).toHaveBeenCalledTimes(6)
    expect(mockWrite).not.toHaveBeenCalled()
    await hook.unmount()
    client.clear()
  })

  it('retries metadata and fetches gated dashboard and holdings after the initial metadata failure', async () => {
    mockRead.mockImplementationOnce(() => Promise.reject(new Error('metadata unavailable')))
    mockRead.mockImplementation((endpoint) => Promise.resolve(
      endpoint.path.endsWith('/dashboard?period=YTD&include=feeConversion,periodReturns,completeness&timezone=Europe%2FMadrid') ? individual : endpoint.path.endsWith('/holdings?timezone=Europe%2FMadrid') ? holdings : metadata,
    ))
    const { client, wrapper } = setup()
    const hook = await renderHook(() => usePortfolioDetail(3), { wrapper })
    await waitFor(() => expect(hook.result.current.error).toBeTruthy())
    await act(async () => { await hook.result.current.refetch() })
    await waitFor(() => expect(hook.result.current.data).toBeDefined())
    expect(mockRead).toHaveBeenCalledTimes(4)
    await hook.unmount()
    client.clear()
  })

  it('still loads both dashboards from a server that refuses completeness, asking again without it', async () => {
    // Servers before `completeness` answered an include name they did not know with a 400.
    mockRead.mockImplementation((endpoint) => {
      if (endpoint.path.includes('completeness')) return Promise.reject(new ApiError('http', 400))
      if (endpoint.path === '/v1/portfolio') return Promise.resolve(list)
      if (endpoint.path === '/v1/portfolio/3') return Promise.resolve(metadata)
      return Promise.resolve(endpoint.path.startsWith('/v1/portfolio/dashboard') ? aggregate : endpoint.path.includes('/holdings') ? holdings : individual)
    })
    const { client, wrapper } = setup()

    const overview = await renderHook(() => usePortfolios(), { wrapper })
    await waitFor(() => expect(overview.result.current.data).toBeDefined())
    const detail = await renderHook(() => usePortfolioDetail(3), { wrapper })
    await waitFor(() => expect(detail.result.current.data).toBeDefined())

    const dashboardPaths = mockRead.mock.calls.map(([endpoint]) => endpoint.path as string).filter((path) => path.includes('/dashboard'))
    expect(dashboardPaths).toEqual([
      '/v1/portfolio/dashboard?period=YTD&include=feeConversion,periodReturns,completeness&timezone=Europe%2FMadrid',
      '/v1/portfolio/dashboard?period=YTD&include=feeConversion,periodReturns&timezone=Europe%2FMadrid',
      '/v1/portfolio/3/dashboard?period=YTD&include=feeConversion,periodReturns,completeness&timezone=Europe%2FMadrid',
      '/v1/portfolio/3/dashboard?period=YTD&include=feeConversion,periodReturns&timezone=Europe%2FMadrid',
    ])
    await overview.unmount()
    await detail.unmount()
    client.clear()
  })

  it('does not ask again after any other failure', async () => {
    mockRead.mockImplementation((endpoint) => (endpoint.path === '/v1/portfolio' ? Promise.resolve(list) : Promise.reject(new ApiError('http', 500))))
    const { client, wrapper } = setup()

    const overview = await renderHook(() => usePortfolios(), { wrapper })
    await waitFor(() => expect(overview.result.current.error).not.toBeNull())

    expect(mockRead.mock.calls.filter(([endpoint]) => endpoint.path.includes('/dashboard'))).toHaveLength(1)
    await overview.unmount()
    client.clear()
  })

  it('does not issue detail requests for an invalid id', async () => {
    const { client, wrapper } = setup()
    const hook = await renderHook(() => usePortfolioDetail(null), { wrapper })
    expect(hook.result.current.isInvalidId).toBe(true)
    expect(mockRead).not.toHaveBeenCalled()
    await hook.unmount()
    client.clear()
  })
})
