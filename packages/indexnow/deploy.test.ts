import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { saveSitemap, submitDeployed } from "./deploy.ts";
import { ENDPOINT } from "./index.ts";

const SITE = "https://example.org";
const sitemapUrl = `${SITE}/sitemap.xml`;
const KEY = "0123456789abcdef0123456789abcdef";
const urlset = (entries: Record<string, string>) =>
  `<urlset>${Object.entries(entries).map(([path, date]) => `<url><loc>${SITE}${path}</loc><lastmod>${date}</lastmod></url>`).join("")}</urlset>`;

let dir: string;
let file: string;
let live: { sitemap?: string; key?: string };
let posts: Array<{ host: string; key: string; urlList: string[] }>;
const log = { log: vi.fn(), warn: vi.fn() };
const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
  const url = String(input);
  if (url === ENDPOINT) {
    posts.push(JSON.parse(String(init?.body)));
    return new Response(null, { status: 202 });
  }
  const body = url === sitemapUrl ? live.sitemap : url === `${SITE}/indexnow-key.txt` ? live.key : undefined;
  return body === undefined ? new Response("Not found", { status: 404 }) : new Response(body);
}) as typeof fetch;
const options = () => ({ sitemapUrl, file, fetchImpl, log });

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "indexnow-"));
  file = join(dir, "sitemap.json");
  live = { key: KEY, sitemap: urlset({ "/same": "2026-12-01", "/dated": "2026-12-01", "/gone": "2026-12-01" }) };
  posts = [];
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe("the deploy step", () => {
  it("submits what the deploy added, changed and removed, with the key the site serves", async () => {
    expect(await saveSitemap(options())).toBe(true);
    live.sitemap = urlset({ "/same": "2026-12-01", "/dated": "2026-12-23", "/new": "2026-12-23" });
    expect(await submitDeployed(options())).toMatchObject({ submitted: 3, statuses: [202] });
    expect(posts).toMatchObject([{ host: "example.org", key: KEY, urlList: [`${SITE}/new`, `${SITE}/dated`, `${SITE}/gone`] }]);
  });

  it("does not take a page without a lastmod for a changed one", async () => {
    live.sitemap = `<urlset><url><loc>${SITE}/undated</loc></url></urlset>`;
    await saveSitemap(options());
    expect(await submitDeployed(options())).toMatchObject({ submitted: 0 });
    expect(posts).toEqual([]);
  });

  it("submits nothing when no page changed, or in a dry run", async () => {
    await saveSitemap(options());
    expect(await submitDeployed(options())).toMatchObject({ submitted: 0 });
    live.sitemap = urlset({ "/new": "2026-12-23" });
    expect(await submitDeployed({ ...options(), dryRun: true })).toMatchObject({ submitted: 0, skipped: "dry run" });
    expect(posts).toEqual([]);
  });

  it("submits nothing, and does not throw, without a sitemap from before the deploy", async () => {
    await saveSitemap(options());
    const sitemap = live.sitemap;
    live.sitemap = undefined;
    expect(await saveSitemap(options())).toBe(false);
    expect(existsSync(file)).toBe(false);
    live.sitemap = sitemap;
    expect(await submitDeployed(options())).toMatchObject({ submitted: 0 });
    expect(posts).toEqual([]);
  });

  it("never reads a broken site as one whose pages were all removed", async () => {
    await saveSitemap(options());
    live.sitemap = "<html>Bad gateway</html>";
    expect(await submitDeployed(options())).toMatchObject({ submitted: 0 });
    expect(posts).toEqual([]);
  });

  it("submits nothing when the site serves no key", async () => {
    await saveSitemap(options());
    live = { sitemap: urlset({ "/new": "2026-12-23" }) };
    expect(await submitDeployed(options())).toMatchObject({ submitted: 0 });
    expect(posts).toEqual([]);
  });
});
