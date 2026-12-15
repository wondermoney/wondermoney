import { z } from 'zod'

import { readEndpoint, writeEndpoint } from '@/lib/api/runtime-schema'

/**
 * `GET /v1/banking/existing-account-offers`: accounts the person's bank link shared that another
 * member of the household had already linked (the same IBAN at the same bank, a joint account). The
 * link added nothing for them and waits for the person to choose. An offer names the household's
 * account and who linked it, nothing else of it (web: `lib/api/banking/useExistingAccountOffers.ts`).
 *
 * Not `.strict()`: a cross-repo HTTP response, so an additive field must not fail the list.
 */
export const existingAccountOfferSchema = z.object({
  offerId: z.number().int().positive(),
  connectionId: z.number().int().positive(),
  institutionName: z.string(),
  sessionAccountName: z.string().nullable(),
  ibanEnding: z.string().nullable(),
  currency: z.string().nullable(),
  existingAccount: z.object({ accountName: z.string().nullable() }),
  linkedBy: z.object({ firstName: z.string().nullable(), lastName: z.string().nullable() }),
})

export const existingAccountOffersResponseSchema = z.object({
  offers: z.array(existingAccountOfferSchema),
})

export type ExistingAccountOfferDto = z.infer<typeof existingAccountOfferSchema>

/**
 * `use_existing`: access to the household's account, nothing stored twice. `add_separate`: a
 * separate account of the person's own, on purpose.
 */
export type ExistingAccountChoice = 'add_separate' | 'use_existing'

export const existingAccountOffersEndpoint = readEndpoint({
  method: 'GET',
  path: '/v1/banking/existing-account-offers',
  schema: existingAccountOffersResponseSchema,
})

/** The API's code when the household's account is gone since the offer (409): the person can still add their own. */
export const EXISTING_ACCOUNT_UNAVAILABLE = 'existing_account_unavailable'

/** The API's code when the person's own connection has ended before they add their copy (409). */
export const EXISTING_ACCOUNT_OFFER_CONNECTION_ENDED = 'existing_account_offer_connection_ended'

export const decideExistingAccountOfferRequestSchema = z.object({
  choice: z.enum(['use_existing', 'add_separate']),
}).strict()

export const decideExistingAccountOfferResponseSchema = z.object({
  accountKey: z.number().int().positive(),
  choice: z.enum(['use_existing', 'add_separate']),
})

export function createDecideExistingAccountOfferEndpoint(offerId: number) {
  if (!Number.isSafeInteger(offerId) || offerId <= 0) throw new Error('A positive safe offer id is required.')
  return writeEndpoint({
    method: 'POST',
    path: `/v1/banking/existing-account-offers/${offerId}`,
    schema: decideExistingAccountOfferResponseSchema,
  })
}
