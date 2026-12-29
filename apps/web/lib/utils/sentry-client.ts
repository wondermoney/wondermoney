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
 * API paths that carry a secret in the path rather than the query: accepting a household invite
 * (`POST /v1/household/invites/:token/accept`). Only that route: the other invite routes name the
 * invite by its numeric id (`/invites/:id`, `/invites/:id/resend`), and the public lookup,
 * `/invites/validate`, takes its token in the query.
 */
const TOKEN_PATH_SEGMENTS: readonly RegExp[] = [
  /(\/household\/invites\/)[^/]+(?=\/accept(?:$|[/?#]))/u,
];

/** URLs and absolute paths inside free text, such as a console message, up to the next space or quote. */
const URL_IN_TEXT = /(?:\bhttps?:\/\/|(?<![\w.:/])\/)[^\s"'<>()`]*/giu;

/**
 * A breadcrumb URL without its fragment, without any query parameter but the paging ones, and
 * with a token in the path replaced. `dataCollection.urlQueryParams` covers the event's request,
 * not the breadcrumbs, and a page's address can hold a token (`/unsubscribe?token=…`,
 * `/join?token=…`, `/auth/reset?token=…`, `/auth/login?inviteToken=…`). Relative URLs stay
 * relative.
 */
export function scrubBreadcrumbUrl(value: string): string {
  let url: URL;
  try {
    url = new URL(value, PLACEHOLDER_ORIGIN);
  } catch {
    return redactTokenPaths(value.replace(/[?#].*$/su, ""));
  }
  const kept = new URLSearchParams();
  for (const [name, param] of url.searchParams) {
    if (KEPT_QUERY_PARAMS.has(name.toLowerCase())) kept.append(name, param);
  }
  url.search = kept.toString();
  url.hash = "";
  url.pathname = redactTokenPaths(url.pathname);
  const text = url.toString();
  return text.startsWith(PLACEHOLDER_ORIGIN) && !value.startsWith(PLACEHOLDER_ORIGIN)
    ? text.slice(PLACEHOLDER_ORIGIN.length)
    : text;
}

function redactTokenPaths(path: string): string {
  return TOKEN_PATH_SEGMENTS.reduce((scrubbed, pattern) => scrubbed.replace(pattern, "$1[token]"), path);
}

/** Free text (a console message) with every URL or path in it scrubbed as above. */
export function scrubUrlsInText(text: string): string {
  return text.replace(URL_IN_TEXT, (url) => scrubBreadcrumbUrl(url));
}

/**
 * Scrubs the URLs every breadcrumb can hold: fetch and XHR `url`, navigation `from` and `to`, and
 * any URL written into a message or a logged string (console breadcrumbs). It is the client's
 * `beforeBreadcrumb`, so it sees every breadcrumb before it is stored, whatever records it.
 */
export function scrubBreadcrumb(breadcrumb: Sentry.Breadcrumb): Sentry.Breadcrumb {
  const scrubbed: Sentry.Breadcrumb = { ...breadcrumb };
  if (typeof breadcrumb.message === "string") {
    scrubbed.message = scrubUrlsInText(breadcrumb.message);
  }
  const data = breadcrumb.data;
  if (data) {
    const scrubbedData = { ...data };
    for (const key of BREADCRUMB_URL_KEYS) {
      const value = scrubbedData[key];
      if (typeof value === "string") scrubbedData[key] = scrubBreadcrumbUrl(value);
    }
    if (Array.isArray(scrubbedData.arguments)) {
      scrubbedData.arguments = scrubbedData.arguments.map((argument: unknown) =>
        typeof argument === "string" ? scrubUrlsInText(argument) : argument,
      );
    }
    scrubbed.data = scrubbedData;
  }
  return scrubbed;
}

/** A span as `beforeSendSpan` receives it: Sentry 11 streams spans, one by one. */
type StreamedSpan = Parameters<NonNullable<Sentry.BrowserOptions["beforeSendSpan"]>>[0];

/**
 * Scrubs a span before it is sent: its name and every URL in its attributes (`url.full`, and any
 * other), as for breadcrumbs. The SDK filters a span URL's query by `dataCollection`, but keeps a
 * token in the path (`POST /v1/household/invites/:token/accept`). Sentry 11 streams spans by
 * default, so it is this callback, not `beforeSendTransaction`, that sees every span.
 */
export function scrubSpan(span: StreamedSpan): StreamedSpan {
  const attributes: Record<string, unknown> = { ...span.attributes };
  for (const [key, value] of Object.entries(attributes)) {
    if (typeof value === "string") {
      attributes[key] = scrubUrlsInText(value);
    } else if (isAttributeObject(value) && typeof value.value === "string") {
      attributes[key] = { ...value, value: scrubUrlsInText(value.value) };
    }
  }
  return { ...span, name: scrubUrlsInText(span.name), attributes: attributes as StreamedSpan["attributes"] };
}

function isAttributeObject(value: unknown): value is { value: unknown } {
  return typeof value === "object" && value !== null && "value" in value;
}

/**
 * The pages whose address carries a secret, with or without the locale: a household invite
 * (`/join?token=…`), an unsubscribe link (`/unsubscribe?token=…`), a password reset
 * (`/auth/reset?token=…`) and the OAuth consent step, whose query is the authorization request the
 * API signed for an app such as ChatGPT (`/oauth/consent?client_id=…&sig=…`). An email
 * verification link has no page here: it opens the API, which redirects to the app without its
 * token.
 */
const TOKEN_PAGE_PATH =
  /^\/(?:[a-z]{2}(?:-[a-z]{2,4})?\/)?(?:join|unsubscribe|auth\/reset|oauth\/consent)\/?$/iu;

/**
 * Whether a page's address may hold a secret: a token page, or a page whose query names or holds
 * a token or a token page, such as the sign-in that returns to an invite
 * (`/auth/login?next=/en/join?token=…`) or to the OAuth consent step
 * (`/auth/login?next=/en/oauth/consent?…`).
 */
export function isTokenPage(url: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(url, PLACEHOLDER_ORIGIN);
  } catch {
    return true;
  }
  if (TOKEN_PAGE_PATH.test(parsed.pathname)) return true;
  for (const [name, value] of parsed.searchParams) {
    if (/token/iu.test(name) || /token/iu.test(value)) return true;
    if (value.startsWith("/") && isTokenPage(value.replace(/[?#].*$/su, ""))) return true;
  }
  return false;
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

/** Next.js calls this as a client-side navigation starts, before the new page renders. */
export function captureRouterTransitionStart(
  ...args: Parameters<typeof Sentry.captureRouterTransitionStart>
) {
  stopReplayOnTokenPage(args[0]);
  return Sentry.captureRouterTransitionStart(...args);
}

/** Whether `Sentry.init` has run in this page load: the client is started once and never closed. */
let initialized = false;
/**
 * Whether crash reports are on for this page: set by `initClientSentry`, which runs only once the
 * switch is on and the account's choice is known, and cleared by `stopClientSentry`. Before the
 * first start, while the account's choice is still awaited (`useTelemetryHold`), it is false.
 */
let reporting = false;

/** Whether anything may leave for Sentry now: crash reports on here, and still on in storage. */
function mayReport(): boolean {
  return reporting && getCrashReportsConsent() === "granted";
}

type TransportFactory = NonNullable<Sentry.BrowserOptions["transport"]>;

/**
 * The one gate on everything this client sends: errors, spans (Sentry 11 streams them, so no
 * `beforeSendTransaction` sees them), replays, sessions and client reports all leave as envelopes
 * through the transport, and it drops every envelope while crash reports are not on. It reads the
 * stored switch for each envelope, so turning crash reports off holds everything back at once,
 * before `stopClientSentry` has run, in this tab and in any other. A dropped envelope answers
 * without a status, so the SDK does not take an error as sent and start sending its replay.
 */
export const gatedTransport: TransportFactory = (options) => {
  const transport = Sentry.makeFetchTransport(options);
  return {
    ...transport,
    send: (envelope) => (mayReport() ? transport.send(envelope) : Promise.resolve({})),
  };
};

// One replay integration for the page: Sentry refuses a second instance.
const replay = Sentry.replayIntegration({
  // Screens show balances and transactions: text and inputs never leave the browser.
  maskAllText: true,
  maskAllInputs: true,
  blockAllMedia: true,
});

/**
 * Stops the error replay for the rest of this page load when the page is a token page. A replay
 * keeps the page's address and its links' targets (masking covers text and inputs only), and the
 * buffer around an error spans the pages before it, so nothing recorded there or before may be
 * sent: `flush: false` drops the buffer instead of sending it. The next full page load records
 * again, as does turning crash reports off and on again on another page (`initClientSentry`),
 * which starts an empty buffer. Called as the app starts, as a client-side navigation starts, and
 * for every change of address (the navigation breadcrumb), so a token page never reaches a replay.
 */
function stopReplayOnTokenPage(url: unknown) {
  if (typeof url === "string" && isTokenPage(url)) void replay.stop({ flush: false });
}

/**
 * Starts Sentry in this browser, or turns crash reports on again. Crash reports are on unless the
 * person turned them off in Settings › Privacy (`lib/analytics/consent.ts`); `stopClientSentry`
 * turns them off. Turned on again in the same page load, the client started before carries on and
 * the error replay starts buffering again, from that moment, unless the page is a token page.
 * Nothing recorded while they were off is sent, but for a span still open at that moment, such as
 * the request that saves the switch, which is sent when it ends.
 */
export function initClientSentry() {
  if (reporting) return;
  if (initialized) {
    // Spans that ended while crash reports were off still wait in the SDK's buffer: send them
    // through the closed gate first, which drops them. The SDK hands them to the transport
    // synchronously as the flush starts.
    void Sentry.flush(0);
    reporting = true;
    if (!isTokenPage(globalThis.location?.href ?? "")) replay.startBuffering();
    return;
  }
  Sentry.init({
    dsn: instanceConfig.sentryDsn ?? undefined,
    release: process.env.PKG_SENTRY_RELEASE || undefined,

    dataCollection: SENTRY_DATA_COLLECTION,
    tracesSampleRate: 0.8,
    debug: false,
    // Replays only around an error, never of whole sessions.
    replaysOnErrorSampleRate: 1.0,
    replaysSessionSampleRate: 0,
    transport: gatedTransport,
    beforeBreadcrumb(breadcrumb) {
      if (breadcrumb.category === "navigation") stopReplayOnTokenPage(breadcrumb.data?.to);
      // Nothing is kept while crash reports are off, to be sent with an error once they are on.
      return mayReport() ? scrubBreadcrumb(breadcrumb) : null;
    },
    beforeSendSpan: scrubSpan,
    beforeSend(event) {
      // iOS WKWebView bridge noise from third-party/injected code; do not broaden.
      return isKnownWKWebViewBridgeNoise(event) ? null : event;
    },
    integrations: [replay],
    enabled: true,
  });
  initialized = true;
  reporting = true;
  stopReplayOnTokenPage(globalThis.location?.href);
}

/**
 * Crash reports were turned off: the transport sends nothing more and the error replay stops,
 * dropping its buffer. The client stays, so that turning them on again in this page load starts
 * the replay again (Sentry sets an integration up once per page, so a new client would have none).
 */
export async function stopClientSentry() {
  if (!reporting) return;
  reporting = false;
  // Without sending what is buffered: the person just withdrew their consent.
  await replay.stop({ flush: false });
}
