/**
 * The optional emails, by the name their links carry as `utm_campaign`. The web app counts visits
 * by these names, so a new optional email is added here and to `ANALYTICS_EMAIL_CAMPAIGNS` in
 * `packages/shared/lib/analytics/email-campaigns.ts` (a test in the API keeps the two equal).
 */
export const EMAIL_CAMPAIGNS = [
  "activation_bank_key_waiting",
  "activation_first_account",
  "activation_first_transactions",
  "activation_last_reminder",
  "bank_connection_alert",
  "bank_key_lapse_rescue",
  "bank_recovery",
  "budget_alert",
  "card_payment_reminder",
  "first_data",
  "goal_first_plan",
  "import_recovery",
  "import_reminder",
  "monthly_story",
  "quiet_check_in",
  "weekly_insights",
  "while_away",
] as const;

export type EmailCampaign = (typeof EMAIL_CAMPAIGNS)[number];

/**
 * An app link of an optional email, marked with the email it is in. The one place that decides the
 * source and the medium, which are the same for every email: a template names only its campaign.
 * The link's own query parameters stay. The unsubscribe, settings and privacy links of the footer
 * are not marked, nor is any account link except the welcome action when enabled.
 *
 * `nextPath` adds the app path as `next`, last, so nothing in the link can replace it.
 */
export function campaignUrl(destinationUrl: string, campaign: EmailCampaign | "welcome_setup" | "welcome_home", nextPath?: string): string {
  const url = new URL(destinationUrl);

  url.searchParams.set("utm_source", "wondermoney");
  url.searchParams.set("utm_medium", "email");
  url.searchParams.set("utm_campaign", campaign);
  if (nextPath) url.searchParams.set("next", nextPath);

  return url.toString();
}
