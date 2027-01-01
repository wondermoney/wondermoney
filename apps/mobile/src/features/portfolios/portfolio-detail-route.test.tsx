import { render } from '@testing-library/react-native'

import { PortfolioDetailRoute } from './portfolio-detail-route'
import type { PortfolioDividendIncomeSectionState } from './portfolio-detail-screen'

jest.mock('expo-router', () => ({
  useLocalSearchParams: () => ({ portfolioId: '9' }),
  useRouter: () => ({ replace: jest.fn(), push: jest.fn() }),
}))
jest.mock('@/components/providers/product-runtime-provider', () => ({ useProductRuntime: () => ({ signOut: jest.fn() }) }))
jest.mock('@/features/household/use-write-access', () => ({ useHouseholdWriteAccess: () => ({ access: 'allowed', refetch: jest.fn() }) }))
jest.mock('./use-portfolio-detail', () => ({
  usePortfolioDetail: () => ({ data: {
    metadata: { portfolio: { portfolioKey: 9, name: 'Brokerage', currencyKey: { code: 'USD' } } },
    dashboard: { summary: { currency: 'EUR' }, quickStats: { holdingsCount: 0 } },
    holdings: { holdings: [] },
  } }),
}))
jest.mock('./use-portfolio-performance', () => ({ usePortfolioPerformance: () => ({ isPending: true }) }))
jest.mock('./use-portfolio-resource', () => ({ usePortfolioResource: () => ({ state: { status: 'loading' } }) }))
jest.mock('./use-portfolio-dividend-income', () => ({
  usePortfolioDividendIncome: () => ({ data: { totalDividends: 42, byAsset: [] } }),
}))
jest.mock('./portfolio-detail-screen', () => ({
  PortfolioDetailScreen: ({ dividendIncome }: { dividendIncome: PortfolioDividendIncomeSectionState }) => {
    const { Text } = jest.requireActual<typeof import('react-native')>('react-native')
    return dividendIncome.status === 'loaded' ? <Text>{`${dividendIncome.data.totalDividends} ${dividendIncome.data.currency}`}</Text> : null
  },
}))

it("uses the dashboard reporting currency for dividends from an older server", async () => {
  const view = await render(<PortfolioDetailRoute />)
  expect(view.getByText('42 EUR')).toBeOnTheScreen()
})
