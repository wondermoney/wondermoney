import { createFromSource } from 'fumadocs-core/search/server';
import type { LoaderConfig, LoaderOutput } from 'fumadocs-core/source';
import { defaultLocale, locales, type Locale } from './i18n';
import { frenchTokenizer, germanTokenizer, italianTokenizer } from './search-tokenizer';

/** Locales whose words need more than the default tokenizer's splitting at spaces. */
const TOKENIZERS: Partial<Record<Locale, typeof italianTokenizer>> = {
  de: germanTokenizer,
  fr: frenchTokenizer,
  it: italianTokenizer,
};

/**
 * The search endpoint, with an index for each locale. Fumadocs' own index for every locale takes a
 * single tokenizer: its default keeps the Italian "l'archiviazione" whole, so "archiviazione" would
 * miss it, and splits names such as "self-hosting" in two; it also takes "Konto" and "Konten" for two words.
 */
export function createLocaleSearch<Config extends LoaderConfig>(source: LoaderOutput<Config>) {
  const localeSearch = (locale: Locale) => {
    const tokenizer = TOKENIZERS[locale];
    return createFromSource<Config>(
      { ...source, _i18n: undefined, getPages: () => source.getPages(locale) },
      tokenizer ? { tokenizer } : { language: 'english' },
    );
  };
  const searches = new Map<string, ReturnType<typeof localeSearch>>(
    locales.map((locale) => [locale, localeSearch(locale)]),
  );

  return async function GET(request: Request): Promise<Response> {
    const locale = new URL(request.url).searchParams.get('locale') ?? defaultLocale;
    return searches.get(locale)?.GET(request) ?? Response.json([]);
  };
}
