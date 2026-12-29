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
  const handledRef = useRef(new Set<string>())

  useEffect(() => {
    const handle = (url: string | null | undefined) => {
      if (!url || handledRef.current.has(url)) return
      const campaign = extractEmailCampaignFromUrl(url)
      if (!campaign) return
      handledRef.current.add(url)
      captureAnalyticsEvent('email_link_opened', { campaign })
    }

    handle(Linking.getLinkingURL() ?? getStartLink())
    const subscription = Linking.addEventListener('url', ({ url }) => {
      handle(url)
    })
    return () => {
      subscription?.remove?.()
    }
  }, [])
}
