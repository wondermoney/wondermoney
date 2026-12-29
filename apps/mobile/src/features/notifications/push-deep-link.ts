import { ANALYTICS_PUSH_CATEGORIES, type AnalyticsPushCategory } from '@wondermoney/shared/analytics'
import type { Href } from 'expo-router'

/**
 * Where a tapped notification goes. The server names an in-app path (`data.url`); only the
 * screens a notification can be about are accepted, so a notification can never send the app
 * somewhere else.
 */
const ROUTES: readonly RegExp[] = [
  /^\/budgets$/u,
  /^\/budgets\/\d{1,10}\/\d{4}\/(?:[1-9]|1[0-2])$/u,
  /^\/accounts\/\d{1,10}$/u,
  /^\/more\/banking$/u,
  /^\/settings\/notifications$/u,
]

export function notificationHref(data: unknown): Href | null {
  if (!data || typeof data !== 'object') return null
  const url = (data as { url?: unknown }).url
  if (typeof url !== 'string') return null
  return ROUTES.some((route) => route.test(url)) ? (url as Href) : null
}

/**
 * The push category a tapped notification belongs to, for `push_notification_opened`. Test
 * notifications (`/settings/notifications`) return null and are not counted.
 */
export function notificationPushCategory(data: unknown): AnalyticsPushCategory | null {
  if (!data || typeof data !== 'object') return null
  const explicit = (data as { category?: unknown }).category
  if (typeof explicit === 'string') {
    const matched = ANALYTICS_PUSH_CATEGORIES.find((category) => category === explicit)
    if (matched) return matched
  }
  const href = notificationHref(data)
  if (typeof href !== 'string') return null
  if (href === '/more/banking') return 'bankSyncAlerts'
  if (href === '/budgets' || href.startsWith('/budgets/')) return 'budgetAlerts'
  if (href.startsWith('/accounts/')) return 'creditCardDueReminders'
  return null
}
