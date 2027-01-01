import { z } from 'zod'

import { writeEndpoint } from '@/lib/api/runtime-schema'

/**
 * The API's code when Enable Banking refuses the household's application: not active, or not
 * activated yet. The bank list and a new bank link both answer it, with a 400.
 */
export const ENABLE_BANKING_APPLICATION_NOT_ACTIVATED = 'enable_banking_application_not_activated'

/** The API's code when Enable Banking refuses the household's key. Both answer it, with a 400. */
export const ENABLE_BANKING_CREDENTIAL_REFUSED = 'enable_banking_credential_refused'

/**
 * `POST /v1/banking/bank/:bankId/start` starts a bank link: each call creates a new pending
 * Enable Banking authorization in the household, so it is a write (a household viewer is refused
 * with 403 `household_read_only`). Callers invoke it through a mutation (see
 * use-start-bank-connection), never a cached `useQuery`, so a refetch or retry cannot spawn
 * duplicate authorizations.
 *
 * The response carries the Enable Banking-hosted consent `redirectUrl` —
 * never log this value (or the response at all); it is a bearer-style,
 * single-use authorization URL.
 *
 * Not `.strict()`: the API currently returns exactly `{ redirectUrl }`
 * (see api's `startBankConnection` controller), but this is a cross-repo
 * HTTP boundary, not our own DTO — an additive field on the backend should
 * not hard-fail every bank-connect attempt on mobile.
 */
export const startBankConnectionResponseSchema = z.object({
  redirectUrl: z.url(),
})

/**
 * The body of a start: the connection the person pressed Reconnect on, or null for a new
 * connection. The API takes an account the bank sends without an IBAN by its name only from that
 * connection, and answers 404 for one the person may not reconnect.
 */
export const startBankConnectionRequestSchema = z.object({
  reconnectConnectionId: z.number().int().positive().nullable(),
}).strict()

export type StartBankConnectionRequest = z.infer<typeof startBankConnectionRequestSchema>

/**
 * `returnTo=mobile` makes the API's callback redirect to this app's return link
 * (see bank-connection-return.ts) instead of the web app.
 */
export function createStartBankConnectionEndpoint(bankId: string) {
  const trimmed = bankId.trim()
  if (!trimmed) throw new Error('A bank id is required to start a connection.')
  return writeEndpoint({
    method: 'POST',
    path: `/v1/banking/bank/${encodeURIComponent(trimmed)}/start?returnTo=mobile`,
    schema: startBankConnectionResponseSchema,
  })
}
