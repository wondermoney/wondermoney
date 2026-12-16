import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  DOCS_ROOT,
  MANIFEST_FILE,
  formatManifest,
  pageSources,
  readManifest,
  staleEntries,
  updateManifest,
} from '../scripts/lastmod.mjs';
import { docsPageFile, HOME_PAGE_FILE, lastModified, legalPageFile } from './lastmod';

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/** A docs app with these files, relative to its root. */
function docsApp(files: Record<string, string>) {
  const root = mkdtempSync(join(tmpdir(), 'docs-lastmod-'));
  dirs.push(root);
  for (const [file, content] of Object.entries(files)) {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    writeFileSync(join(root, file), content);
  }
  return root;
}

const PAGES = {
  'content/docs/en/index.mdx': '# Home',
  'content/docs/pt/index.mdx': '# Início',
  'content/docs/es/index.mdx': '# Inicio',
  'content/docs/en/budgets/index.mdx': '# Budgets',
  'content/docs/pt/budgets/index.mdx': '# Orçamentos',
  'content/docs/es/budgets/index.mdx': '# Presupuestos',
};
const firstSeen = () => '2026-11-01';

describe('the lastmod manifest', () => {
  it('tracks the docs pages and the app pages, not the guide, meta files or the docs catch-all', () => {
    const root = docsApp({
      ...PAGES,
      'content/docs/AGENTS.md': 'guide',
      'content/docs/en/meta.json': '{}',
      'app/[lang]/page.tsx': 'home',
      'app/[lang]/docs/[[...slug]]/page.tsx': 'template',
      'app/(legal)/about/privacy-policy/page.mdx': 'privacy',
      'app/(legal)/about/layout.tsx': 'layout',
    });
    expect(pageSources(root)).toEqual([
      'app/(legal)/about/privacy-policy/page.mdx',
      'app/[lang]/page.tsx',
      'content/docs/en/budgets/index.mdx',
      'content/docs/en/index.mdx',
      'content/docs/es/budgets/index.mdx',
      'content/docs/es/index.mdx',
      'content/docs/pt/budgets/index.mdx',
      'content/docs/pt/index.mdx',
    ]);
  });

  it('re-dates the edited page only, in whichever language was edited', () => {
    const root = docsApp(PAGES);
    const seeded = updateManifest({}, { root, today: '2026-12-01', firstSeen });
    expect(new Set(Object.values(seeded).map((entry) => entry.date))).toEqual(new Set(['2026-11-01']));
    expect(updateManifest(seeded, { root, today: '2026-12-16', firstSeen })).toEqual(seeded);

    writeFileSync(join(root, 'content/docs/pt/budgets/index.mdx'), '# Orçamentos\n\nNovo parágrafo.');
    const updated = updateManifest(seeded, { root, today: '2026-12-16', firstSeen });
    const moved = Object.keys(updated).filter((file) => updated[file]!.date !== seeded[file]!.date);
    expect(moved).toEqual(['content/docs/pt/budgets/index.mdx']);
    expect(updated['content/docs/pt/budgets/index.mdx']!.date).toBe('2026-12-16');
  });

  it('ignores line endings, dates new pages when first seen, and drops deleted ones', () => {
    const root = docsApp(PAGES);
    const seeded = updateManifest({}, { root, today: '2026-12-01', firstSeen });
    writeFileSync(join(root, 'content/docs/en/index.mdx'), '# Home'.replace(/\n/g, '\r\n'));
    writeFileSync(join(root, 'content/docs/en/goals.mdx'), '# Goals');
    rmSync(join(root, 'content/docs/es/budgets/index.mdx'));
    const updated = updateManifest(seeded, { root, today: '2026-12-16', firstSeen: () => undefined });
    expect(updated['content/docs/en/index.mdx']).toEqual(seeded['content/docs/en/index.mdx']);
    expect(updated['content/docs/en/goals.mdx']!.date).toBe('2026-12-16');
    expect(updated).not.toHaveProperty('content/docs/es/budgets/index.mdx');
  });

  it('is stale when a page changed, is new or is gone, and round-trips through its file format', () => {
    const root = docsApp(PAGES);
    const manifest = updateManifest({}, { root, today: '2026-12-01', firstSeen });
    writeFileSync(join(root, MANIFEST_FILE), formatManifest(manifest));
    expect(readManifest(root)).toEqual(manifest);
    expect(staleEntries(manifest, root)).toEqual({ stale: [], removed: [] });

    writeFileSync(join(root, 'content/docs/en/index.mdx'), '# Home, edited');
    writeFileSync(join(root, 'content/docs/en/new.mdx'), '# New');
    rmSync(join(root, 'content/docs/es/index.mdx'));
    expect(staleEntries(manifest, root)).toEqual({
      stale: ['content/docs/en/index.mdx', 'content/docs/en/new.mdx'],
      removed: ['content/docs/es/index.mdx'],
    });
  });

  it('writes one entry per line, sorted', () => {
    const text = formatManifest({ 'b.mdx': { date: '2026-12-02', sha256: 'bb' }, 'a.mdx': { date: '2026-12-01', sha256: 'aa' } });
    expect(text).toBe('{\n  "a.mdx": {"date":"2026-12-01","sha256":"aa"},\n  "b.mdx": {"date":"2026-12-02","sha256":"bb"}\n}\n');
  });
});

describe('the committed manifest', () => {
  it(`covers every page the sitemap lists (run \`pnpm --filter @wondermoney/docs lastmod\` when this fails)`, () => {
    expect(staleEntries(readManifest(DOCS_ROOT), DOCS_ROOT)).toEqual({ stale: [], removed: [] });
    for (const file of [HOME_PAGE_FILE, docsPageFile('en/index.mdx'), legalPageFile('/about/privacy-policy'), legalPageFile('/es/about/terms-of-service')]) {
      expect({ file, date: lastModified(file) }).toEqual({ file, date: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/) });
    }
    expect(JSON.parse(readFileSync(join(DOCS_ROOT, MANIFEST_FILE), 'utf8'))).toEqual(readManifest(DOCS_ROOT));
  });

  it('maps legal URLs to their sources', () => {
    expect(legalPageFile('/about/terms-of-service')).toBe('app/(legal)/about/terms-of-service/page.mdx');
    expect(legalPageFile('/pt/about/privacy-policy')).toBe('app/(legal-pt)/pt/about/privacy-policy/page.mdx');
    expect(() => legalPageFile('/fr/about/privacy-policy')).toThrow();
  });
});
