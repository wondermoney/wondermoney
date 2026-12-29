import { APP_STORE_URL, PLAY_STORE_URL } from "./appLinks";
import { readConsentDecision } from "./consent";
import { getPageType, pushGtmEvent } from "./gtm";

/**
 * The links to the app's store listings: which one a phone shows, and the tag each carries.
 *
 * A link is an `<a>` inside a `[data-store]` element, inside a `[data-store-position]` one
 * (`StoreLinks.tsx`, `homepage/Faq.astro`). The page's HTML always holds both plain links; the tag
 * is added as one is followed, while the visitor's analytics is on, and says only which page (its
 * id, on `<body data-page-id>`) and which place on it (`docs/landing-attribution.md`).
 */
export type Store = "app_store" | "google_play";

/** Where on the site a store link stands: the `cta_position` of `store_cta_click`. */
export type StoreLinkPosition = "homepage_hero" | "homepage_faq" | "footer";

/** App Store first, as Apple asks. The names are the stores' own and are never translated. */
export const STORES = [
  { id: "app_store", name: "App Store", href: APP_STORE_URL },
  { id: "google_play", name: "Google Play", href: PLAY_STORE_URL },
] as const satisfies ReadonlyArray<{ id: Store; name: string; href: string }>;

/**
 * Run inline in the `<head>` (`Layout.astro`): marks `<html>` with the store of the phone or
 * tablet that opened the page, before the first paint, and `globals.css` hides the other store's
 * links. An iPad that presents itself as a Mac, like any computer, keeps both.
 */
export const PHONE_STORE_SCRIPT = `(function(){var u=navigator.userAgent,s=/iPhone|iPad|iPod/.test(u)?"app_store":/Android/.test(u)?"google_play":"";if(s)document.documentElement.dataset.phoneStore=s})()`;

/**
 * The App Store Connect provider token (`pt`), the one setting that turns the App Store campaign
 * link on: a build without it links the plain listing. It is public (every campaign link shows
 * it); the image workflow passes the repository variable `APP_STORE_PROVIDER_TOKEN` (`COOLIFY.md`).
 */
const APP_STORE_PROVIDER_TOKEN: string | undefined = import.meta.env.PUBLIC_APP_STORE_PROVIDER_TOKEN;

/** App Store Connect takes campaign tokens (`ct`) of up to 30 characters. */
const CAMPAIGN_TOKEN_MAX_LENGTH = 30;

export type StoreLinkTag = Readonly<{ pageId: string; position: string }>;

/**
 * The listing's address, with the tag when there is one:
 * - Google Play: `referrer`, holding `utm_source=<page id>&utm_campaign=<position>`, the two
 *   values Play Console reports on and the installed app can read;
 * - App Store: a campaign link, `ct=<position>.<page id>`, only with a provider token.
 */
export function storeUrl(
  store: Store,
  tag?: StoreLinkTag,
  providerToken: string | undefined = APP_STORE_PROVIDER_TOKEN,
): string {
  const url = new URL(store === "app_store" ? APP_STORE_URL : PLAY_STORE_URL);
  if (!tag) return url.toString();
  if (store === "google_play") {
    url.searchParams.set(
      "referrer",
      new URLSearchParams({ utm_source: tag.pageId, utm_campaign: tag.position }).toString(),
    );
  } else if (providerToken && /^\d+$/.test(providerToken)) {
    url.searchParams.set("pt", providerToken);
    url.searchParams.set("ct", `${tag.position}.${tag.pageId}`.slice(0, CAMPAIGN_TOKEN_MAX_LENGTH));
    url.searchParams.set("mt", "8");
  }
  return url.toString();
}

/**
 * Tags a store link as it is followed (click, middle click, or the context menu's "open in new
 * tab"), reading the analytics choice at that moment like the signup links (`landingSource.ts`),
 * and records a click as `store_cta_click`. One listener on the document, so a link works before
 * its island hydrates and in static markup alike.
 */
export function installStoreLinks(
  doc: Document = document,
  options: Readonly<{ providerToken?: string }> = {},
): void {
  const follow = (event: Event) => {
    const link = (event.target as Element | null)?.closest?.<HTMLAnchorElement>("[data-store] a[href]");
    const store = STORES.find(({ id }) => id === link?.closest<HTMLElement>("[data-store]")?.dataset.store)?.id;
    const position = link?.closest<HTMLElement>("[data-store-position]")?.dataset.storePosition;
    if (!link || !store || !position) return;

    const pageId = doc.body.dataset.pageId;
    const analytics = readConsentDecision(window.localStorage).purposes.analytics;
    link.href = storeUrl(store, analytics && pageId ? { pageId, position } : undefined, options.providerToken);
    if (event.type === "click") {
      pushGtmEvent({ event: "store_cta_click", cta_position: position, page_type: getPageType(), store });
    }
  };

  for (const type of ["click", "auxclick", "contextmenu"]) {
    doc.addEventListener(type, follow, { capture: true });
  }
}
