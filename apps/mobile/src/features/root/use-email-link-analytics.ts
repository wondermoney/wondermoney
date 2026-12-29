import * as Linking from 'expo-linking'
import { useEffect, useRef } from 'react'

import { getStartLink } from '@/lib/navigation/early-link'
import { captureAnalyticsEvent } from '@/lib/telemetry/analytics'
import { extractEmailCampaignFromUrl } from '@/lib/telemetry/email-campaign'

/**
 * Captures `email_link_opened` once per incoming deep link carrying an allowlisted email campaign
 * (`?utm_source=wondermoney&utm_medium=email&utm_campaign=…` or `?campaign=…`).
 */
export function useEmailLinkAnalytics(): void {
  const checkedLaunch = useRef(false)

  useEffect(() => {
    const handle = (url: string | null | undefined) => {
      if (!url) return
      const campaign = extractEmailCampaignFromUrl(url)
      if (!campaign) return
      captureAnalyticsEvent('email_link_opened', { campaign })
    }

    // Check launch once even if React re-runs effects. Each later tap is a separate opening,
    // including repeat visits to identical links. Never retain incoming URLs for analytics.
    if (!checkedLaunch.current) {
      checkedLaunch.current = true
      handle(Linking.getLinkingURL() ?? getStartLink())
    }
    const subscription = Linking.addEventListener('url', ({ url }) => {
      handle(url)
    })
    return () => {
      subscription?.remove?.()
    }
  }, [])
}
