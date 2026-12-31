import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import { Text } from 'react-native'
import { act, renderRouter, screen, waitFor } from 'expo-router/testing-library'

import MarketsPage from '@/app/(app)/markets/index'
import ScreenerPage from '@/app/(app)/markets/screener'
import SymbolPage from '@/app/(app)/markets/[symbol]'
import WatchlistPage from '@/app/(app)/markets/watchlist'
import { fetchInstance } from '@/lib/server/server-connection'

jest.mock('./markets-search-route', () => ({ MarketsSearchRoute: () => <MockPage name="explorer" /> }))
jest.mock('./screener-route', () => ({ ScreenerRoute: () => <MockPage name="screener" /> }))
jest.mock('./watchlist-route', () => ({ WatchlistRoute: () => <MockPage name="watchlist" /> }))
jest.mock('./asset-detail-route', () => ({ AssetDetailRoute: () => <MockPage name="symbol" /> }))
jest.mock('@/components/providers/server-switch-provider', () => ({ useServerSwitch: () => ({ apiBaseUrl: 'https://money.example.com' }) }))
jest.mock('@/lib/server/server-connection', () => ({
  ...jest.requireActual<typeof import('@/lib/server/server-connection')>('@/lib/server/server-connection'),
  fetchInstance: jest.fn(),
}))

const MockPage = ({ name }: { name: string }) => <Text>{name}</Text>

async function open(initialUrl: string) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const withClient = (Page: () => ReactNode) => function Screen() {
    return <QueryClientProvider client={client}><Page /></QueryClientProvider>
  }
  return renderRouter({
    more: () => <Text>more</Text>,
    'markets/index': withClient(MarketsPage),
    'markets/screener': withClient(ScreenerPage),
    'markets/watchlist': withClient(WatchlistPage),
    'markets/[symbol]': withClient(SymbolPage),
  }, { initialUrl })
}

const instance = (marketData: boolean) => ({ status: 'ok', instance: { features: { marketData } } }) as Awaited<ReturnType<typeof fetchInstance>>
const PAGES = [['/markets', 'explorer'], ['/markets/screener', 'screener'], ['/markets/watchlist', 'watchlist'], ['/markets/AAPL.US', 'symbol']] as const

describe('MarketDataGate', () => {
  it.each(PAGES)('sends a link to %s to More on a server without market data', async (url, page) => {
    jest.mocked(fetchInstance).mockResolvedValue(instance(false))
    const router = await open(url)
    await waitFor(() => expect(router.getPathname()).toBe('/more'))
    expect(screen.queryByText(page)).toBeNull()
  })

  it.each(PAGES)('opens %s on a server with it', async (url, page) => {
    jest.mocked(fetchInstance).mockResolvedValue(instance(true))
    const router = await open(url)
    await act(async () => { await Promise.resolve() })
    expect(screen.getByText(page)).toBeOnTheScreen()
    expect(router.getPathname()).toBe(url)
  })

  it('keeps the page while the server has not said', async () => {
    jest.mocked(fetchInstance).mockResolvedValue({ status: 'unreachable' })
    const router = await open('/markets')
    await act(async () => { await Promise.resolve() })
    expect(screen.getByText('explorer')).toBeOnTheScreen()
    expect(router.getPathname()).toBe('/markets')
  })
})
