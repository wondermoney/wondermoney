import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ENDPOINT, INDEXNOW_KEY_PATH } from '@wondermoney/indexnow';
import { DEFAULT_SITE, readBuiltSitemap, runDocsIndexNow, siteOrigin } from '../scripts/indexnow-submit.mjs';
import { GET } from '../app/indexnow-key.txt/route';

// The step's own rules (production only, the live key check, never failing) are tested in
// packages/indexnow and through the landing site; these cover what the docs site gives it.

const SITE = DEFAULT_SITE;
const KEY = '0123456789abcdef0123456789abcdef';

/** What `next build` writes for app/sitemap.ts. */
const sitemap = (entries: Array<[string, string?]>) =>
  `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">\n${entries
    .map(
      ([path, lastmod]) =>
        `<url>\n<loc>${SITE}${path}</loc>\n<xhtml:link rel="alternate" hreflang="pt" href="${SITE}/pt" />${lastmod ? `\n<lastmod>${lastmod}</lastmod>` : ''}\n<changefreq>weekly</changefreq>\n</url>`,
    )
    .join('\n')}\n</urlset>\n`;

const dirs: string[] = [];
function built(entries: Array<[string, string?]>) {
  const appDir = mkdtempSync(join(tmpdir(), 'docs-next-'));
  dirs.push(appDir);
  writeFileSync(join(appDir, 'sitemap.xml.body'), sitemap(entries));
  return appDir;
}
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("the docs site's IndexNow step", () => {
  it('reads the sitemap next build wrote', async () => {
    const appDir = built([['/en', '2026-11-30'], ['/en/docs/budgets', '2026-12-16'], ['/about/privacy-policy']]);
    expect([...(await readBuiltSitemap({ appDir, site: SITE }))]).toEqual([
      [`${SITE}/en`, '2026-11-30'],
      [`${SITE}/en/docs/budgets`, '2026-12-16'],
      [`${SITE}/about/privacy-policy`, undefined],
    ]);
  });

  it('uses the origin the sitemap is built with, and never throws on a bad one', () => {
    expect(siteOrigin({})).toBe(SITE);
    expect(siteOrigin({ NEXT_PUBLIC_SITE_URL: 'https://docs.example.org/' })).toBe('https://docs.example.org');
    expect(siteOrigin({ NEXT_PUBLIC_SITE_URL: 'not a url' })).toBe(SITE);
  });

  it('lists on a dry run exactly the pages whose lastmod moved, and posts nothing', async () => {
    const appDir = built([['/en', '2026-11-30'], ['/pt/docs/budgets', '2026-12-16'], ['/en/docs/budgets', '2026-11-14']]);
    const live: Record<string, string> = {
      [`${SITE}${INDEXNOW_KEY_PATH}`]: KEY,
      [`${SITE}/sitemap.xml`]: sitemap([['/en', '2026-11-30'], ['/pt/docs/budgets', '2026-11-14'], ['/en/docs/budgets', '2026-11-14']]),
    };
    const fetchImpl = vi.fn(async (input: string | URL | Request) => {
      const body = live[String(input)];
      return body === undefined ? new Response('Not found', { status: 404 }) : new Response(body);
    }) as unknown as typeof fetch;
    const log = { log: vi.fn(), warn: vi.fn() };
    const result = await runDocsIndexNow({ env: { VERCEL_ENV: 'production', INDEXNOW_KEY: KEY }, fetchImpl, appDir, dryRun: true, log });
    expect(result).toMatchObject({ submitted: 0, skipped: 'dry run', urls: [`${SITE}/pt/docs/budgets`] });
    expect(vi.mocked(fetchImpl).mock.calls.map(([url]) => String(url))).not.toContain(ENDPOINT);
    expect(log.log).toHaveBeenCalledWith(expect.stringContaining(`${SITE}/pt/docs/budgets`));
  });

  it('calls nothing outside production', async () => {
    const fetchImpl = vi.fn() as unknown as typeof fetch;
    const log = { log: vi.fn(), warn: vi.fn() };
    expect(await runDocsIndexNow({ env: { INDEXNOW_KEY: KEY }, fetchImpl, appDir: built([]), log })).toMatchObject({ submitted: 0 });
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});

describe('GET /indexnow-key.txt', () => {
  it('serves INDEXNOW_KEY read at request time, and 404 when it is unset', async () => {
    const before = process.env.INDEXNOW_KEY;
    try {
      delete process.env.INDEXNOW_KEY;
      expect(GET().status).toBe(404);
      process.env.INDEXNOW_KEY = KEY;
      const response = GET();
      expect(response.status).toBe(200);
      expect(await response.text()).toBe(KEY);
    } finally {
      if (before === undefined) delete process.env.INDEXNOW_KEY;
      else process.env.INDEXNOW_KEY = before;
    }
  });
});
