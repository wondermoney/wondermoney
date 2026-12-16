/**
 * Usage analytics on the docs site: PostHog page views, on by default with no banner, as on the
 * wonder.money website, and turned off in the site's own **Analytics settings**
 * (`components/analytics.tsx`). PostHog is set up as on the website (`apps/landing/src/lib/posthog.ts`):
 * its random identifier lives in a cookie on `.wonder.money` and in the browser's storage, for up to
 * a year, so a visit that goes from the website to these docs and on to a signup is one visitor.
 * Turning analytics off deletes PostHog's cookie and storage (`clearPostHogStorage`); the visitor's
 * choice is kept in `localStorage` under `DOCS_ANALYTICS_CHOICE_KEY` and in the `wm_analytics`
 * cookie shared with the website (`ANALYTICS_CHOICE_COOKIE`).
 *
 * This module is the pure part (no React, no PostHog): the choice, the environment, what each
 * event may carry and the storage to clear. The same project as the website and the app (EU
 * region), whose key is public: it ships in the page bundle either way.
 */

export const POSTHOG_KEY =
  process.env.NEXT_PUBLIC_POSTHOG_KEY || 'phc_KlDfjBgreGCfTKJnwwP5W9I2PEGJsboIKFoedyTHGg4';
/**
 * wonder.money's reverse proxy to PostHog's EU cloud (`apps/posthog-proxy`), so blockers that
 * match posthog.com do not drop these page views.
 */
export const POSTHOG_HOST = 'https://e.wonder.money';
export const POSTHOG_UI_HOST = 'https://eu.posthog.com';

/** The visitor's choice: `off` once they turned analytics off; anything else (nothing stored) is on. */
export const DOCS_ANALYTICS_CHOICE_KEY = 'wondermoney.docs.analytics.v1';

/** Fired on this window when the choice changes, so the loader applies it without a reload. */
export const DOCS_ANALYTICS_CHOICE_EVENT = 'wondermoney:docs-analytics-choice';

type ChoiceStorage = Pick<Storage, 'getItem' | 'setItem'>;
type CookieDocument = Pick<Document, 'cookie'> & { location?: Pick<Location, 'hostname' | 'protocol'> };

/**
 * The analytics choice this site shares with the wonder.money website, which shares PostHog's
 * cookie and so one visitor: a first-party cookie on `.wonder.money` holding only `on` or `off`
 * (host-only on any other host, such as a dev server or a preview). The rule, the same on both
 * sites (`apps/landing/src/lib/consent.ts`): the cookie, when present, wins over this site's
 * stored choice; when it is absent, the stored choice decides; saving a choice writes both. So
 * turning analytics off on either site turns it off on both, and back on, on either, on both.
 */
export const ANALYTICS_CHOICE_COOKIE = 'wm_analytics';
const ANALYTICS_CHOICE_COOKIE_MAX_AGE = 365 * 24 * 60 * 60;
const SHARED_DOMAIN = 'wonder.money';

function defaultDocument(): CookieDocument | undefined {
  return typeof document === 'undefined' ? undefined : document;
}

/** The shared choice: `on`, `off`, or null when no site has saved one (or cookies are blocked). */
export function readAnalyticsChoiceCookie(doc: CookieDocument | undefined = defaultDocument()): 'off' | 'on' | null {
  try {
    for (const part of doc?.cookie.split(';') ?? []) {
      const [name, value] = part.trim().split('=');
      if (name === ANALYTICS_CHOICE_COOKIE && (value === 'on' || value === 'off')) return value;
    }
  } catch {
    // Blocked cookies hold no choice.
  }
  return null;
}

export function writeAnalyticsChoiceCookie(enabled: boolean, doc: CookieDocument | undefined = defaultDocument()): void {
  if (!doc) return;
  try {
    const host = doc.location?.hostname ?? '';
    const shared = host === SHARED_DOMAIN || host.endsWith(`.${SHARED_DOMAIN}`);
    const secure = doc.location?.protocol === 'https:';
    doc.cookie = `${ANALYTICS_CHOICE_COOKIE}=${enabled ? 'on' : 'off'}; Path=/; Max-Age=${ANALYTICS_CHOICE_COOKIE_MAX_AGE}; SameSite=Lax${shared ? `; Domain=.${SHARED_DOMAIN}` : ''}${secure ? '; Secure' : ''}`;
  } catch {
    // Blocked cookies: the choice stays this site's.
  }
}

/**
 * Whether analytics is on: the shared cookie when it holds a choice, else this site's own (on
 * unless the visitor turned it off, or when storage cannot be read).
 */
export function readAnalyticsChoice(storage: ChoiceStorage | undefined, doc: CookieDocument | undefined = defaultDocument()): boolean {
  const shared = readAnalyticsChoiceCookie(doc);
  if (shared !== null) return shared === 'on';
  try {
    return storage?.getItem(DOCS_ANALYTICS_CHOICE_KEY) !== 'off';
  } catch {
    // Blocked storage: no choice could have been kept, so the default stands.
    return true;
  }
}

/** Saves the choice in this site's storage and in the cookie shared with the website. */
export function writeAnalyticsChoice(storage: ChoiceStorage | undefined, enabled: boolean, doc: CookieDocument | undefined = defaultDocument()): void {
  writeAnalyticsChoiceCookie(enabled, doc);
  try {
    storage?.setItem(DOCS_ANALYTICS_CHOICE_KEY, enabled ? 'on' : 'off');
  } catch {
    // Blocked storage: the cookie still carries it.
  }
}

export type AnalyticsEnvironment = 'production' | 'staging' | 'development';

/**
 * The deployment, from Vercel's setting (`NEXT_PUBLIC_VERCEL_ENV`), never the host: production is
 * `production`, a preview `staging`, development `development`. Outside Vercel, a production build
 * is `production` and anything else `development`.
 */
export function docsAnalyticsEnvironment(vercelEnv: string | undefined, nodeEnv: string | undefined): AnalyticsEnvironment {
  const value = vercelEnv?.trim().toLowerCase();
  if (value === 'production') return 'production';
  if (value === 'preview' || value === 'staging') return 'staging';
  if (value) return 'development';
  return nodeEnv === 'production' ? 'production' : 'development';
}

/**
 * On every event, so the PostHog project (shared with the app, its staging servers and other
 * products) can filter by tag instead of by host: the same three properties as the app's
 * (`packages/shared/lib/analytics/super-properties.ts`).
 */
export const DOCS_SUPER_PROPERTIES = {
  app: 'wondermoney',
  surface: 'docs',
  environment: docsAnalyticsEnvironment(process.env.NEXT_PUBLIC_VERCEL_ENV, process.env.NODE_ENV),
} as const;

/** PostHog's own properties that hold this site's address (the current page, the first, the previous). */
const PAGE_URL_KEY = /^\$(?:initial_|session_entry_|prev_pageview_)?(?:current_)?url$/u;

/** A page address without its query or fragment: a search query or an anchor says nothing we need. */
export function withoutQueryOrFragment(url: string): string {
  const end = url.search(/[?#]/u);
  return end === -1 ? url : url.slice(0, end);
}

/**
 * The event as it may leave the browser, or null to drop it: nothing at all once the visitor turned
 * analytics off (re-read per event, so another tab's choice counts), otherwise tagged with
 * `DOCS_SUPER_PROPERTIES` and with every page address cut to its path.
 */
export function prepareDocsEvent<E extends { properties: Record<string, unknown> }>(event: E | null, analyticsOn: boolean): E | null {
  if (!event || !analyticsOn) return null;
  for (const [key, value] of Object.entries(event.properties)) {
    if (typeof value === 'string' && PAGE_URL_KEY.test(key)) event.properties[key] = withoutQueryOrFragment(value);
  }
  Object.assign(event.properties, DOCS_SUPER_PROPERTIES);
  return event;
}

/** Whether this build sends analytics at all: a production build (not `next dev`) with a key. */
export function isDocsAnalyticsBuild(): boolean {
  return process.env.NODE_ENV === 'production' && POSTHOG_KEY.length > 0;
}

/**
 * Whether a storage key or cookie name is PostHog's: `ph_<key>_posthog` and its session and
 * window keys, and the `__ph_opt_in_out_<key>` flag (as on the website).
 */
function isPostHogStorageName(name: string): boolean {
  return name.startsWith('ph_') || name.startsWith('__ph_') || name.includes(POSTHOG_KEY);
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
 * Removes everything PostHog keeps in this browser, as the website does when analytics is turned
 * off: its local and session storage, and its cookies on this host and on the parent domain it
 * sets them on (`.wonder.money`), which the website shares.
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
    const domains = ['', host, `.${host}`, `.${host.split('.').slice(-2).join('.')}`];
    for (const cookie of win.document.cookie.split(';')) {
      const name = cookie.split('=')[0]?.trim();
      if (!name || !isPostHogStorageName(name)) continue;
      for (const domain of domains) {
        win.document.cookie = `${name}=; Max-Age=0; path=/${domain ? `; domain=${domain}` : ''}`;
      }
    }
  } catch {
    // No cookies to clear.
  }
}
