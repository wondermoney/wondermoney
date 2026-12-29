import {
  ANALYTICS_EMAIL_CAMPAIGNS,
  type AnalyticsEmailCampaign,
  EMAIL_LINK_MEDIUM,
  EMAIL_LINK_SOURCE,
} from '@wondermoney/shared/analytics'

/**
 * Extracts an allowlisted email campaign from a deep link opened in the mobile app.
 *
 * Accepts either the standard UTM tags that `@wondermoney/react-email` adds
 * (`utm_source=wondermoney&utm_medium=email&utm_campaign=<campaign>`) or a direct `?campaign=`
 * query parameter on a mobile deep link. Any value outside `ANALYTICS_EMAIL_CAMPAIGNS` is dropped.
 */
export function extractEmailCampaignFromUrl(rawUrl: string): AnalyticsEmailCampaign | undefined {
  let params: URLSearchParams
  try {
    params = new URL(rawUrl).searchParams
  } catch {
    return undefined
  }
  const utmEmail = params.get('utm_source') === EMAIL_LINK_SOURCE && params.get('utm_medium') === EMAIL_LINK_MEDIUM
  const candidate = utmEmail ? params.get('utm_campaign') : params.get('campaign')
  if (!candidate) return undefined
  return ANALYTICS_EMAIL_CAMPAIGNS.find((campaign) => campaign === candidate)
}
