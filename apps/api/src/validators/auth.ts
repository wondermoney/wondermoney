import { ANALYTICS_REFERRER_CLASSES } from '@wondermoney/shared';
import { z } from 'zod';

import { SupportedLanguages } from '@entity/Appuser';
import { LANDING_VISITOR_ID_PATTERN } from '@service/analytics/analytics-ids';
import { type CopyLocale, WEB_LOCALES, type WebLocale } from '@utils/account-language';

/** The web locales a signup can start from. */
export const SIGNUP_ROUTE_LOCALES = WEB_LOCALES;
export type SignupRouteLocale = WebLocale;

/**
 * The wonder.money page a signup came from: the route id of a landing tool or curated list
 * (`toolMortgage`, `curatedPodcasts`). The web app sends it only when the visitor allowed
 * analytics on both the website and the app. A value of any other shape is dropped rather than
 * failing the signup over analytics.
 */
export const LANDING_SOURCE_PATTERN = /^[a-z][A-Za-z0-9]{1,63}$/u;
const landingSourceSchema = z.string().regex(LANDING_SOURCE_PATTERN).optional().catch(undefined);

/**
 * Where the visitor came to the website from, as one of the catalogue's coarse classes
 * (`ai_assistant`, `search`, `social`, `direct`, `other`), never the referrer or a campaign value.
 * Sent under the same consent as the landing source; any other value is dropped.
 */
const referrerClassSchema = z.enum(ANALYTICS_REFERRER_CLASSES).optional().catch(undefined);

/**
 * The website visitor's PostHog id, which the website adds to its signup links and the web app
 * sends under the same consent as the landing source: the new account is linked to that visit
 * (`jobs/analytics-visitor-alias.queue.ts`). Anything but an anonymous visitor's id is dropped.
 */
const landingVisitorIdSchema = z.string().regex(LANDING_VISITOR_ID_PATTERN).optional().catch(undefined);

/**
 * The signup page's own PostHog id, under the same consent and the same rules as the website
 * visitor's: the app keeps no PostHog identity across page loads, so the page's `signup_started`
 * is linked to the new account only through this id (a Google or single sign-on signup leaves the
 * page before the account exists).
 */
const signupVisitorIdSchema = landingVisitorIdSchema;

export const authCallbackRequestSchema = z.object({
  body: z.object({
    /**
     * Answer `outcome: 'new'` and create nothing when this call would create the account. The
     * Android app asks this after a sign-up, so it looks up where the install came from only for
     * a new account (`docs/landing-attribution.md`), then calls again to create it.
     */
    askBeforeCreating: z.boolean().optional().catch(undefined),
    fromDemo: z.boolean().optional().catch(undefined),
    inviteToken: z.string().max(200).optional(),
    landingSource: landingSourceSchema,
    landingVisitorId: landingVisitorIdSchema,
    locale: z.enum(SIGNUP_ROUTE_LOCALES).default('en'),
    // Only carried inside the app login URL. The web app validates it before navigating.
    next: z.string().max(2048).regex(/^\/(?![\\/])/u).optional().catch(undefined),
    referrerClass: referrerClassSchema,
    signupVisitorId: signupVisitorIdSchema,
  }),
});

const EMAIL_LANGUAGE_BY_ROUTE_LOCALE: Readonly<Record<CopyLocale, SupportedLanguages>> = {
  de: SupportedLanguages.DE,
  en: SupportedLanguages.EN,
  es: SupportedLanguages.ES,
  fr: SupportedLanguages.FR,
  it: SupportedLanguages.IT,
  pt: SupportedLanguages.PT,
};

export function mapRouteLocaleToEmailLanguage(locale: SignupRouteLocale): SupportedLanguages {
  return EMAIL_LANGUAGE_BY_ROUTE_LOCALE[locale];
}
