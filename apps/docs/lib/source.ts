import { docs } from 'collections/server';
import { loader } from 'fumadocs-core/source';
import { lucideIconsPlugin } from 'fumadocs-core/source/lucide-icons';
import { docsContentRoute, docsImageRoute, docsRoute } from './shared';
import { defaultLocale, i18n, isLocale, locales, type Locale } from './i18n';
import { absoluteUrl, docsPath } from './metadata';
import { withDefaultNavigation, withoutEmptySections } from './partial-locale';

const content = docs.toFumadocsSource();
const files = withDefaultNavigation(content.files, defaultLocale);

/**
 * Every page in every locale. A page a locale does not have yet is there too, with the default
 * locale's file standing in (`contentLocale` tells): this is what the pages, the navigation and the
 * search use.
 *
 * See https://fumadocs.dev/docs/headless/source-api for more info
 */
export const source = loader({
  baseUrl: docsRoute,
  i18n,
  source: { ...content, files },
  plugins: [lucideIconsPlugin()],
});

/**
 * Only the pages each locale is written in, for what is offered to search engines and AI
 * assistants: the sitemap, the llms files and the generated images.
 */
export const translatedSource = loader({
  baseUrl: docsRoute,
  i18n: { ...i18n, fallbackLanguage: null },
  source: { ...content, files: withoutEmptySections(files) },
  plugins: [lucideIconsPlugin()],
});

type DocsPage = (typeof source)['$inferPage'];

/** The language a page's text is in: the default locale's when it stands in for a missing one. */
export function contentLocale(page: DocsPage): Locale {
  const locale = page.path.split('/', 1)[0]!;
  return isLocale(locale) ? locale : defaultLocale;
}

/** The locales the page with these slugs is written in. */
export function pageLocales(slugs: string[]): Locale[] {
  return locales.filter((locale) => translatedSource.getPage(slugs, locale) !== undefined);
}

/** The page's public URL: a stand-in's is the page it shows. */
export function canonicalUrl(page: DocsPage): string {
  return absoluteUrl(docsPath(contentLocale(page), page.slugs));
}

export function getPageImage(page: DocsPage) {
  const segments = [contentLocale(page), ...page.slugs, 'image.png'];

  return {
    segments,
    url: `${docsImageRoute}/${segments.join('/')}`,
  };
}

export function getPageMarkdownUrl(page: DocsPage) {
  const segments = [page.locale ?? defaultLocale, ...page.slugs, 'content.md'];

  return {
    segments,
    url: `${docsContentRoute}/${segments.join('/')}`,
  };
}

export async function getLLMText(page: DocsPage) {
  const processed = await page.data.getText('processed');

  return `# ${page.data.title} (${docsPath(contentLocale(page), page.slugs)})

${processed}`;
}
