import { instanceConfig } from "@/lib/instance";

/** Docs pages the app links to, by path under the docs site's `/<locale>/docs/`. */
const DOCS_PAGES = {
  accountsTransactions: "accounts-transactions",
  connectBankAccount: "accounts-transactions/connect-bank-account",
  enableBankingSetup: "start-here/connect-first-bank-account",
  portfolioMetrics: "portfolio-investments/portfolio-metrics-explained",
  selfHosting: "self-hosting",
  whatsNew: "whats-new",
} as const;

export type DocsLinkKey = keyof typeof DOCS_PAGES;

/** The languages the docs site is written in. */
export type DocsLocale = "de" | "en" | "es" | "fr" | "it" | "pt";

/** Docs languages that are translated page by page; the docs show the English page for the rest. */
const PARTIAL_DOCS_LOCALES: readonly DocsLocale[] = ["de", "fr", "it"];

/** The docs site's locale for an app locale: English for a language the docs do not have. */
export function docsLocaleFor(locale: string): DocsLocale {
  return ["de", "es", "fr", "it", "pt"].includes(locale) ? (locale as DocsLocale) : "en";
}

/**
 * The URL of a docs page (`self-hosting/configure#email`) for an app locale.
 *
 * Italian, German and French go through `/en/docs/...?lang=it`: the docs site sends that to the page in
 * that language, and a docs site without the language yet (it is deployed on its own, before or
 * after the app) answers with the English page, where `/it/docs/...` would be a 404. The pages in
 * these languages have the English headings' anchors, so an anchor works on both.
 */
export function docsPageUrl(
  page: string,
  locale: string,
  docsUrl: string = instanceConfig.docsUrl,
): string {
  const base = docsUrl.replace(/\/+$/u, "");
  const docsLocale = docsLocaleFor(locale);
  if (!PARTIAL_DOCS_LOCALES.includes(docsLocale)) return `${base}/${docsLocale}/docs/${page}`;
  const [path, anchor] = page.split("#");
  return `${base}/en/docs/${path}?lang=${docsLocale}${anchor ? `#${anchor}` : ""}`;
}

/** The docs site's front page, in the app's language rather than the browser's. */
export function docsHomeUrl(locale: string): string {
  return `${instanceConfig.docsUrl.replace(/\/+$/u, "")}/?lang=${docsLocaleFor(locale)}`;
}

/** The docs page that walks through setting up an Enable Banking application and key. */
export function enableBankingSetupDocsUrl(locale: string): string {
  return getDocsLink("enableBankingSetup", locale);
}

export function getDocsLink(key: DocsLinkKey, locale: string): string {
  return docsPageUrl(DOCS_PAGES[key], locale);
}

/** The docs site redirects /en, /it, /de and /fr legal links to the English originals.
 * A server's own policy can be in any language. */
export function legalLinkSuffix(url: string | null, locale: string, inEnglish: string): string {
  if (!url || locale === "en") return "";
  const english = /^https:\/\/docs\.wonder\.money\/(?:(?:de|en|fr|it)\/)?about\/(?:privacy-policy|terms-of-service)\/?(?:[?#]|$)/u;
  return english.test(url) ? ` (${inEnglish})` : "";
}
