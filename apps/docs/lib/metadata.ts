import type { MetadataRoute } from 'next';
import { defaultLocale, locales, type Locale } from './i18n';

export const siteName = 'WonderMoney Docs';
export const siteDescription =
  'Guides and support documentation for managing your money with WonderMoney.';
export const siteUrl = process.env.NEXT_PUBLIC_SITE_URL ?? 'https://docs.wonder.money';

export const localizedSiteDescription: Record<Locale, string> = {
  en: siteDescription,
  pt: 'Guias e documentação de suporte para gerires o teu dinheiro com o WonderMoney.',
  es: 'Guías y documentación de soporte para gestionar tu dinero con WonderMoney.',
  it: 'Guide e documentazione di supporto per gestire i tuoi soldi con WonderMoney.',
  de: 'Anleitungen und Hilfe rund um Ihr Geld mit WonderMoney.',
  fr: 'Guides et aide pour gérer votre argent avec WonderMoney.',
};

export const localizedDocumentationLabel: Record<Locale, string> = {
  en: 'Documentation',
  pt: 'Documentação',
  es: 'Documentación',
  it: 'Documentazione',
  de: 'Dokumentation',
  fr: 'Documentation',
};

export function absoluteUrl(path: string): string {
  const normalized = path.startsWith('/') ? path : `/${path}`;
  return new URL(normalized, siteUrl).toString();
}

export function docsPath(locale: Locale, slugs: string[] = []): string {
  return `/${locale}/docs${slugs.length > 0 ? `/${slugs.join('/')}` : ''}`;
}

export function homePath(locale: Locale): string {
  return `/${locale}`;
}

function languageAlternates(pathForLocale: (locale: Locale) => string, available: readonly Locale[] = locales) {
  return Object.fromEntries(available.map((locale) => [locale, absoluteUrl(pathForLocale(locale))]));
}

/** hreflang for a docs page: only the languages it is written in (`pageLocales` in lib/source.ts). */
export function docsLanguageAlternates(slugs: string[], available: readonly Locale[]) {
  return {
    ...languageAlternates((locale) => docsPath(locale, slugs), available),
    'x-default': absoluteUrl(docsPath(defaultLocale, slugs)),
  };
}

export function homeLanguageAlternates() {
  return {
    ...languageAlternates(homePath),
    'x-default': absoluteUrl(homePath(defaultLocale)),
  };
}

export type SitemapEntry = MetadataRoute.Sitemap[number];
