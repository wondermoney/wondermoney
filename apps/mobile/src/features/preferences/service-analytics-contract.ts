import { z } from 'zod'

import { readEndpoint, writeEndpoint } from '@/lib/api/runtime-schema'

/**
 * The person's choice about service analytics (`GET`/`PUT /v1/user/me/service-analytics`): the
 * pseudonymous events the API records on legitimate interest. `available` is false on a server
 * that records none, where the switch is not shown. `distinctId` is the id the app identifies the
 * person with in its own analytics (`use-analytics-identity.ts`): the account's, or null after an
 * objection and for the demo account; an older server sends none.
 */
export const serviceAnalyticsSchema = z.object({
  available: z.boolean(),
  distinctId: z.string().nullable().optional(),
  enabled: z.boolean(),
})

export type ServiceAnalyticsDto = z.infer<typeof serviceAnalyticsSchema>

const SERVICE_ANALYTICS_PATH = '/v1/user/me/service-analytics'

export const serviceAnalyticsEndpoint = readEndpoint({
  method: 'GET',
  path: SERVICE_ANALYTICS_PATH,
  schema: serviceAnalyticsSchema,
})

export const updateServiceAnalyticsEndpoint = writeEndpoint({
  method: 'PUT',
  path: SERVICE_ANALYTICS_PATH,
  schema: serviceAnalyticsSchema,
})
