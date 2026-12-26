import { z } from 'zod'

import { readEndpoint, writeEndpoint } from '@/lib/api/runtime-schema'

/**
 * Email notification preferences, mirroring the API's
 * `EmailNotificationPreferenceState`. `budgetAlerts`, `weeklyInsights` and `monthlyStory` are
 * delivery-gated streams (they carry `deliverySupported`); the other categories
 * are ungated toggles. `marketingOptOut` is the account-level master switch.
 * `bankSyncAlerts` is optional because a self-hosted server on an older version
 * doesn't return it yet; the screen hides that toggle when it is absent.
 */
const categoryStateSchema = z.object({
  effectiveEnabled: z.boolean(),
  storedEnabled: z.boolean(),
})

const streamStateSchema = z.object({
  deliverySupported: z.boolean(),
  effectiveEnabled: z.boolean(),
  storedEnabled: z.boolean(),
})

export const notificationPreferencesSchema = z.object({
  accountRecovery: categoryStateSchema,
  bankSyncAlerts: categoryStateSchema.optional(),
  budgetAlerts: streamStateSchema,
  // Older self-hosted servers may not expose card reminders yet; the UI then
  // reflects the documented default-on behavior without breaking other settings.
  creditCardDueReminders: categoryStateSchema.optional(),
  growth: categoryStateSchema,
  // The monthly reminder to import a statement; optional for servers that predate it.
  importReminders: categoryStateSchema.optional(),
  marketingOptOut: z.boolean(),
  // The monthly money story; optional for servers that predate its toggle.
  monthlyStory: streamStateSchema.optional(),
  weeklyInsights: streamStateSchema,
})

export type CategoryStateDto = z.infer<typeof categoryStateSchema>
export type StreamStateDto = z.infer<typeof streamStateSchema>
export type NotificationPreferencesDto = z.infer<typeof notificationPreferencesSchema>

/** Partial patch accepted by the API; at least one field must be present. */
export type NotificationPreferencePatch = Readonly<{
  accountRecoveryEnabled?: boolean
  bankSyncAlertsEnabled?: boolean
  budgetAlertsEnabled?: boolean
  creditCardDueRemindersEnabled?: boolean
  growthEmailsEnabled?: boolean
  importRemindersEnabled?: boolean
  marketingOptOut?: boolean
  monthlyStoryEnabled?: boolean
  weeklyInsightsEnabled?: boolean
}>

const PREFERENCES_PATH = '/v1/user/me/email-notification-preferences'

export const notificationPreferencesEndpoint = readEndpoint({
  method: 'GET',
  path: PREFERENCES_PATH,
  schema: notificationPreferencesSchema,
})

export const updateNotificationPreferencesEndpoint = writeEndpoint({
  method: 'PATCH',
  path: PREFERENCES_PATH,
  schema: notificationPreferencesSchema,
})
