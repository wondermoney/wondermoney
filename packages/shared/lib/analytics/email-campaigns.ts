/**
 * How the links of WonderMoney's optional emails are marked: `utm_source`, `utm_medium` and, as
 * `utm_campaign`, one of these names. The email package marks them
 * (`packages/react-email/src/campaign-url.ts`; a test in the API keeps the two equal) and the web
 * app counts a visit from one as `email_link_opened`. Append only: an email already sent keeps its
 * name.
 */
export const EMAIL_LINK_SOURCE = 'wondermoney';
export const EMAIL_LINK_MEDIUM = 'email';

export const ANALYTICS_EMAIL_CAMPAIGNS = [
  'activation_bank_key_waiting',
  'activation_first_account',
  'activation_first_transactions',
  'activation_last_reminder',
  'bank_connection_alert',
  'bank_key_lapse_rescue',
  'bank_recovery',
  'budget_alert',
  'card_payment_reminder',
  'first_data',
  'goal_first_plan',
  'import_recovery',
  'import_reminder',
  'monthly_story',
  'quiet_check_in',
  'weekly_insights',
  'while_away',
] as const;

export type AnalyticsEmailCampaign = (typeof ANALYTICS_EMAIL_CAMPAIGNS)[number];

// Only the signed-in web destination may count these. Keep out of optional sends,
// generic UTM recognition and mobile's direct campaign shortcut.
export const WELCOME_CAMPAIGNS = ['welcome_setup', 'welcome_home'] as const;
export type WelcomeCampaign = (typeof WELCOME_CAMPAIGNS)[number];
