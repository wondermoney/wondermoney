import type { MetadataRoute } from 'next';
import { locales } from '@/lib/i18n';
import { pageLocales, translatedSource } from '@/lib/source';
import { docsPageFile, HOME_PAGE_FILE, lastModified, legalPageFile } from '@/lib/lastmod';
import {
  absoluteUrl,
  docsLanguageAlternates,
  homeLanguageAlternates,
  homePath,
  type SitemapEntry,
} from '@/lib/metadata';

// Every lastModified is the date the page's source last changed (lib/lastmod.ts), never the build
// time: the IndexNow step after a production build submits the URLs whose date moved.
export default function sitemap(): MetadataRoute.Sitemap {
  const homeEntries: SitemapEntry[] = locales.map((locale) => ({
    url: absoluteUrl(homePath(locale)),
    lastModified: lastModified(HOME_PAGE_FILE),
    changeFrequency: 'weekly',
    priority: 1,
    alternates: {
      languages: homeLanguageAlternates(),
    },
  }));

  // Only the pages each language is written in: a stand-in for a missing one is its original.
  const docsEntries: SitemapEntry[] = translatedSource.getPages().map((page) => ({
    url: absoluteUrl(page.url),
    lastModified: lastModified(docsPageFile(page.path)),
    changeFrequency: 'weekly',
    priority: page.slugs.length === 0 ? 0.9 : 0.7,
    alternates: {
      languages: docsLanguageAlternates(page.slugs, pageLocales(page.slugs)),
    },
  }));

  const legalEntries: SitemapEntry[] = [
    '/about/privacy-policy',
    '/about/terms-of-service',
    '/pt/about/privacy-policy',
    '/pt/about/terms-of-service',
    '/es/about/privacy-policy',
    '/es/about/terms-of-service',
  ].map((path) => ({
    url: absoluteUrl(path),
    lastModified: lastModified(legalPageFile(path)),
    changeFrequency: 'yearly',
    priority: 0.5,
  }));

  return [...homeEntries, ...docsEntries, ...legalEntries];
}
