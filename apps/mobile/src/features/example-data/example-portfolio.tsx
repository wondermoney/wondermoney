import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'

import { PageHeader } from '@/components/ui/page-header'
import { RowsSkeleton } from '@/features/net-worth/home-sections'
import type { PortfolioAllocationDto } from '@/features/portfolios/portfolios-contract'
import { PortfolioLead, PortfolioPositionsSection } from '@/features/portfolios/portfolio-sections'
import { type HoldingViewModel, mapHoldings, mapPortfolioOverview } from '@/features/portfolios/portfolios-view-model'

import { ExampleError, ExamplePage } from './example-page'
import { useExampleHoldings, useExamplePortfolio } from './use-example'

/** The bar over the holdings, from each one's own share: the example answers no allocation of its own. */
const allocationOf = (holdings: readonly HoldingViewModel[]): PortfolioAllocationDto => ({
  byAsset: holdings.map((holding) => ({ type: holding.symbol, percentage: holding.allocation ?? 0, value: holding.currentValue ?? 0 })),
  byAssetClass: [],
  byType: [],
  unclassifiedHoldings: [],
})

/** The example household's investments: what they are worth, what they made, and what is held. */
export function ExamplePortfolio() {
  const { t, i18n } = useTranslation()
  const locale = i18n.resolvedLanguage ?? i18n.language
  const portfolio = useExamplePortfolio()
  const holdings = useExampleHoldings()
  const figures = useMemo(() => (portfolio.data ? mapPortfolioOverview({ portfolios: [] }, portfolio.data) : null), [portfolio.data])
  const rows = useMemo(() => (holdings.data ? mapHoldings(holdings.data) : null), [holdings.data])
  return (
    <ExamplePage>
      <PageHeader title={t('navigation.portfolio')} />
      {figures ? <PortfolioLead count={figures.portfolioCount} figures={figures} locale={locale} />
        : portfolio.isError ? <ExampleError onRetry={() => void portfolio.refetch()} /> : <RowsSkeleton label={t('portfolioSections.loading')} rows={3} />}
      {holdings.isError && !holdings.data ? <ExampleError onRetry={() => void holdings.refetch()} /> : (
        <PortfolioPositionsSection
          allocation={rows ? { status: 'loaded', data: allocationOf(rows) } : undefined}
          holdings={rows ? { status: 'loaded', data: rows } : { status: 'loading' }}
          locale={locale}
        />
      )}
    </ExamplePage>
  )
}
