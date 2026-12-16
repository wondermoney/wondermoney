import { describe, expect, it, vi } from "vitest";
import {
  ENDPOINT,
  INDEXNOW_KEY_PATH,
  indexNowKeyResponse,
  loadSitemap,
  runIndexNow,
  type SitemapEntries,
} from "./index.ts";

// The landing site's tests (apps/landing/src/lib/indexNow.test.ts) cover the step end to end with
// a sitemap index; these cover what the docs site adds: a single urlset, and documents that are
// not sitemaps.

const SITE = "https://docs.example.org";
const KEY = "0123456789abcdef0123456789abcdef";
const PRODUCTION = { VERCEL_ENV: "production", INDEXNOW_KEY: KEY };

const urlset = (entries: Array<[string, string?]>) =>
  `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${entries
    .map(([path, lastmod]) => `<url>\n<loc>${SITE}${path}</loc>${lastmod ? `\n<lastmod>${lastmod}</lastmod>` : ""}\n</url>`)
    .join("\n")}</urlset>`;

const quiet = () => ({ log: vi.fn(), warn: vi.fn() });

function network(live: Record<string, string | number>) {
  const posts: Array<{ urlList: string[] }> = [];
  const fetchImpl = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    if (url === ENDPOINT) {
      posts.push(JSON.parse(String(init?.body)));
      return new Response(null, { status: 200 });
    }
    const body = live[url];
    if (body === undefined) return new Response("Not found", { status: 404 });
    if (typeof body === "number") return new Response("", { status: body });
    return new Response(body);
  }) as unknown as typeof fetch;
  return { fetchImpl, posts };
}

const step = (built: SitemapEntries | (() => Promise<SitemapEntries>), fetchImpl: typeof fetch, dryRun = false) =>
  runIndexNow({
    site: SITE,
    sitemapUrl: `${SITE}/sitemap.xml`,
    readBuiltSitemap: typeof built === "function" ? built : async () => built,
    userAgent: "Test/1.0",
    env: PRODUCTION,
    fetchImpl,
    dryRun,
    log: quiet(),
  });

describe("loadSitemap", () => {
  it("reads a single urlset as well as a sitemap index", async () => {
    const entries = await loadSitemap(async () => urlset([["/en", "2026-12-01"], ["/pt"]]), `${SITE}/sitemap.xml`);
    expect([...entries]).toEqual([
      [`${SITE}/en`, "2026-12-01"],
      [`${SITE}/pt`, undefined],
    ]);
  });

  it("refuses a document that is not a sitemap, so a broken site never reads as an empty one", async () => {
    await expect(loadSitemap(async () => "<!doctype html><title>Error</title>", `${SITE}/sitemap.xml`)).rejects.toThrow(/is not a sitemap/);
    const files: Record<string, string> = {
      [`${SITE}/index.xml`]: `<sitemapindex><sitemap><loc>${SITE}/0.xml</loc></sitemap></sitemapindex>`,
      [`${SITE}/0.xml`]: "<html></html>",
    };
    await expect(loadSitemap(async (url) => files[url] ?? "", `${SITE}/index.xml`)).rejects.toThrow(`${SITE}/0.xml is not a sitemap`);
  });
});

describe("the key route", () => {
  it("answers the key from the environment, and 404 without a valid one", async () => {
    const response = indexNowKeyResponse({ INDEXNOW_KEY: ` ${KEY}\n` });
    expect(response.status).toBe(200);
    expect(await response.text()).toBe(KEY);
    expect(response.headers.get("content-type")).toBe("text/plain; charset=utf-8");
    expect(indexNowKeyResponse({}).status).toBe(404);
    expect(indexNowKeyResponse({ INDEXNOW_KEY: "bad key" }).status).toBe(404);
  });
});

describe("runIndexNow with a single urlset", () => {
  const live = (entries: Array<[string, string?]>) => ({
    [`${SITE}${INDEXNOW_KEY_PATH}`]: KEY,
    [`${SITE}/sitemap.xml`]: urlset(entries),
  });

  it("submits the re-dated, added and removed URLs only", async () => {
    const built = await loadSitemap(async () => urlset([["/en", "2026-12-01"], ["/en/docs/a", "2026-12-16"], ["/en/docs/new", "2026-12-16"]]), "built");
    const { fetchImpl, posts } = network(live([["/en", "2026-12-01"], ["/en/docs/a", "2026-11-02"], ["/en/docs/gone", "2026-10-01"]]));
    expect(await step(built, fetchImpl)).toMatchObject({ submitted: 3 });
    expect(posts.map((post) => post.urlList)).toEqual([[`${SITE}/en/docs/new`, `${SITE}/en/docs/a`, `${SITE}/en/docs/gone`]]);
  });

  it("submits nothing when the live sitemap is an error page", async () => {
    const built = new Map([[`${SITE}/en`, "2026-12-01"]]);
    const { fetchImpl, posts } = network({ [`${SITE}${INDEXNOW_KEY_PATH}`]: KEY, [`${SITE}/sitemap.xml`]: "<html>maintenance</html>" });
    expect(await step(built, fetchImpl)).toMatchObject({ submitted: 0, skipped: expect.stringMatching(/is not a sitemap/) });
    expect(posts).toEqual([]);
  });

  it("never throws when the built sitemap cannot be read", async () => {
    const { fetchImpl, posts } = network(live([["/en"]]));
    const missing = async (): Promise<SitemapEntries> => {
      throw new Error("ENOENT: no such file");
    };
    expect(await step(missing, fetchImpl)).toMatchObject({ submitted: 0, skipped: expect.stringMatching(/ENOENT/) });
    expect(posts).toEqual([]);
  });
});
