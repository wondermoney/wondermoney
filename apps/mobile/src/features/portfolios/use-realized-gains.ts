import { useState } from 'react'

import { createRealizedGainsEndpoint, type RealizedGainsDto } from './portfolios-contract'
import { realizedGainsKey } from './query-keys'
import { type PortfolioResourceState, usePortfolioResource } from './use-portfolio-resource'

export type RealizedGainsModel = Readonly<{
  /** Every year: which years have sales, and the closed positions. */
  lifetime: PortfolioResourceState<RealizedGainsDto>
  /** The chosen year's sales and totals; every year's with none chosen. */
  selected: PortfolioResourceState<RealizedGainsDto>
  /** The years with a sale, newest first. */
  years: readonly number[]
  year: number | null
  /** The last read of the chosen sales failed, so those still showing may be out of date. */
  outdated: boolean
  onSelectYear: (year: number | null) => void
  /** Reads both again after either failed. */
  onRetry: () => void
}>

/** What the sales of one portfolio, or with null of every one the member filter keeps, made or lost. */
export function useRealizedGains(portfolioId: number | null, { enabled, member }: { enabled: boolean; member?: string }): { model: RealizedGainsModel; refetch: () => Promise<unknown> } {
  const [chosen, setChosen] = useState<number | null>(null)
  const scope = portfolioId ?? 'aggregate'
  const lifetime = usePortfolioResource((epoch) => realizedGainsKey(epoch, scope, null, member), () => createRealizedGainsEndpoint(portfolioId, null, member), enabled)
  const years = lifetime.state.status === 'loaded' ? lifetime.state.data.byYear.map((entry) => entry.year).reverse() : []
  // A year whose last sale was deleted or moved, or that another member's sales don't have, is no longer one to choose.
  const year = chosen !== null && lifetime.state.status === 'loaded' && !years.includes(chosen) ? null : chosen
  const selected = usePortfolioResource((epoch) => realizedGainsKey(epoch, scope, year, member), () => createRealizedGainsEndpoint(portfolioId, year, member), enabled)
  const refetch = () => Promise.all([lifetime.refetch(), ...(year === null ? [] : [selected.refetch()])])
  return {
    model: { lifetime: lifetime.state, selected: selected.state, years, year, outdated: selected.isError, onSelectYear: setChosen, onRetry: () => { void refetch() } },
    refetch,
  }
}
