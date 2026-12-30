import * as Notifications from 'expo-notifications'
import { useRouter } from 'expo-router'
import { useCallback, useEffect, useRef } from 'react'

import { useProductRuntime } from '@/components/providers/product-runtime-provider'
import { expoPushDevice } from '@/lib/push/push-device'
import { securePushTokenStore } from '@/lib/push/push-token-store'
import { useConfirmedFeature } from '@/lib/server/use-instance'
import { captureAnalyticsEvent } from '@/lib/telemetry/analytics'

import { notificationHref, notificationPushCategory } from './push-deep-link'
import { refreshPushRegistration } from './push-registration'

/**
 * Opens the screen a tapped notification is about: the tap that launched the app, and every tap
 * after. Mounted inside the signed-in shell, so the route it opens is one the person can see.
 */
export function usePushNotificationNavigation() {
  const router = useRouter()
  const handled = useRef(new Set<string>())
  useEffect(() => {
    let active = true
    const open = (response: Notifications.NotificationResponse | null) => {
      if (!active || !response || response.actionIdentifier !== Notifications.DEFAULT_ACTION_IDENTIFIER) return
      const request = response.notification.request
      if (handled.current.has(request.identifier)) return
      handled.current.add(request.identifier)
      const href = notificationHref(request.content.data)
      const category = notificationPushCategory(request.content.data)
      if (category) captureAnalyticsEvent('push_notification_opened', { category })
      void Notifications.clearLastNotificationResponseAsync().catch(() => undefined)
      if (href) router.push(href)
      else if (typeof request.content.data?.url === 'string' && request.content.data.url.startsWith('/weekly-review')) router.replace('/')
    }
    void Notifications.getLastNotificationResponseAsync().then(open).catch(() => undefined)
    const subscription = Notifications.addNotificationResponseReceivedListener(open)
    return () => {
      active = false
      subscription.remove()
    }
  }, [router])
}

/**
 * Registers an opted-in phone again, without prompting or waiting. For use after a change that gives
 * the person a new session in place of the old one (their password, two-factor on or off): the server
 * drops a session's phones with it.
 */
export function useRenewPushRegistration(): () => void {
  const { runtime } = useProductRuntime()
  const pushOn = useConfirmedFeature((features) => features.push)
  const apiClient = runtime?.apiClient
  return useCallback(() => {
    if (!pushOn || !apiClient) return
    void refreshPushRegistration({ api: apiClient, device: expoPushDevice, store: securePushTokenStore }).catch(() => undefined)
  }, [apiClient, pushOn])
}

/** Once per sign-in, keeps an opted-in phone registered (a token can rotate). Never prompts. */
export function usePushRegistrationRefresh() {
  const epochId = useProductRuntime().runtime?.epochId
  const renew = useRenewPushRegistration()
  useEffect(() => { renew() }, [epochId, renew])
}
