import { type AnalyticsReferrerClass } from "@wondermoney/shared/analytics";

import { getAnalyticsConsent } from "./consent";
import {
  isLandingSource,
  isLandingVisitorId,
  isReferrerClass,
} from "./landing-attribution";

/**
 * The query parameter DemoBanner adds when sending someone from the shared demo account to
 * sign-up (`/auth/signup?from_demo=1`). Carries no PII — only a boolean marker.
 */
export const FROM_DEMO_PARAM = "from_demo";

export function isConsentedDemoSignup(searchParams: {
  get(name: string): null | string;
}): boolean {
  return searchParams.get(FROM_DEMO_PARAM) === "1" && getAnalyticsConsent() === "granted";
}

/**
 * The query parameter the wonder.money website adds to its signup links on a landing tool or
 * curated list page (`/auth/signup?landing_source=toolMortgage`), only with the website's
 * analytics consent. Its value is that page's route id.
 */
export const LANDING_SOURCE_PARAM = "landing_source";

/**
 * The landing source to send with a signup, or undefined. The app's own analytics consent
 * must be granted too: the website's consent alone never records anything here.
 */
export function getConsentedLandingSource(searchParams: {
  get(name: string): null | string;
}): string | undefined {
  if (getAnalyticsConsent() !== "granted") return undefined;
  const value = searchParams.get(LANDING_SOURCE_PARAM);
  return isLandingSource(value) ? value : undefined;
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
  return isReferrerClass(value) ? value : undefined;
}

/**
 * The query parameter the website adds to every signup link, with its analytics consent: the
 * visitor's anonymous PostHog id there (`apps/landing/src/lib/posthog.ts`). The API links it to
 * the new account, so the website visit and the account are one person in PostHog.
 */
export const LANDING_VISITOR_PARAM = "landing_visitor";

/**
 * The website visitor's PostHog id on a signup page's address, whatever the consent, or undefined
 * for a value not shaped like posthog-js's anonymous id. The signup page keeps it in its state and
 * takes it out of the address (`withoutLandingVisitorId`), so it is not copied or bookmarked.
 */
export function readLandingVisitorId(searchParams: {
  get(name: string): null | string;
}): string | undefined {
  const value = searchParams.get(LANDING_VISITOR_PARAM);
  return isLandingVisitorId(value) ? value : undefined;
}

/**
 * The query parameter the signup page adds to the Google and single sign-on callback URL
 * (`/auth/complete`), with the app's analytics consent: the signup page's own anonymous PostHog id
 * (`signup-visitor.ts`). The API links it to the new account, so the page's `signup_started` and
 * the account are one person.
 */
export const SIGNUP_VISITOR_PARAM = "signup_visitor";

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
