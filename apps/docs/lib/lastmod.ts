// The date each sitemap page's content last changed, from content/lastmod.json, which
// scripts/lastmod.mjs keeps current (`pnpm --filter @wondermoney/docs lastmod`; the docs lint
// fails when it is stale). Never the build time: two builds of the same content write the same
// sitemap, and the IndexNow step submits only the pages whose date moved.
import manifest from '@/content/lastmod.json';

const entries: Record<string, { date: string } | undefined> = manifest;

/**
 * The date (YYYY-MM-DD) the page rendered from `file` last changed; `file` is relative to the docs
 * app, as `content/docs/en/index.mdx`. Undefined for a file the manifest does not list, so the
 * sitemap leaves out a date it does not know rather than inventing one.
 */
export function lastModified(file: string): string | undefined {
  return entries[file]?.date;
}

/** The source of a docs page, from its Fumadocs path (relative to content/docs). */
export function docsPageFile(pagePath: string): string {
  return `content/docs/${pagePath}`;
}

/** The source of a legal page, from its URL path: `/about/x` or `/<pt|es>/about/x`. */
export function legalPageFile(path: string): string {
  const match = /^(?:\/(pt|es))?\/about\/([a-z-]+)$/.exec(path);
  if (!match) throw new Error(`${path} is not a legal page`);
  const [, locale, page] = match;
  return locale ? `app/(legal-${locale})/${locale}/about/${page}/page.mdx` : `app/(legal)/about/${page}/page.mdx`;
}

/** The source of the home page, one file for every locale. */
export const HOME_PAGE_FILE = 'app/[lang]/page.tsx';
