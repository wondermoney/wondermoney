import { readConsentDecision } from "./consent";
import { getLandingSource } from "./landingSource";
import { consentedReferrerClass, forgetReferrerClass } from "./referrerClass";

/**
 * Same project as the app (PostHog project 3621, EU region), so the site's
 * events and the app's signup and activation events can be read side by side.
 * PostHog is on by default, with no banner: a visitor turns it off in the
 * analytics settings (`AnalyticsSettings.tsx`, the footer's "Analytics
 * settings" or `#analytics-settings`), which stops capture, clears PostHog's
 * storage in this browser and is remembered (`consent.ts`), in this site's storage and in the
 * `wm_analytics` cookie it shares with the docs site, whose PostHog cookie it shares too: off on
 * either site is off on both. While it is on, a
 * signup link carries this browser's random PostHog id (`getPostHogVisitorId`,
 * `landingSource.ts`); when the app's analytics are on too, the API links it to
 * the new account, so the visit and the account are one person
 * (`docs/landing-attribution.md`). Every event from a tool or list page also
 * carries its route id as `landing_source`.
 *
 * The key is publishable — it ships in the page bundle either way, exactly like
 * the GTM container id next door in `gtm.ts`. It is inlined rather than read
 * from a Vercel env var so a missing variable cannot silently disable analytics
 * on a deploy; `PUBLIC_POSTHOG_KEY` still overrides it when set.
 */
const POSTHOG_KEY =
  import.meta.env.PUBLIC_POSTHOG_KEY ??
  "phc_KlDfjBgreGCfTKJnwwP5W9I2PEGJsboIKFoedyTHGg4";
/**
 * wonder.money's reverse proxy to PostHog's EU cloud (`apps/posthog-proxy`), so blockers that
 * match posthog.com do not drop the site's events.
 */
const POSTHOG_HOST = "https://e.wonder.money";
const POSTHOG_UI_HOST = "https://eu.posthog.com";

type AnalyticsEnvironment = "production" | "staging" | "development";

/**
 * The deployment this build serves, from Vercel's own setting (`PUBLIC_VERCEL_ENV`, which Vercel
 * exposes to Astro), never from the host: a production deployment is `production`, a preview
 * (the staging deployments) `staging`, anything else `development`. A production build outside
 * Vercel counts as `production`, a dev server as `development`.
 */
export function landingAnalyticsEnvironment(
  vercelEnv: string | undefined,
  productionBuild: boolean,
): AnalyticsEnvironment {
  const value = vercelEnv?.trim().toLowerCase();
  if (value === "production") return "production";
  if (value === "preview" || value === "staging") return "staging";
  if (value) return "development";
  return productionBuild ? "production" : "development";
}

/**
 * On every event the site sends, so the PostHog project (shared with the app, its staging
 * servers and other products) can filter by tag instead of by host. The same three properties
 * as the app's (`packages/shared/lib/analytics/super-properties.ts`).
 */
export const LANDING_SUPER_PROPERTIES = {
  app: "wondermoney",
  surface: "landing",
  environment: landingAnalyticsEnvironment(import.meta.env.PUBLIC_VERCEL_ENV, import.meta.env.PROD),
} as const;

type PostHogClient = Pick<typeof import("posthog-js").default, "getFeatureFlag" | "onFeatureFlags"> & {
  init: (key: string, options: Record<string, unknown>) => void;
  capture: (event: string, properties?: Record<string, unknown>) => void;
  get_distinct_id: () => string;
  opt_in_capturing: () => void;
  opt_out_capturing: () => void;
  reset: () => void;
  set_config: (config: Record<string, unknown>) => void;
};

let client: PostHogClient | null = null;
let loading: Promise<void> | null = null;
const clientReady = new Set<(instance: PostHogClient) => void>();

/**
 * Events fired between the page loading and the module finishing its network
 * fetch. Small, but dropping them would silently lose exactly the events most
 * worth having — the first CTA click of a session often lands in that window.
 */
const pending: Array<[string, Record<string, unknown> | undefined]> = [];

function flushPending(): void {
  if (!client) return;
  while (pending.length > 0) {
    const queued = pending.shift();
    if (queued) client.capture(queued[0], queued[1]);
  }
}

/**
 * Whether a storage key or cookie name is PostHog's: `ph_<key>_posthog` and its session and
 * window keys, and the `__ph_opt_in_out_<key>` flag.
 */
function isPostHogStorageName(name: string): boolean {
  return name.startsWith("ph_") || name.startsWith("__ph_") || name.includes(POSTHOG_KEY);
}

function clearStorage(storage: Storage): void {
  const names: string[] = [];
  for (let index = 0; index < storage.length; index += 1) {
    const name = storage.key(index);
    if (name && isPostHogStorageName(name)) names.push(name);
  }
  for (const name of names) storage.removeItem(name);
}

/**
 * Removes everything PostHog keeps in this browser: its local and session storage, and its
 * cookies on this host and on the parent domain it sets them on (`.wonder.money`).
 */
export function clearPostHogStorage(win: Window = window): void {
  for (const storage of [() => win.localStorage, () => win.sessionStorage]) {
    try {
      clearStorage(storage());
    } catch {
      // Blocked storage holds nothing of PostHog's.
    }
  }
  try {
    const host = win.location.hostname;
    const domains = ["", host, `.${host}`, `.${host.split(".").slice(-2).join(".")}`];
    for (const cookie of win.document.cookie.split(";")) {
      const name = cookie.split("=")[0]?.trim();
      if (!name || !isPostHogStorageName(name)) continue;
      for (const domain of domains) {
        win.document.cookie = `${name}=; Max-Age=0; path=/${domain ? `; domain=${domain}` : ""}`;
      }
    }
  } catch {
    // No cookies to clear.
  }
}

/**
 * Mirrors `applyTrackingConsent` in `gtm.ts`, and is called from the same two
 * places in `AnalyticsSettings` — on mount and on save.
 *
 * Analytics is on unless the visitor turned it off (`consent.ts`). `posthog-js`
 * is imported dynamically rather than at module scope so that a visitor who
 * turned it off never downloads or executes it again.
 */
export function applyPostHogConsent(consent: { analytics: boolean }): void {
  if (typeof window === "undefined") return;

  if (!consent.analytics) {
    // Turned off: drop anything still queued so it cannot be sent later, stop
    // capturing and storing, and leave nothing of PostHog's in the browser. For
    // the rest of this page `before_send` drops anything still captured (it
    // re-reads the choice); later pages do not load PostHog at all.
    pending.length = 0;
    if (client) {
      client.reset();
      client.opt_out_capturing();
      client.set_config({ disable_persistence: true });
    }
    clearPostHogStorage();
    forgetReferrerClass();
    return;
  }

  if (client) {
    client.set_config({ disable_persistence: false });
    client.opt_in_capturing();
    flushPending();
    return;
  }
  if (loading) return;

  loading = import("posthog-js")
    .then(({ default: posthog }) => {
      // Turned off while the module was on its way: start nothing.
      if (!readConsentDecision(window.localStorage).purposes.analytics) {
        loading = null;
        return;
      }
      posthog.init(POSTHOG_KEY, {
        api_host: POSTHOG_HOST,
        ui_host: POSTHOG_UI_HOST,
        // This is a multi-page Astro site, so every navigation is a real page
        // load and PostHog's own pageview capture is correct here. The app sets
        // this to false because Next.js routes client-side and captures manually.
        capture_pageview: true,
        // Not enabled on a public marketing site: analytics on by default is not
        // a reason to replay anyone's session.
        disable_session_recording: true,
        // The site runs no PostHog surveys, so the surveys extension is never needed: without
        // this, PostHog fetches its external `surveys.js` module (~39 KiB) from the API host on
        // every page where analytics is on.
        disable_surveys: true,
        // PostHog drops events from anything it considers a bot, and it counts
        // `navigator.webdriver` — which every automated browser sets — as one
        // signal. Keeping the filter on in production is right for a public
        // marketing page that crawlers hit constantly; leaving it on in dev
        // makes the integration impossible to verify locally, because captures
        // are silently discarded while init still looks perfectly healthy.
        opt_out_useragent_filter: import.meta.env.DEV,
        // The tool or list page's route id on every event it sends, the automatic
        // page view included: a page's visits, uses and next-step clicks group by it,
        // whatever the locale's slug.
        // Nothing at all once the visitor turned analytics off, even in another tab.
        // Where the visit came from, as a coarse class (`referrerClass.ts`), on every event of
        // every page. PostHog's own `$referrer`, `$referring_domain` and `utm_*` properties are
        // left as they were.
        // The URL's fragment is dropped: a tool's share link carries the visitor's inputs there
        // (the electricity comparator's bill and consumption), and an anchor says nothing useful.
        // Every event carries `app`, `surface` and `environment` (`LANDING_SUPER_PROPERTIES`).
        before_send: (event) => {
          if (!readConsentDecision(window.localStorage).purposes.analytics) return null;
          if (event) Object.assign(event.properties, LANDING_SUPER_PROPERTIES);
          const source = getLandingSource();
          if (event && source) event.properties.landing_source = source;
          const referrerClass = consentedReferrerClass();
          if (event && referrerClass) event.properties.referrer_class = referrerClass;
          const url = event?.properties.$current_url;
          if (typeof url === "string" && url.includes("#")) event!.properties.$current_url = url.slice(0, url.indexOf("#"));
          return event;
        },
        debug: import.meta.env.DEV,
      });
      client = posthog as unknown as PostHogClient;
      flushPending();
      for (const connect of clientReady) connect(client);
      clientReady.clear();
    })
    .catch(() => {
      // Blocked by an extension, offline, or the CDN is down. Analytics is not
      // worth breaking a page over, so this stays silent and retryable.
      loading = null;
    });
}

/**
 * The choice is re-read per call rather than trusted from init, matching
 * `pushGtmEvent`. A visitor can turn analytics off in another tab, and the
 * cheapest correct thing is to check the source of truth every time.
 */
export function capturePostHogEvent(
  event: string,
  properties?: Record<string, unknown>,
): void {
  if (typeof window === "undefined") return;
  if (!readConsentDecision(window.localStorage).purposes.analytics) return;
  if (!client) {
    pending.push([event, properties]);
    return;
  }
  client.capture(event, properties);
}

/**
 * This browser's random PostHog id, for a signup link to carry (`landingSource.ts`), or
 * undefined while analytics is off or before PostHog has loaded: no id exists with it off.
 */
export function getPostHogVisitorId(): string | undefined {
  if (typeof window === "undefined" || !client) return undefined;
  if (!readConsentDecision(window.localStorage).purposes.analytics) return undefined;
  try {
    return client.get_distinct_id() || undefined;
  } catch {
    return undefined;
  }
}

/** Watches a flag without reporting exposure before its variant is rendered. */
export function subscribeToPostHogVariant(
  key: string,
  onVariant: (variant: string | undefined) => void,
): () => void {
  let unsubscribe: (() => void) | undefined;
  const connect = (instance: PostHogClient) => {
    unsubscribe = instance.onFeatureFlags((_flags, variants, context) => {
      const variant = variants[key];
      onVariant(
        !context?.errorsLoading &&
        readConsentDecision(window.localStorage).purposes.analytics &&
        typeof variant === "string"
          ? variant
          : undefined,
      );
    });
  };
  if (client) connect(client);
  else clientReady.add(connect);
  return () => {
    clientReady.delete(connect);
    unsubscribe?.();
  };
}

export function recordPostHogVariantExposure(key: string, variant: string): void {
  if (!client || !readConsentDecision(window.localStorage).purposes.analytics) return;
  if (client.getFeatureFlag(key, { send_event: false }) === variant) {
    client.getFeatureFlag(key);
  }
}
