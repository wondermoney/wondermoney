import { z } from 'zod'

import { readEndpoint, writeEndpoint } from '@/lib/api/runtime-schema'

/**
 * `GET /v1/banking/reconnect-card-questions`: cards a Reconnect of the person's could not match for
 * sure to an account of the connection it renewed, while that connection holds look-alikes. The link
 * added nothing for them and asks: is it the same card as one of these? The look-alikes are the
 * person's own accounts (web: `lib/api/banking/useReconnectCardQuestions.ts`).
 *
 * Not `.strict()`: a cross-repo HTTP response, so an additive field must not fail the list.
 */
export const reconnectCardQuestionSchema = z.object({
  questionId: z.number().int().positive(),
  connectionId: z.number().int().positive(),
  institutionName: z.string(),
  sessionAccountName: z.string().nullable(),
  currency: z.string().nullable(),
  lookAlikes: z.array(z.object({ accountKey: z.number().int().positive(), accountName: z.string().nullable() })),
})

export const reconnectCardQuestionsResponseSchema = z.object({
  questions: z.array(reconnectCardQuestionSchema),
})

export type ReconnectCardQuestionDto = z.infer<typeof reconnectCardQuestionSchema>

export const reconnectCardQuestionsEndpoint = readEndpoint({
  method: 'GET',
  path: '/v1/banking/reconnect-card-questions',
  schema: reconnectCardQuestionsResponseSchema,
})

/** The API's code when the account named was taken, moved or removed since the question (409). */
export const RECONNECT_CARD_UNAVAILABLE = 'reconnect_card_unavailable'

/** The API's code when the card's bank connection has ended (409): the next Reconnect asks again. */
export const RECONNECT_CARD_CONNECTION_ENDED = 'reconnect_card_connection_ended'

/**
 * `same_card`: the chosen account becomes this card, its history kept. `different`: the card is added
 * as a new account. `dismiss`: nothing is added (offered once no look-alike is left).
 */
export const answerReconnectCardQuestionRequestSchema = z.discriminatedUnion('choice', [
  z.object({ choice: z.literal('same_card'), accountKey: z.number().int().positive() }).strict(),
  z.object({ choice: z.literal('different') }).strict(),
  z.object({ choice: z.literal('dismiss') }).strict(),
])

export type ReconnectCardAnswer = z.infer<typeof answerReconnectCardQuestionRequestSchema>

export const answerReconnectCardQuestionResponseSchema = z.object({
  /** Null when the question was dismissed. */
  accountKey: z.number().int().positive().nullable(),
  choice: z.enum(['same_card', 'different', 'dismiss']),
})

export function createAnswerReconnectCardQuestionEndpoint(questionId: number) {
  if (!Number.isSafeInteger(questionId) || questionId <= 0) throw new Error('A positive safe question id is required.')
  return writeEndpoint({
    method: 'POST',
    path: `/v1/banking/reconnect-card-questions/${questionId}`,
    schema: answerReconnectCardQuestionResponseSchema,
  })
}
