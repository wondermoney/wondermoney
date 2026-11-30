/**
 * Usage analytics on the docs site: PostHog page views, on by default with no banner, as on the
 * wonder.money website, and turned off in the site's own **Analytics settings**
 * (`components/analytics.tsx`). Unlike the website it is cookieless, like the web app: PostHog
 * keeps its identifier in memory only (`persistence: 'memory'`), so every page load is a new
 * anonymous visitor and nothing of PostHog's is stored in the browser. The only thing kept is the
 * visitor's own choice, in `localStorage` under `DOCS_ANALYTICS_CHOICE_KEY`.
 *
 * This module is the pure part (no React, no PostHog): the choice, the environment and what each
 * event may carry. The same project as the website and the app (EU region), whose key is public:
 * it ships in the page bundle either way.
 */

export const POSTHOG_KEY =
  process.env.NEXT_PUBLIC_POSTHOG_KEY || 'phc_KlDfjBgreGCfTKJnwwP5W9I2PEGJsboIKFoedyTHGg4';
export const POSTHOG_HOST = 'https://eu.posthog.com';

/** The visitor's choice: `off` once they turned analytics off; anything else (nothing stored) is on. */
export const DOCS_ANALYTICS_CHOICE_KEY = 'wondermoney.docs.analytics.v1';

/** Fired on this window when the choice changes, so the loader applies it without a reload. */
export const DOCS_ANALYTICS_CHOICE_EVENT = 'wondermoney:docs-analytics-choice';

type ChoiceStorage = Pick<Storage, 'getItem' | 'setItem'>;

/** Whether analytics is on: true unless the visitor turned it off, or storage cannot be read. */
export function readAnalyticsChoice(storage: ChoiceStorage | undefined): boolean {
  try {
    return storage?.getItem(DOCS_ANALYTICS_CHOICE_KEY) !== 'off';
  } catch {
    // Blocked storage: no choice could have been kept, so the default stands.
    return true;
  }
}

export function writeAnalyticsChoice(storage: ChoiceStorage | undefined, enabled: boolean): void {
  try {
    storage?.setItem(DOCS_ANALYTICS_CHOICE_KEY, enabled ? 'on' : 'off');
  } catch {
    // Blocked storage: the choice applies to this page only.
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
