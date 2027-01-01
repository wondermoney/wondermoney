import { skipToken, useQuery } from '@tanstack/react-query'
import { useMemo } from 'react'

import { useProductRuntime } from '@/components/providers/product-runtime-provider'

import { createPortfolioHoldingsEndpoint, isSavingsCertificateSymbol, isValidPortfolioId } from './portfolios-contract'
import { portfolioHoldingsKey } from './query-keys'
import { conservativePortfolioQueryOptions, isAccessError, isInvalidResponse, isNotFound, usePortfolioAccessErrors } from './query-state'

export type HeldCertificate = Readonly<{ name: string; /** What is left to redeem, in euros. */ principal: number; symbol: string }>
export type HeldCertificates = Readonly<{ certificates: readonly HeldCertificate[]; /** The holdings could not be read. */ isUnavailable: boolean }>

/** The savings certificates a portfolio holds, which are not in the asset search. None until its holdings load. */
export function useHeldCertificates(portfolioId: number | null): HeldCertificates {
  const { runtime, blockAccess } = useProductRuntime()
  if (!runtime) throw new Error('useHeldCertificates requires an authenticated runtime')
  const valid = portfolioId !== null && isValidPortfolioId(portfolioId)
  const query = useQuery({
    queryKey: portfolioHoldingsKey(runtime.epochId, valid ? portfolioId : 0),
    queryFn: valid ? () => runtime.apiClient.read(createPortfolioHoldingsEndpoint(portfolioId)) : skipToken,
    ...conservativePortfolioQueryOptions,
  })
  const errors = useMemo(() => [query.error], [query.error])
  usePortfolioAccessErrors(errors, blockAccess)
  const suppress = isAccessError(query.error) || isInvalidResponse(query.error) || isNotFound(query.error)
  const holdings = suppress ? undefined : query.data?.holdings
  const certificates = useMemo(() => (holdings ?? [])
    .filter((holding) => isSavingsCertificateSymbol(holding.financialAssetSymbol) && holding.quantity > 0)
    .map((holding) => ({ name: holding.financialAssetName, principal: holding.quantity, symbol: holding.financialAssetSymbol })), [holdings])
  return { certificates, isUnavailable: query.isError && holdings === undefined }
}
