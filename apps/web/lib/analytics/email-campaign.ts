import {
  ANALYTICS_EMAIL_CAMPAIGNS,
  type AnalyticsEmailCampaign,
  EMAIL_LINK_MEDIUM,
  EMAIL_LINK_SOURCE,
} from "@wondermoney/shared/analytics";

const CAMPAIGN_PARAMS = ["utm_source", "utm_medium", "utm_campaign"] as const;

/** Whether an address was marked by one of WonderMoney's own emails, rather than by another site. */
export function isEmailLink(params: URLSearchParams): boolean {
  return (
    params.get("utm_source") === EMAIL_LINK_SOURCE &&
    params.get("utm_medium") === EMAIL_LINK_MEDIUM
  );
}

/** The email a link was in, or `undefined` for a name the event catalogue does not list. */
export function emailCampaign(
  params: URLSearchParams,
): AnalyticsEmailCampaign | undefined {
  const name = params.get("utm_campaign");
  return ANALYTICS_EMAIL_CAMPAIGNS.find((campaign) => campaign === name);
}

/** The address without its campaign; every other parameter stays. */
export function withoutCampaign(address: string): URL {
  const url = new URL(address);
  for (const param of CAMPAIGN_PARAMS) url.searchParams.delete(param);
  return url;
}
