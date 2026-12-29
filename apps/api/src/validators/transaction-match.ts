import { z } from 'zod';

import { boundedLimit, positiveIntId } from '@validators/shared';

/** `POST /v1/account/transaction/:transactionId/match`, and `.../match/dismiss`: the entered transaction, and the bank's. */
export const matchTransactionRequestSchema = z.object({
  body: z.object({ bankTransactionId: positiveIntId }),
  params: z.object({ transactionId: positiveIntId }),
});

/** `PUT /v1/account/transaction/:transactionId/bank-balance`: whether the bank's balance already has the entry. */
export const bankBalanceAnswerRequestSchema = z.object({
  body: z.object({ included: z.boolean() }),
  params: z.object({ transactionId: positiveIntId }),
});

/** `GET /v1/account/transaction/:transactionId/match/candidates`: the bank's transactions it may be matched with. */
export const matchCandidatesRequestSchema = z.object({
  params: z.object({ transactionId: positiveIntId }),
  query: z.object({
    limit: boundedLimit({ defaultValue: 20, max: 50 }).optional().default(20),
    /** Matched in the description or the merchant's name; drops the date window. */
    search: z.string().trim().max(200).optional(),
  }),
});
