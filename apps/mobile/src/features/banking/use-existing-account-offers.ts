import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'

import { useProductRuntime } from '@/components/providers/product-runtime-provider'
import { isAccountDeleteAffectedQuery } from '@/features/accounts/use-account-delete-mutation'
import { ApiError } from '@/lib/api/errors'

import {
  createDecideExistingAccountOfferEndpoint,
  decideExistingAccountOfferRequestSchema,
  EXISTING_ACCOUNT_OFFER_CONNECTION_ENDED,
  EXISTING_ACCOUNT_UNAVAILABLE,
  type ExistingAccountChoice,
  existingAccountOffersEndpoint,
  type ExistingAccountOfferDto,
} from './existing-account-offers-contract'
import { bankConnectionsKey, existingAccountOffersKey } from './query-keys'

const NO_OFFERS: readonly ExistingAccountOfferDto[] = []

export type ExistingAccountOfferFailure = 'unavailable' | 'connection-ended' | 'read-only' | 'not-found' | 'general'

export function classifyExistingAccountOfferFailure(error: unknown): ExistingAccountOfferFailure {
  if (!(error instanceof ApiError)) return 'general'
  if (error.serverCode === EXISTING_ACCOUNT_UNAVAILABLE) return 'unavailable'
  if (error.serverCode === EXISTING_ACCOUNT_OFFER_CONNECTION_ENDED) return 'connection-ended'
  if (error.code === 'household-read-only' || error.code === 'demo-forbidden') return 'read-only'
  if (error.code === 'http' && error.status === 404) return 'not-found'
  return 'general'
}

/**
 * The person's undecided offers. Every failure, an older server's 404 included, reads as "none":
 * the list is a prompt beside the connections, never a reason to fail the screen.
 */
export function useExistingAccountOffers() {
  const { runtime } = useProductRuntime()
  if (!runtime) throw new Error('useExistingAccountOffers requires an authenticated runtime')
  const query = useQuery({
    queryKey: existingAccountOffersKey(runtime.epochId),
    queryFn: () => runtime.apiClient.read(existingAccountOffersEndpoint),
    retry: false,
  })
  return {
    offers: query.isError ? NO_OFFERS : (query.data?.offers ?? NO_OFFERS),
    refetch: query.refetch,
  }
}

export type DecideExistingAccountOfferInput = Readonly<{ offerId: number; choice: ExistingAccountChoice }>

/**
 * Carries out the choice. Either way an account appears for the person (theirs to see, or a new
 * copy), and a connection left with nothing may be removed, so the offers, the connections and
 * every account read refresh.
 */
export function useDecideExistingAccountOffer() {
  const { runtime, blockAccess } = useProductRuntime()
  if (!runtime) throw new Error('useDecideExistingAccountOffer requires an authenticated runtime')
  const queryClient = useQueryClient()

  return useMutation({
    retry: false,
    networkMode: 'always',
    mutationFn: ({ offerId, choice }: DecideExistingAccountOfferInput) => {
      const body = decideExistingAccountOfferRequestSchema.parse({ choice })
      return runtime.apiClient.write(createDecideExistingAccountOfferEndpoint(offerId), {
        body,
        commit: () => {
          void queryClient.invalidateQueries({ queryKey: existingAccountOffersKey(runtime.epochId), exact: true })
          void queryClient.invalidateQueries({ queryKey: bankConnectionsKey(runtime.epochId), exact: true })
          void queryClient.invalidateQueries({ predicate: (query) => isAccountDeleteAffectedQuery(query.queryKey, runtime.epochId) })
        },
      })
    },
    onError: (error) => {
      if (!(error instanceof ApiError)) return
      if (error.code === 'mfa-required') blockAccess('mfa-required')
      // Gone or decided elsewhere: the list is stale either way.
      void queryClient.invalidateQueries({ queryKey: existingAccountOffersKey(runtime.epochId), exact: true })
    },
  })
}
