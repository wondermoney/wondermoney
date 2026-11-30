import { z } from 'zod'

import { readEndpoint, writeEndpoint } from '@/lib/api/runtime-schema'

/**
 * The person's analytics and crash report switches (`GET`/`PUT /v1/user/me/service-analytics`),
 * kept on the account so they follow the person to every app. `enabled` is analytics: the
 * pseudonymous service events the API records on legitimate interest, and the app's usage events.
 * `available` is false on a server that records no service events. `distinctId` is the id the app
 * identifies the person with in its own analytics (`use-telemetry-preferences.ts`): the
 * account's, or null after an objection and for the demo account; an older server sends none.
 * `crashReportsEnabled` is the app's Sentry crash reports; an older server sends none, and the
 * device's own switch then stands.
 */
export const serviceAnalyticsSchema = z.object({
  available: z.boolean(),
  crashReportsEnabled: z.boolean().optional(),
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
