import { describe, expect, it } from 'vitest';
import { localizeDocsHref, withDefaultNavigation, withoutEmptySections } from './partial-locale';

const meta = (path: string, data: object) => ({ type: 'meta' as const, path, data });
const page = (path: string) => ({ type: 'page' as const, path, data: {} });

describe('withDefaultNavigation', () => {
  it('gives a title-only meta.json the English pages, and leaves one with pages alone', () => {
    const files = [
      meta('en/budgets/meta.json', { title: 'Budgets', pages: ['index', 'create'] }),
      meta('it/budgets/meta.json', { title: 'Budget' }),
      meta('pt/budgets/meta.json', { title: 'Orçamentos', pages: ['index'] }),
      page('it/budgets/index.mdx'),
    ];
    expect(withDefaultNavigation(files, 'en').map((file) => file.data)).toEqual([
      { title: 'Budgets', pages: ['index', 'create'] },
      { title: 'Budget', pages: ['index', 'create'] },
      { title: 'Orçamentos', pages: ['index'] },
      {},
    ]);
  });
});

describe('withoutEmptySections', () => {
  it('drops the sections a locale has no page in', () => {
    const files = [meta('it/meta.json', {}), meta('it/budgets/meta.json', {}), meta('it/start/meta.json', {}), page('it/start/index.mdx')];
    expect(withoutEmptySections(files).map((file) => file.path)).toEqual(['it/meta.json', 'it/start/meta.json', 'it/start/index.mdx']);
  });
});

describe('localizeDocsHref', () => {
  it('moves docs links to the locale and nothing else', () => {
    expect(localizeDocsHref('/en/docs/budgets#steps', 'en', 'it')).toBe('/it/docs/budgets#steps');
    expect(localizeDocsHref('/en/docs', 'en', 'it')).toBe('/it/docs');
    for (const href of ['/en/docsify', '/about/privacy-policy', '#steps', 'https://docs.wonder.money/en/docs', '/pt/docs/x']) {
      expect(localizeDocsHref(href, 'en', 'it')).toBe(href);
    }
  });
});
