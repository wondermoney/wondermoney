import { z } from 'zod'

import { readEndpoint, writeEndpoint } from '@/lib/api/runtime-schema'

/**
 * Matching a transaction a person entered with the bank's copy of the same payment, so one is left.
 * The API suggests pairs (`matchSuggestion` on a row); a person confirms one, keeps both, or chooses
 * the bank's transaction themselves. A match cannot be undone.
 */

const positiveId = z.number().int().positive()

/** The bank's transaction, as a suggestion or a candidate describes it. */
export const matchTransactionSchema = z.object({
  transactionKey: positiveId,
  description: z.string().max(1000).nullable(),
  merchantName: z.string().max(255).nullable(),
  /** The bank has not posted it yet. */
  pending: z.boolean(),
  /** Signed, in `settlementCurrencyKey`. */
  settlementAmount: z.number().finite().nullable(),
  settlementCurrencyKey: z.object({ code: z.string().regex(/^[A-Z]{3}$/) }).nullable(),
  transactionDate: z.string().nullable(),
  /** The bank's own date while `transactionDate` is one a person chose. An older API omits it. */
  bankTransactionDate: z.string().nullable().optional(),
})
export type MatchTransactionDto = z.infer<typeof matchTransactionSchema>

const matchCandidatesSchema = z.object({ candidates: z.array(matchTransactionSchema) })

const pathId = (transactionId: number) => positiveId.parse(transactionId)
const SEARCH_MAX = 200

/** The bank's transactions an entry may be matched with; a search drops the date window. */
export function createMatchCandidatesEndpoint(transactionId: number, search = '') {
  const text = search.trim().slice(0, SEARCH_MAX)
  return readEndpoint({
    method: 'GET',
    path: `/v1/account/transaction/${pathId(transactionId)}/match/candidates${text ? `?search=${encodeURIComponent(text)}` : ''}`,
    schema: matchCandidatesSchema,
  })
}

/** `match`: they are one payment. `keep-both`: they are two, and the pair is not suggested again. */
export type MatchAnswer = 'keep-both' | 'match'

/** `POST .../match` or `.../match/dismiss`; `transactionId` is the entered transaction, which stays. */
export function createAnswerMatchEndpoint(transactionId: number, answer: MatchAnswer) {
  return writeEndpoint({
    method: 'POST',
    path: `/v1/account/transaction/${pathId(transactionId)}/${answer === 'match' ? 'match' : 'match/dismiss'}`,
    schema: z.object({ transactionKey: positiveId }),
  })
}
