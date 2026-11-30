import { readConsentDecision } from "./consent";
import { capturePostHogEvent } from "./posthog";

declare global {
  interface Window {
    dataLayer?: unknown[];
    gtag?: (...args: unknown[]) => void;
  }
}

const GTM_ID = "GTM-MGJJLRNH";
const GTM_SCRIPT_ID = "wondermoney-gtm";

type GtmEvent = {
  event: string;
  [key: string]: unknown;
};

/**
 * Fans out to PostHog as well as the dataLayer, each under its own choice
 * (`consent.ts`): PostHog while analytics is on (the default), the dataLayer
 * only while the visitor has turned Advertising on with analytics, since that is what loads
 * Google Tag Manager. Nothing is queued in the dataLayer before that, so
 * turning Advertising on later hands Google no earlier events.
 *
 * Every CTA on this site already calls this with `{ event, cta_position,
 * page_type }`, so forwarding here gets PostHog the full set of existing call
 * sites without touching ~30 components — and, more to the point, without the
 * next person having to remember to emit twice. The name stays `pushGtmEvent`
 * because that is what the call sites say; the destination is an
 * implementation detail of this module.
 */
export function pushGtmEvent(payload: GtmEvent): void {
  if (typeof window === "undefined") return;
  const { ads, analytics } = readConsentDecision(window.localStorage).purposes;
  if (ads && analytics) {
    const dataLayer = window.dataLayer ?? [];
    window.dataLayer = dataLayer;
    dataLayer.push(payload);
  }

  const { event, ...properties } = payload;
  capturePostHogEvent(event, properties);
}

type TrackingConsent = {
  readonly analytics: boolean;
  readonly ads: boolean;
};

/**
 * Google Tag Manager loads only once the visitor turns Advertising on in the
 * analytics settings, which is off by default and needs Analytics on: on-by-default analytics on this
 * site is PostHog alone (`posthog.ts`). With it on, Google's analytics and ad
 * signals are granted together; turned off again, they are denied (the page
 * reloads on save to unload tags that already ran, `AnalyticsSettings.tsx`).
 */
export function applyTrackingConsent(consent: TrackingConsent): void {
  if (typeof window === "undefined") return;
  const existingDataLayer = window.dataLayer;
  // Advertising measurement needs analytics on, as in the web app.
  if (!consent.ads || !consent.analytics) {
    if (existingDataLayer) {
      existingDataLayer.push(["consent", "update", {
        analytics_storage: "denied",
        ad_storage: "denied",
        ad_user_data: "denied",
        ad_personalization: "denied",
      }]);
    }
    return;
  }

  const dataLayer = existingDataLayer ?? [];
  window.dataLayer = dataLayer;
  const sendConsent =
    window.gtag ?? ((...args: unknown[]) => dataLayer.push(args));
  sendConsent("consent", "default", {
    analytics_storage: "denied",
    ad_storage: "denied",
    ad_user_data: "denied",
    ad_personalization: "denied",
  });
  sendConsent("consent", "update", {
    analytics_storage: "granted",
    ad_storage: "granted",
    ad_user_data: "granted",
    ad_personalization: "granted",
  });

  if (document.getElementById(GTM_SCRIPT_ID)) return;
  dataLayer.push({ "gtm.start": Date.now(), event: "gtm.js" });
  const script = document.createElement("script");
  script.id = GTM_SCRIPT_ID;
  script.async = true;
  script.src = `https://www.googletagmanager.com/gtm.js?id=${encodeURIComponent(GTM_ID)}`;
  document.head.append(script);
}

/** Returns the page identifier derived from the current URL path (locale prefix stripped). */
export function getPageType(): string {
  if (typeof window === "undefined") return "unknown";
  const pathname = window.location.pathname;
  const withoutLocale = pathname.replace(/^\/(pt|en|es|fr|de|it)(\/|$)/, "/");
  const clean = withoutLocale.replace(/^\//, "").replace(/\/$/, "");
  return clean || "homepage";
}
