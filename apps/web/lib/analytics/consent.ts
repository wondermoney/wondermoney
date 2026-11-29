"use client";

import { useSyncExternalStore } from "react";

/*
 * What this browser may send: usage analytics (PostHog), crash reports (Sentry) and Google Tag
 * Manager. Analytics and crash reports are on unless the person turned them off; Google Tag Manager
 * is off unless they turned it on. While a person is signed in, their account holds the analytics
 * and crash report choices (`GET /v1/user/me/service-analytics`), and `syncTelemetryFromAccount`
 * copies them here, so they apply from the first moment of the next visit, before the server has
 * answered, and after signing out.
 *
 * Each key holds "on" or "off". The analytics key is the one the earlier opt-in prompt used, so
 * its answers are still read: "denied" keeps analytics off in this browser, whatever the account
 * says, until the person turns analytics on here; "granted" is on, and also kept Google Tag Manager
 * on, which that prompt loaded with analytics.
 */
export const ANALYTICS_CONSENT_KEY = "wondermoney:analytics-consent:v1";
export const CRASH_REPORTS_KEY = "wondermoney:crash-reports:v1";
export const GOOGLE_TAGS_KEY = "wondermoney:google-tags:v1";
const CHANGE_EVENT = "wondermoney:analytics-consent-change";
const LEGACY_DENIED = "denied";
const LEGACY_GRANTED = "granted";

export type AnalyticsConsent = "granted" | "denied" | null;
type Choice = Exclude<AnalyticsConsent, null>;

/** The stored value, or `undefined` when the storage cannot be read. */
function read(key: string): null | string | undefined {
  try {
    if (typeof window === "undefined") return undefined;
    return window.localStorage.getItem(key);
  } catch {
    return undefined;
  }
}

function write(key: string, value: string): boolean {
  try {
    window.localStorage.setItem(key, value);
    return true;
  } catch {
    return false;
  }
}

function notify() {
  window.dispatchEvent(new Event(CHANGE_EVENT));
}

const toChoice = (on: boolean): Choice => (on ? "granted" : "denied");

/**
 * Whether this browser sends usage analytics. On by default; off when the person turned it off,
 * or when the browser's storage cannot be read, since turning it off could not be remembered.
 */
export function getAnalyticsConsent(): Choice {
  const value = read(ANALYTICS_CONSENT_KEY);
  if (value === undefined) return "denied";
  return toChoice(value !== "off" && value !== LEGACY_DENIED);
}

/** Whether this browser sends crash reports. On by default, as analytics. */
export function getCrashReportsConsent(): Choice {
  const value = read(CRASH_REPORTS_KEY);
  if (value === undefined) return "denied";
  return toChoice(value !== "off");
}

/** Whether Google Tag Manager may load: only once turned on, and never with analytics off. */
export function getGoogleTagsConsent(): Choice {
  const value = read(GOOGLE_TAGS_KEY);
  if (value === undefined || getAnalyticsConsent() !== "granted") return "denied";
  return toChoice(
    value === "on" ||
      (value === null && read(ANALYTICS_CONSENT_KEY) === LEGACY_GRANTED),
  );
}

/** Before the analytics key loses the earlier prompt's "granted", keep what it meant for Google Tag Manager. */
function keepLegacyGoogleTags() {
  if (
    read(ANALYTICS_CONSENT_KEY) === LEGACY_GRANTED &&
    read(GOOGLE_TAGS_KEY) === null
  )
    write(GOOGLE_TAGS_KEY, "on");
}

/** The person's own choice in this browser, from the Privacy settings. */
export function setAnalyticsConsent(value: Choice) {
  keepLegacyGoogleTags();
  if (!write(ANALYTICS_CONSENT_KEY, value === "granted" ? "on" : "off")) return;
  notify();
}

export function setCrashReportsConsent(value: Choice) {
  if (!write(CRASH_REPORTS_KEY, value === "granted" ? "on" : "off")) return;
  notify();
}

export function setGoogleTagsConsent(value: Choice) {
  if (!write(GOOGLE_TAGS_KEY, value === "granted" ? "on" : "off")) return;
  notify();
}

/**
 * Copies the signed-in account's choices to this browser. A refusal given to the earlier opt-in
 * prompt in this browser stays until the person turns analytics on here.
 */
export function syncTelemetryFromAccount(account: {
  readonly crashReportsEnabled?: boolean;
  readonly enabled: boolean;
}) {
  const before = [getAnalyticsConsent(), getCrashReportsConsent()].join();
  if (read(ANALYTICS_CONSENT_KEY) !== LEGACY_DENIED) {
    keepLegacyGoogleTags();
    write(ANALYTICS_CONSENT_KEY, account.enabled ? "on" : "off");
  }
  if (account.crashReportsEnabled !== undefined)
    write(CRASH_REPORTS_KEY, account.crashReportsEnabled ? "on" : "off");
  if ([getAnalyticsConsent(), getCrashReportsConsent()].join() !== before)
    notify();
}

function subscribe(listener: () => void) {
  window.addEventListener(CHANGE_EVENT, listener);
  window.addEventListener("storage", listener);
  return () => {
    window.removeEventListener(CHANGE_EVENT, listener);
    window.removeEventListener("storage", listener);
  };
}

/** `null` while rendering on the server, where nothing loads. */
export function useAnalyticsConsent(): AnalyticsConsent {
  return useSyncExternalStore(subscribe, getAnalyticsConsent, () => null);
}

export function useCrashReportsConsent(): AnalyticsConsent {
  return useSyncExternalStore(subscribe, getCrashReportsConsent, () => null);
}

export function useGoogleTagsConsent(): AnalyticsConsent {
  return useSyncExternalStore(subscribe, getGoogleTagsConsent, () => null);
}
