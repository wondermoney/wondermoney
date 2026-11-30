import * as Sentry from "@sentry/nextjs";

import { getCrashReportsConsent } from "@/lib/analytics/consent";
import { instanceConfig } from "@/lib/instance";
import {
  SENTRY_DATA_COLLECTION,
  SENTRY_URL_QUERY_PARAMS,
} from "@/lib/utils/sentry-data-collection";

const WKWEBVIEW_BRIDGE_NOISE =
  "undefined is not an object (evaluating 'window.webkit.messageHandlers')";

function isKnownWKWebViewBridgeNoise(event: Sentry.Event): boolean {
  const exception = event.exception?.values?.[0];

  return (
    exception?.type === "TypeError" &&
    (exception?.value === WKWEBVIEW_BRIDGE_NOISE ||
      event.message === WKWEBVIEW_BRIDGE_NOISE)
  );
}

const KEPT_QUERY_PARAMS: ReadonlySet<string> = new Set(SENTRY_URL_QUERY_PARAMS);
const BREADCRUMB_URL_KEYS = ["url", "from", "to"] as const;
const PLACEHOLDER_ORIGIN = "http://breadcrumb.invalid";

/**
 * A breadcrumb URL without its fragment and without any query parameter but the paging ones.
 * `dataCollection.urlQueryParams` covers the event's request, not the breadcrumbs, and a page's
 * address can hold a token (`/unsubscribe?token=…`, `/join?token=…`). Relative URLs stay relative.
 */
export function scrubBreadcrumbUrl(value: string): string {
  let url: URL;
  try {
    url = new URL(value, PLACEHOLDER_ORIGIN);
  } catch {
    return value.replace(/[?#].*$/su, "");
  }
  const kept = new URLSearchParams();
  for (const [name, param] of url.searchParams) {
    if (KEPT_QUERY_PARAMS.has(name.toLowerCase())) kept.append(name, param);
  }
  url.search = kept.toString();
  url.hash = "";
  const text = url.toString();
  return text.startsWith(PLACEHOLDER_ORIGIN) && !value.startsWith(PLACEHOLDER_ORIGIN)
    ? text.slice(PLACEHOLDER_ORIGIN.length)
    : text;
}

/** Drops query strings from the URLs fetch, XHR and navigation breadcrumbs record. */
export function scrubBreadcrumb(breadcrumb: Sentry.Breadcrumb): Sentry.Breadcrumb {
  const data = breadcrumb.data;
  if (!data) return breadcrumb;
  const scrubbed = { ...data };
  for (const key of BREADCRUMB_URL_KEYS) {
    const value = scrubbed[key];
    if (typeof value === "string") scrubbed[key] = scrubBreadcrumbUrl(value);
  }
  return { ...breadcrumb, data: scrubbed };
}

export function captureClientException(
  ...args: Parameters<typeof Sentry.captureException>
) {
  return Sentry.captureException(...args);
}

export function captureClientMessage(
  ...args: Parameters<typeof Sentry.captureMessage>
) {
  return Sentry.captureMessage(...args);
}

export function captureRouterTransitionStart(
  ...args: Parameters<typeof Sentry.captureRouterTransitionStart>
) {
  return Sentry.captureRouterTransitionStart(...args);
}

let started = false;

// One replay integration for the page: Sentry refuses a second instance, so starting again after
// crash reports were turned off and on reuses this one.
const replay = Sentry.replayIntegration({
  // Screens show balances and transactions: text and inputs never leave the browser.
  maskAllText: true,
  maskAllInputs: true,
  blockAllMedia: true,
});

/**
 * Starts Sentry in this browser. Crash reports are on unless the person turned them off in
 * Settings › Privacy (`lib/analytics/consent.ts`): the choice is read again for every event, so
 * nothing leaves once it is off, and `stopClientSentry` closes the client and its error replay.
 */
export function initClientSentry() {
  if (started) return;
  Sentry.init({
    dsn: instanceConfig.sentryDsn ?? undefined,

    dataCollection: SENTRY_DATA_COLLECTION,
    tracesSampleRate: 0.8,
    debug: false,
    // Replays only around an error, never of whole sessions.
    replaysOnErrorSampleRate: 1.0,
    replaysSessionSampleRate: 0,
    beforeBreadcrumb: scrubBreadcrumb,
    beforeSend(event) {
      if (getCrashReportsConsent() !== "granted") return null;
      // iOS WKWebView bridge noise from third-party/injected code; do not broaden.
      return isKnownWKWebViewBridgeNoise(event) ? null : event;
    },
    beforeSendTransaction(event) {
      return getCrashReportsConsent() === "granted" ? event : null;
    },
    integrations: [replay],
    enabled: true,
  });
  started = true;
}

/** Crash reports were turned off: no more events, and the error replay buffer is dropped. */
export async function stopClientSentry() {
  if (!started) return;
  started = false;
  await Sentry.getReplay()?.stop();
  await Sentry.getClient()?.close();
}
