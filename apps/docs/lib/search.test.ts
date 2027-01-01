import { loader } from 'fumadocs-core/source';
import { describe, expect, it } from 'vitest';
import { i18n } from './i18n';
import { createLocaleSearch } from './search';

function page(path: string, title: string, content: string) {
  return {
    type: 'page' as const,
    path,
    data: { title, structuredData: { headings: [], contents: [{ heading: undefined, content }] } },
  };
}

const GET = createLocaleSearch(
  loader({
    baseUrl: '/docs',
    i18n,
    source: {
      files: [
        page('en/server.mdx', 'Server', 'Keep a backup of the archive.'),
        page('pt/server.mdx', 'Servidor', 'Guarda o orçamento.'),
        page('es/server.mdx', 'Servidor', 'Guarda el presupuesto.'),
        page('it/server.mdx', 'Server', "Novità sull'archiviazione dei dati."),
        page('de/server.mdx', 'Server', 'So ändern Sie den Enable-Banking-Schlüssel für Ihre Konten.'),
        page('fr/server.mdx', 'Serveur', 'L’autorisation expire pour les comptes reliés à une clé d’accès mensuelle.'),
      ],
    },
  }),
);

async function urls(query: string, locale?: string): Promise<string[]> {
  const params = new URLSearchParams({ query, ...(locale ? { locale } : {}) });
  const response = await GET(new Request(`https://docs.example.com/api/search?${params}`));
  const results = (await response.json()) as { url: string }[];
  return [...new Set(results.map((result) => result.url))];
}

describe('createLocaleSearch', () => {
  it('finds Italian words behind an elided article, and without their accents', async () => {
    expect(await urls('archiviazione', 'it')).toEqual(['/it/docs/server']);
    expect(await urls('novita', 'it')).toEqual(['/it/docs/server']);
  });

  it('finds German words in another form, inside a hyphenated one, and without umlauts', async () => {
    for (const query of ['Konto', 'kontos', 'Schlüssel', 'schluessel', 'schlussel', 'aendern', 'Enable-Banking-Schlüssel']) {
      expect(await urls(query, 'de'), query).toEqual(['/de/docs/server']);
    }
  });

  it('finds French words in another form, behind an elided one, and without accents', async () => {
    for (const query of ['autorisation', "l'autorisation", 'compte', 'relié', 'reliee', 'cle', 'accès', 'mensuel']) {
      expect(await urls(query, 'fr'), query).toEqual(['/fr/docs/server']);
    }
  });

  it('finds accented Portuguese words with and without the accents', async () => {
    expect(await urls('orçamento', 'pt')).toEqual(['/pt/docs/server']);
    expect(await urls('orcamento', 'pt')).toEqual(['/pt/docs/server']);
  });

  it('searches one locale only, English unless the request names another', async () => {
    expect(await urls('server')).toEqual(['/en/docs/server']);
    expect(await urls('presupuesto', 'pt')).toEqual([]);
    expect(await urls('server', 'nl')).toEqual([]);
  });
});
