// First, so it is set before any page renders a number.
import "./portuguese-numbers";

import { hasLocale } from "next-intl";
import { getRequestConfig } from "next-intl/server";

import { routing } from "./routing";

export default getRequestConfig(async ({ requestLocale }) => {
  // Typically corresponds to the `[locale]` segment
  const requested = await requestLocale;
  const locale = hasLocale(routing.locales, requested)
    ? requested
    : routing.defaultLocale;

  const messages = {
    ...(await import(`../messages/${locale}/common.json`)).default,
    ...(await import(`../messages/${locale}/categories.json`)).default,
    ...(await import(`../messages/${locale}/navigation.json`)).default,
    ...(await import(`../messages/${locale}/onboarding.json`)).default,
    ...(await import(`../messages/${locale}/household.json`)).default,
    ...(await import(`../messages/${locale}/reports.json`)).default,
    ...(await import(`../messages/${locale}/loans.json`)).default,
    ...(await import(`../messages/${locale}/assets.json`)).default,
    ...(await import(`../messages/${locale}/home.json`)).default,
    ...(await import(`../messages/${locale}/transactions.json`)).default,
    ...(await import(`../messages/${locale}/example.json`)).default,
    ...(await import(`../messages/${locale}/expense-groups.json`)).default,
    ...(await import(`../messages/${locale}/budget.json`)).default,
    ...(await import(`../messages/${locale}/rules.json`)).default,
    ...(await import(`../messages/${locale}/rule-presets.json`)).default,
    ...(await import(`../messages/${locale}/currencies.json`)).default,
    ...(await import(`../messages/${locale}/command-palette.json`)).default,
    ...(await import(`../messages/${locale}/api-tokens.json`)).default,
    ...(await import(`../messages/${locale}/calendar-feed.json`)).default,
    ...(await import(`../messages/${locale}/connect-ai-client.json`)).default,
    ...(await import(`../messages/${locale}/admin.json`)).default,
    ...(await import(`../messages/${locale}/unsubscribe.json`)).default,
    ...(await import(`../messages/${locale}/calculator-handoff.json`)).default,
  };

  return { locale, messages };
});
