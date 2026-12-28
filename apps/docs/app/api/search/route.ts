import { source } from '@/lib/source';
import { italianTokenizer } from '@/lib/search-tokenizer';
import { createFromSource } from 'fumadocs-core/search/server';

export const { GET } = createFromSource(source, {
  // https://docs.orama.com/docs/orama-js/supported-languages
  localeMap: {
    en: 'english',
    pt: 'english',
    es: 'english',
    it: { tokenizer: italianTokenizer },
  },
});
