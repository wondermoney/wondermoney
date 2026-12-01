import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  ENDPOINT,
  MAX_URLS_PER_REQUEST,
  changedUrls,
  parseSitemapIndex,
  parseUrlset,
  runIndexNow,
  shouldSubmit,
  submitUrls,
} from "../../scripts/indexnow-submit.mjs";
import { INDEXNOW_KEY_PATH, indexNowKey, isIndexNowKey } from "./indexNow";
import { GET } from "../pages/indexnow-key.txt";

const SITE = "https://wonder.money";
const KEY = "0123456789abcdef0123456789abcdef";
const PRODUCTION = { VERCEL_ENV: "production", INDEXNOW_KEY: KEY };

const index = (...children: string[]) =>
  `<?xml version="1.0"?><sitemapindex><sitemap><loc>${children.join("</loc></sitemap><sitemap><loc>")}</loc><lastmod>2026-12-01T00:00:00.000Z</lastmod></sitemap></sitemapindex>`;
const urlset = (entries: Array<[string, string?]>) =>
  `<?xml version="1.0"?><urlset>${entries
    .map(
      ([path, lastmod]) =>
        `<url><loc>${SITE}${path}</loc><xhtml:link rel="alternate" hreflang="en" href="${SITE}/en"/>${lastmod ? `<lastmod>${lastmod}</lastmod>` : ""}</url>`,
    )
    .join("")}</urlset>`;

const quiet = () => ({ log: vi.fn(), warn: vi.fn() });

const dirs: string[] = [];
function builtSite(entries: Array<[string, string?]>) {
  const dir = mkdtempSync(join(tmpdir(), "indexnow-"));
  dirs.push(dir);
  writeFileSync(join(dir, "sitemap-index.xml"), index(`${SITE}/sitemap-0.xml`));
  writeFileSync(join(dir, "sitemap-0.xml"), urlset(entries));
  return dir;
}
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/** A fake network: the live site's files by URL, and every IndexNow POST recorded. */
function network(live: Record<string, string | number>, indexNowStatus = 200) {
  const posts: Array<{ host: string; key: string; keyLocation: string; urlList: string[] }> = [];
  const fetchImpl = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    if (url === ENDPOINT) {
      posts.push(JSON.parse(String(init?.body)));
      return new Response(null, { status: indexNowStatus });
    }
    const body = live[url];
    if (body === undefined) return new Response("Not found", { status: 404 });
    if (typeof body === "number") return new Response("", { status: body });
    return new Response(body);
  }) as unknown as typeof fetch;
  return { fetchImpl, posts };
}

const liveSite = (entries: Array<[string, string?]>, key: string | number = KEY) => ({
  [`${SITE}${INDEXNOW_KEY_PATH}`]: key,
  [`${SITE}/sitemap-index.xml`]: index(`${SITE}/sitemap-0.xml`),
  [`${SITE}/sitemap-0.xml`]: urlset(entries),
});

describe("the IndexNow key", () => {
  it("accepts the protocol's format only", () => {
    expect(isIndexNowKey(KEY)).toBe(true);
    expect(isIndexNowKey("abc-1234")).toBe(true);
    expect(isIndexNowKey("short")).toBe(false);
    expect(isIndexNowKey("has space in it")).toBe(false);
    expect(isIndexNowKey("a".repeat(129))).toBe(false);
    expect(indexNowKey({ INDEXNOW_KEY: ` ${KEY}\n` })).toBe(KEY);
    expect(indexNowKey({})).toBeUndefined();
  });

  it("is served at /indexnow-key.txt from the environment, and 404s without one", async () => {
    const before = process.env.INDEXNOW_KEY;
    try {
      delete process.env.INDEXNOW_KEY;
      expect((await GET({} as never)).status).toBe(404);
      process.env.INDEXNOW_KEY = KEY;
      const response = await GET({} as never);
      expect(response.status).toBe(200);
      expect(await response.text()).toBe(KEY);
    } finally {
      if (before === undefined) delete process.env.INDEXNOW_KEY;
      else process.env.INDEXNOW_KEY = before;
    }
  });
});

describe("the build's IndexNow step", () => {
  it("submits from production builds or when asked, never when switched off", () => {
    expect(shouldSubmit({})).toBe(false);
    expect(shouldSubmit({ VERCEL_ENV: "preview" })).toBe(false);
    expect(shouldSubmit({ VERCEL_ENV: "production" })).toBe(true);
    expect(shouldSubmit({ INDEXNOW_SUBMIT: "1" })).toBe(true);
    expect(shouldSubmit({ VERCEL_ENV: "production", INDEXNOW_SUBMIT: "0" })).toBe(false);
  });

  it("reads sitemaps: child sitemaps, URLs and their lastmod, entities decoded", () => {
    expect(parseSitemapIndex(index(`${SITE}/sitemap-0.xml`, `${SITE}/sitemap-1.xml`))).toEqual([
      `${SITE}/sitemap-0.xml`,
      `${SITE}/sitemap-1.xml`,
    ]);
    const entries = parseUrlset(urlset([["/en", "2026-11-30"], ["/pt?a=1&amp;b=2"]]));
    expect([...entries]).toEqual([
      [`${SITE}/en`, "2026-11-30"],
      [`${SITE}/pt?a=1&b=2`, undefined],
    ]);
  });

  it("finds the added, changed and removed URLs, and nothing else", () => {
    const built = parseUrlset(urlset([["/en"], ["/en/tools/gold", "2026-12-01"], ["/en/compare/new"], ["/en/tools/fuel", "2026-11-01"]]));
    const live = parseUrlset(urlset([["/en"], ["/en/tools/gold", "2026-11-30"], ["/en/old"], ["/en/tools/fuel", "2026-11-01"]]));
    expect(changedUrls(built, live)).toEqual({
      added: [`${SITE}/en/compare/new`],
      changed: [`${SITE}/en/tools/gold`],
      removed: [`${SITE}/en/old`],
    });
  });

  it("posts the changed URLs with the key and its location", async () => {
    const outDir = builtSite([["/en"], ["/en/tools/gold", "2026-12-01"]]);
    const { fetchImpl, posts } = network(liveSite([["/en"], ["/en/tools/gold", "2026-11-30"]]), 202);
    const result = await runIndexNow({ env: PRODUCTION, fetchImpl, outDir, log: quiet() });
    expect(result).toMatchObject({ submitted: 1, statuses: [202] });
    expect(posts).toEqual([
      { host: "wonder.money", key: KEY, keyLocation: `${SITE}/indexnow-key.txt`, urlList: [`${SITE}/en/tools/gold`] },
    ]);
  });

  it("splits a long list into requests of the protocol's maximum", async () => {
    const urls = Array.from({ length: MAX_URLS_PER_REQUEST + 1 }, (_, i) => `${SITE}/p${i}`);
    const { fetchImpl, posts } = network({});
    expect(await submitUrls(fetchImpl, { key: KEY, urls })).toEqual([200, 200]);
    expect(posts.map((post) => post.urlList.length)).toEqual([MAX_URLS_PER_REQUEST, 1]);
  });

  it("calls nothing outside production", async () => {
    const { fetchImpl } = network({});
    expect(await runIndexNow({ env: { INDEXNOW_KEY: KEY }, fetchImpl, log: quiet() })).toMatchObject({ submitted: 0 });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("submits nothing without a valid key", async () => {
    const { fetchImpl } = network({});
    const log = quiet();
    expect(await runIndexNow({ env: { VERCEL_ENV: "production" }, fetchImpl, log })).toMatchObject({ submitted: 0 });
    expect(await runIndexNow({ env: { VERCEL_ENV: "production", INDEXNOW_KEY: "bad key" }, fetchImpl, log })).toMatchObject({ submitted: 0 });
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(log.warn).toHaveBeenCalledTimes(2);
  });

  it("waits for a deploy that serves the key before submitting", async () => {
    const outDir = builtSite([["/en/new"]]);
    for (const key of [404, "another-key-123"]) {
      const { fetchImpl, posts } = network(liveSite([["/en"]], key));
      const result = await runIndexNow({ env: PRODUCTION, fetchImpl, outDir, log: quiet() });
      expect(result.skipped).toMatch(/does not serve this key/);
      expect(posts).toEqual([]);
    }
  });

  it("never fails the build: an unreachable live site, a refused POST or a network error", async () => {
    const outDir = builtSite([["/en/new"]]);
    const unreachable = network({ [`${SITE}${INDEXNOW_KEY_PATH}`]: KEY, [`${SITE}/sitemap-index.xml`]: 503 });
    await expect(runIndexNow({ env: PRODUCTION, fetchImpl: unreachable.fetchImpl, outDir, log: quiet() })).resolves.toMatchObject({ submitted: 0 });
    expect(unreachable.posts).toEqual([]);

    const refused = network(liveSite([["/en"]]), 422);
    await expect(runIndexNow({ env: PRODUCTION, fetchImpl: refused.fetchImpl, outDir, log: quiet() })).resolves.toMatchObject({
      submitted: 0,
      statuses: [422],
    });

    const throwing = vi.fn(async () => {
      throw new TypeError("fetch failed");
    }) as unknown as typeof fetch;
    await expect(runIndexNow({ env: PRODUCTION, fetchImpl: throwing, outDir, log: quiet() })).resolves.toMatchObject({ submitted: 0 });

    await expect(runIndexNow({ env: PRODUCTION, fetchImpl: network(liveSite([])).fetchImpl, outDir: "/nonexistent", log: quiet() })).resolves.toMatchObject({
      submitted: 0,
    });
  });

  it("posts nothing when no URL changed, or on a dry run", async () => {
    const outDir = builtSite([["/en", "2026-12-01"]]);
    const same = network(liveSite([["/en", "2026-12-01"]]));
    expect((await runIndexNow({ env: PRODUCTION, fetchImpl: same.fetchImpl, outDir, log: quiet() })).skipped).toMatch(/no URL changed/);
    const dry = network(liveSite([["/en", "2026-11-30"]]));
    expect(await runIndexNow({ env: PRODUCTION, fetchImpl: dry.fetchImpl, outDir, dryRun: true, log: quiet() })).toMatchObject({
      urls: [`${SITE}/en`],
    });
    expect([...same.posts, ...dry.posts]).toEqual([]);
  });
});
