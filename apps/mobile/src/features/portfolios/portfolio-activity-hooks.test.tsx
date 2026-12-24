import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, renderHook, waitFor } from '@testing-library/react-native'
import type { ReactNode } from 'react'

import { ApiError } from '@/lib/api/errors'
import { refetchOnMountWhenInvalidated } from '@/lib/query/refetch-on-mount'

import { usePortfolioActivity } from './use-portfolio-activity'
import { usePortfolioAnalytics } from './use-portfolio-analytics'

const mockRead = jest.fn()
const mockBlockAccess = jest.fn()
jest.mock('@/components/providers/product-runtime-provider', () => ({
  useProductRuntime: () => ({ runtime: { epochId: 12, apiClient: { read: mockRead } }, blockAccess: mockBlockAccess }),
}))

function setup() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return { client, wrapper: ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider> }
}

const activity = { transactions: [], total: 0 }
const allocation = { byType: [], byAssetClass: [], unclassifiedHoldings: [] }
const dividends = { byAsset: [], totalDividends: 0 }
const metrics = { metrics: { annualYield: null, assetAllocation: {}, currentValue: 0, maxDrawdown: null, readiness: { allocation: { status: 'ready' }, holdings: { status: 'ready' }, performance: { status: 'empty' }, riskMetrics: { status: 'insufficient_history' } }, riskLevel: null, sharpeRatio: null, totalReturn: 0, volatility: null } }

describe('portfolio activity and analytics queries', () => {
  beforeEach(() => { mockRead.mockReset(); mockBlockAccess.mockReset() })

  it('makes one route-driven activity request and disables all automatic refetch behavior', async () => {
    mockRead.mockResolvedValue(activity)
    const { client, wrapper } = setup()
    const hook = await renderHook(() => usePortfolioActivity('aggregate', {}), { wrapper })
    await waitFor(() => expect(hook.result.current.data).toEqual(activity))
    expect(mockRead).toHaveBeenCalledTimes(1)
    expect(mockRead.mock.calls[0]?.[0].path).toBe('/v1/portfolio/transactions?limit=50')
    expect(client.getQueryCache().getAll()[0]?.options).toMatchObject({ retry: false, refetchInterval: false, refetchOnMount: refetchOnMountWhenInvalidated, refetchOnReconnect: false, refetchOnWindowFocus: false, staleTime: Infinity })
    await act(async () => { hook.rerender({}) })
    expect(mockRead).toHaveBeenCalledTimes(1)
    await hook.unmount(); client.clear()
  })

  it('pages with the API cursor, keeping every loaded row, the first page total and the ticker', async () => {
    const row = (transactionKey: number) => ({ transactionKey, transactionDate: '2026-07-20T00:00:00.000Z', financialAssetKey: { financialAssetKey: 8, name: 'Apple', symbol: 'AAPL' } })
    mockRead
      .mockResolvedValueOnce({ transactions: [row(3), row(2)], nextCursor: '1784505600000_2', total: 3 })
      .mockResolvedValueOnce({ transactions: [row(1)], nextCursor: null, total: null })
    const { client, wrapper } = setup()
    const hook = await renderHook(() => usePortfolioActivity(3, {}, { ticker: 'AAPL' }), { wrapper })
    await waitFor(() => expect(hook.result.current.data?.transactions).toHaveLength(2))
    expect(hook.result.current).toMatchObject({ hasMore: true, data: { total: 3 } })

    await act(async () => { await hook.result.current.loadMore() })

    await waitFor(() => expect(hook.result.current.data?.transactions.map((item) => ('transactionKey' in item ? item.transactionKey : null))).toEqual([3, 2, 1]))
    expect(hook.result.current).toMatchObject({ hasMore: false, data: { total: 3 } })
    expect(mockRead.mock.calls.map(([endpoint]) => endpoint.path)).toEqual([
      '/v1/portfolio/3/transactions?limit=50&ticker=AAPL',
      '/v1/portfolio/3/transactions?limit=50&ticker=AAPL&cursor=1784505600000_2',
    ])
    await hook.unmount(); client.clear()
  })

  it('preserves asset choices and sends type, asset ID and portfolio filters through every page and cache key', async () => {
    const assets = [{ financialAssetKey: 8, symbol: 'SAME', exchange: 'XNAS' }, { financialAssetKey: 9, symbol: 'SAME', exchange: 'XLON' }];
    mockRead.mockResolvedValueOnce({ transactions: [], total: 3, nextCursor: '1784505600000_2', assets })
      .mockResolvedValueOnce({ transactions: [], total: null, nextCursor: null })
      .mockResolvedValueOnce({ transactions: [], total: 1, nextCursor: null, assets });
    const { client, wrapper } = setup();
    const hook = await renderHook(({ assetId }: { assetId: number }) => usePortfolioActivity('aggregate', {}, { assetId, type: 'OFFER', portfolio: 7 }), { wrapper, initialProps: { assetId: 8 } });
    await waitFor(() => expect(hook.result.current.data?.total).toBe(3));
    expect(hook.result.current.data?.assets).toEqual(assets);
    await act(async () => { await hook.result.current.loadMore() });
    expect(hook.result.current.data?.assets).toEqual(assets);
    await act(async () => { hook.rerender({ assetId: 9 }) });
    await waitFor(() => expect(hook.result.current.data?.total).toBe(1));
    expect(mockRead.mock.calls.map(([endpoint]) => endpoint.path)).toEqual([
      '/v1/portfolio/transactions?limit=50&assetId=8&type=OFFER&portfolio=7',
      '/v1/portfolio/transactions?limit=50&assetId=8&type=OFFER&portfolio=7&cursor=1784505600000_2',
      '/v1/portfolio/transactions?limit=50&assetId=9&type=OFFER&portfolio=7',
    ]);
    await hook.unmount(); client.clear();
  });

  it.each(['network', 'invalid-response'] as const)('keeps the loaded rows when the next page fails with %s', async (code) => {
    mockRead
      .mockResolvedValueOnce({ transactions: [], nextCursor: '1784505600000_2', total: 3 })
      .mockRejectedValueOnce(new ApiError(code))
    const { client, wrapper } = setup()
    const hook = await renderHook(() => usePortfolioActivity('aggregate', {}), { wrapper })
    await waitFor(() => expect(hook.result.current.hasMore).toBe(true))

    await act(async () => { await hook.result.current.loadMore() })

    await waitFor(() => expect(hook.result.current.isLoadMoreError).toBe(true))
    expect(hook.result.current.isRefreshFailure).toBe(false)
    expect(hook.result.current.data).toEqual({ transactions: [], total: 3 })
    await hook.unmount(); client.clear()
  })

  it('reports 429 without cache and retains cached activity after a manual refresh 429', async () => {
    mockRead.mockRejectedValueOnce(new ApiError('http', 429))
    const initial = setup()
    const noCache = await renderHook(() => usePortfolioActivity(3, {}), { wrapper: initial.wrapper })
    await waitFor(() => expect(noCache.result.current.isRateLimited).toBe(true))
    expect(noCache.result.current.data).toBeUndefined()
    await noCache.unmount(); initial.client.clear()

    mockRead.mockReset().mockResolvedValueOnce(activity).mockRejectedValueOnce(new ApiError('http', 429))
    const cachedSetup = setup()
    const cached = await renderHook(() => usePortfolioActivity(3, {}), { wrapper: cachedSetup.wrapper })
    await waitFor(() => expect(cached.result.current.data).toEqual(activity))
    await act(async () => { await cached.result.current.refetch() })
    expect(cached.result.current.data).toEqual(activity)
    await waitFor(() => expect(cached.result.current.isRateLimited).toBe(true))
    expect(cached.result.current.isRefreshFailure).toBe(true)
    await cached.unmount(); cachedSetup.client.clear()
  })

  it('blocks access once when rerendering with the same access error', async () => {
    const error = new ApiError('mfa-required')
    mockRead.mockRejectedValue(error)
    const { client, wrapper } = setup()
    const hook = await renderHook(() => usePortfolioActivity(3, {}), { wrapper })
    await waitFor(() => expect(mockBlockAccess).toHaveBeenCalledWith('mfa-required'))
    await act(async () => { hook.rerender({}) })
    await act(async () => { hook.rerender({}) })
    expect(mockBlockAccess).toHaveBeenCalledTimes(1)
    await hook.unmount(); client.clear()
  })

  it('keeps analytics dormant until enabled, then makes exactly the three approved reads', async () => {
    mockRead.mockImplementation((endpoint) => Promise.resolve(endpoint.path.endsWith('/allocation') ? allocation : endpoint.path.endsWith('/dividend-income') ? dividends : metrics))
    const { client, wrapper } = setup()
    const hook = await renderHook((props: { enabled: boolean }) => usePortfolioAnalytics(props.enabled), { initialProps: { enabled: false }, wrapper })
    expect(mockRead).not.toHaveBeenCalled()
    await act(async () => { hook.rerender({ enabled: true }) })
    await waitFor(() => expect(hook.result.current.data).toBeDefined())
    expect(mockRead.mock.calls.map(([endpoint]) => endpoint.path).sort()).toEqual(['/v1/portfolio/allocation', '/v1/portfolio/dividend-income', '/v1/portfolio/metrics'])
    await act(async () => { hook.rerender({ enabled: true }) })
    expect(mockRead).toHaveBeenCalledTimes(3)
    for (const query of client.getQueryCache().getAll()) expect(query.options).toMatchObject({ retry: false, refetchOnMount: refetchOnMountWhenInvalidated, refetchOnReconnect: false, refetchOnWindowFocus: false, staleTime: Infinity })
    await hook.unmount(); client.clear()
  })

  it('retains complete analytics cache and exposes 429 after manual retry', async () => {
    mockRead.mockImplementation((endpoint) => Promise.resolve(endpoint.path.endsWith('/allocation') ? allocation : endpoint.path.endsWith('/dividend-income') ? dividends : metrics))
    const analyticsSetup = setup()
    const { wrapper } = analyticsSetup
    const hook = await renderHook(() => usePortfolioAnalytics(true), { wrapper })
    await waitFor(() => expect(hook.result.current.data).toBeDefined())
    mockRead.mockImplementation((endpoint) => endpoint.path.endsWith('/allocation') ? Promise.reject(new ApiError('http', 429)) : Promise.resolve(endpoint.path.endsWith('/dividend-income') ? dividends : metrics))
    await act(async () => { await hook.result.current.refetch() })
    expect(hook.result.current.data).toBeDefined()
    await waitFor(() => expect(hook.result.current.isRateLimited).toBe(true))
    expect(hook.result.current.isRefreshFailure).toBe(true)
    await hook.unmount(); analyticsSetup.client.clear()
  })

  it('reports an initial analytics 429 without partial data or retries', async () => {
    mockRead.mockImplementation((endpoint) => endpoint.path.endsWith('/allocation') ? Promise.reject(new ApiError('http', 429)) : Promise.resolve(endpoint.path.endsWith('/dividend-income') ? dividends : metrics))
    const analyticsSetup = setup()
    const hook = await renderHook(() => usePortfolioAnalytics(true), { wrapper: analyticsSetup.wrapper })
    await waitFor(() => expect(hook.result.current.isRateLimited).toBe(true))
    expect(hook.result.current.data).toBeUndefined()
    expect(mockRead).toHaveBeenCalledTimes(3)
    await hook.unmount(); analyticsSetup.client.clear()
  })
})
