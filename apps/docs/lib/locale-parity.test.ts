import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { checkLocaleParity } from '../scripts/check-locale-parity.mjs';

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const META = JSON.stringify({ title: 'Docs', pages: ['index', 'budgets'] });

const ENGLISH = `---
title: Budgets
---

Set a limit of 50 with **Add budget**. See [accounts](/en/docs/accounts).

## Before you start

- Open \`Settings\`.
- Wait 3 days.

## Common issues

Nothing yet.
`;

const ITALIAN = `---
title: Budget
---

Imposta un limite di 50 con **Aggiungi budget**. Vedi [conti](/it/docs/accounts).

## Prima di iniziare [#before-you-start]

- Apri \`Settings\`.
- Attendi 3 giorni.

## Problemi comuni [#common-issues]

Ancora nulla.
`;

/** The failures for a docs tree with a full en, pt and es, and these changes (null removes a file). */
function failures(changes: Record<string, string | null> = {}) {
  const root = mkdtempSync(join(tmpdir(), 'docs-parity-'));
  dirs.push(root);
  const files: Record<string, string | null> = {
    'de/meta.json': '{"title":"Dokumentation"}',
    'fr/meta.json': '{"title":"Documentation"}',
    'it/meta.json': '{"title":"Documentazione"}',
  };
  for (const locale of ['en', 'pt', 'es']) {
    files[`${locale}/meta.json`] = META;
    files[`${locale}/index.mdx`] = '# Home';
    files[`${locale}/budgets.mdx`] = ENGLISH;
  }
  for (const [file, content] of Object.entries({ ...files, ...changes })) {
    if (content === null) continue;
    mkdirSync(dirname(join(root, file)), { recursive: true });
    writeFileSync(join(root, file), content);
  }
  return checkLocaleParity(root).failures;
}

const italianPage = (from: string, to: string) => {
  expect(ITALIAN).toContain(from);
  return failures({ 'it/budgets.mdx': ITALIAN.replace(from, to) });
};

describe('Italian, translated page by page', () => {
  it('may lack pages, and a title-only meta.json is enough', () => {
    expect(failures()).toEqual([]);
  });

  it('accepts a page that matches the English one', () => {
    expect(failures({ 'it/budgets.mdx': ITALIAN })).toEqual([]);
  });

  it('fails when the English page gains something the Italian one lacks', () => {
    for (const [from, to, change] of [
      ['Nothing yet.', 'Nothing yet.\n\nAnother paragraph.', 'paragraphs'],
      ['- Wait 3 days.', '- Wait 3 days.\n- Then save.', 'list items'],
      ['Wait 3 days', 'Wait 5 days', 'numbers: missing 5; not in en: 3'],
      ['(/en/docs/accounts)', '(/en/docs/goals)', 'links: missing /en/docs/goals'],
      ['`Settings`', '`Other`', 'inline code: missing Other'],
      ['Nothing yet.', '**Nothing** yet.', 'bold labels'],
      ['## Common issues', '## Review\n\n## Common issues', 'headings: missing ## #review'],
    ] as const) {
      expect(ENGLISH).toContain(from);
      const english = ENGLISH.replace(from, to);
      const found = failures({ 'en/budgets.mdx': english, 'it/budgets.mdx': ITALIAN });
      expect(found, change).toHaveLength(1);
      expect(found[0]).toContain('it/budgets.mdx is behind en/budgets.mdx');
      expect(found[0]).toContain(change);
    }
  });

  it('reads a French number with a no-break space between the thousands', () => {
    const found = (limit: string) =>
      failures({
        'en/budgets.mdx': ENGLISH.replace('Wait 3 days', 'Wait 5,000 days'),
        'fr/budgets.mdx': ITALIAN.replaceAll('/it/', '/fr/').replace('3 giorni', `${limit} jours`),
      });
    expect(found('5\u202f000')).toEqual([]);
    expect(found('5\u00a0000')).toEqual([]);
    expect(found('5\u202f001')[0]).toContain('numbers: missing 5000; not in en: 5001');
  });

  it('reads the French name of the period "Year to Date", which has a number in it', () => {
    const found = (period: string) =>
      failures({
        'en/budgets.mdx': ENGLISH.replace('Wait 3 days', 'Pick Year to Date, wait 3 days'),
        'fr/budgets.mdx': ITALIAN.replaceAll('/it/', '/fr/').replace('3 giorni', `${period}, 3 jours`),
      });
    expect(found('Depuis le 1er janvier')).toEqual([]);
    expect(found('Le 1er janvier')[0]).toContain('numbers: not in en: 1');
  });

  it('fails when a heading has no English anchor, so links to it would break', () => {
    expect(italianPage(' [#common-issues]', '')[0]).toContain('headings: missing ## #common-issues');
  });

  it('fails when a page links to the English docs', () => {
    expect(italianPage('/it/docs/accounts', '/pt/docs/accounts')[0]).toContain('links');
  });

  it('takes the Italian address of a marketing-site page for the English one, and no other', () => {
    const withLink = (path: string) => (page: string) => `${page}\n[Tool](https://wonder.money${path})\n`;
    const english = withLink('/en/tools/portugal-shares-etf-capital-gains-calculator')(ENGLISH);
    const italian = (path: string) =>
      failures({ 'en/budgets.mdx': english, 'it/budgets.mdx': withLink(path)(ITALIAN) });
    expect(italian('/it/tools/calcolatore-plusvalenze-azioni-etf-portogallo')).toEqual([]);
    expect(italian('/it/tools/un-altro-calcolatore')[0]).toContain('links: missing');
  });

  it('fails for a page English does not have', () => {
    expect(failures({ 'it/extra.mdx': '# Extra' })[0]).toContain('has no en counterpart');
  });

  it('fails when its own navigation list differs', () => {
    expect(failures({ 'it/meta.json': JSON.stringify({ title: 'Docs', pages: ['index'] }) })[0]).toContain(
      '"pages" is missing "budgets"',
    );
  });
});

describe.each(['de', 'fr'])('%s, translated page by page like Italian', (locale) => {
  const page = ITALIAN.replace('/it/docs/accounts', `/${locale}/docs/accounts`);

  it('accepts a page that matches the English one, and fails for one that does not', () => {
    expect(failures({ [`${locale}/budgets.mdx`]: page })).toEqual([]);
    expect(failures({ [`${locale}/budgets.mdx`]: page.replace('Attendi 3', 'Attendi 5') })[0]).toContain(
      `${locale}/budgets.mdx is behind en/budgets.mdx`,
    );
  });
});

describe('Portuguese and Spanish, always complete', () => {
  it('fail for a missing page or navigation entry', () => {
    expect(failures({ 'pt/budgets.mdx': null })[0]).toContain('"budgets.mdx" exists in en but not in pt');
    expect(failures({ 'es/meta.json': '{"title":"Docs"}' })[0]).toContain('"pages" is missing');
    expect(failures({ 'es/meta.json': JSON.stringify({ pages: ['budgets', 'index'] }) })[0]).toContain('order differs');
  });
});
