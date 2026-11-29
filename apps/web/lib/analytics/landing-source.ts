import {
  ANALYTICS_REFERRER_CLASSES,
  type AnalyticsReferrerClass,
} from "@wondermoney/shared/analytics";

import { getAnalyticsConsent } from "./consent";

/**
 * The query parameter the wonder.money website adds to its signup links on a landing tool or
 * curated list page (`/auth/signup?landing_source=toolMortgage`), only with the website's
 * analytics consent. Its value is that page's route id.
 */
export const LANDING_SOURCE_PARAM = "landing_source";

// The API's `LANDING_SOURCE_PATTERN` (apps/api/src/validators/auth.ts): a camelCase route id.
const LANDING_SOURCE_PATTERN = /^[a-z][A-Za-z0-9]{1,63}$/u;

/**
 * The landing source to send with a signup, or undefined. The app's own analytics consent
 * must be granted too: the website's consent alone never records anything here.
 */
export function getConsentedLandingSource(searchParams: {
  get(name: string): null | string;
}): string | undefined {
  if (getAnalyticsConsent() !== "granted") return undefined;
  const value = searchParams.get(LANDING_SOURCE_PARAM);
  return value && LANDING_SOURCE_PATTERN.test(value) ? value : undefined;
}

/**
 * The query parameter the website adds to every signup link, with its analytics consent: where
 * the visitor came to the website from, as a coarse class (`ai_assistant`, `search`, `social`,
 * `direct`, `other`), never the referrer or a campaign value.
 */
export const REFERRER_CLASS_PARAM = "referrer_class";

/**
 * The referrer class to send with a signup, or undefined: under the same consent as the landing
 * source, and only a class the catalogue lists.
 */
export function getConsentedReferrerClass(searchParams: {
  get(name: string): null | string;
}): AnalyticsReferrerClass | undefined {
  if (getAnalyticsConsent() !== "granted") return undefined;
  const value = searchParams.get(REFERRER_CLASS_PARAM);
  return (ANALYTICS_REFERRER_CLASSES as readonly (null | string)[]).includes(value)
    ? (value as AnalyticsReferrerClass)
    : undefined;
}

/**
 * The query parameter the website adds to every signup link, with its analytics consent: the
 * visitor's anonymous PostHog id there (`apps/landing/src/lib/posthog.ts`). The API links it to
 * the new account, so the website visit and the account are one person in PostHog.
 */
export const LANDING_VISITOR_PARAM = "landing_visitor";

// The API's `LANDING_VISITOR_ID_PATTERN` (apps/api/src/services/analytics/analytics-ids.ts):
// posthog-js's anonymous id, a lowercase UUID version 7, which no account id can be.
const LANDING_VISITOR_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;

/**
 * The website visitor's PostHog id on a signup page's address, whatever the consent, or undefined
 * for a value not shaped like posthog-js's anonymous id. The signup page keeps it in its state and
 * takes it out of the address (`withoutLandingVisitorId`), so it is not copied or bookmarked.
 */
export function readLandingVisitorId(searchParams: {
  get(name: string): null | string;
}): string | undefined {
  const value = searchParams.get(LANDING_VISITOR_PARAM);
  return value && LANDING_VISITOR_PATTERN.test(value) ? value : undefined;
}

/** A kept visitor id to send with a signup, only with the app's analytics consent at that moment. */
export function consentedLandingVisitorId(value: string | undefined): string | undefined {
  return getAnalyticsConsent() === "granted" ? value : undefined;
}

/**
 * The website visitor's PostHog id to send with a signup, or undefined: under the same consent as
 * the landing source, and only a value shaped like posthog-js's anonymous id.
 */
export function getConsentedLandingVisitorId(searchParams: {
  get(name: string): null | string;
}): string | undefined {
  return consentedLandingVisitorId(readLandingVisitorId(searchParams));
}

/** `href` without the visitor id, or null when it has none. */
export function withoutLandingVisitorId(href: string): null | string {
  const url = new URL(href);
  if (!url.searchParams.has(LANDING_VISITOR_PARAM)) return null;
  url.searchParams.delete(LANDING_VISITOR_PARAM);
  return url.toString();
}
