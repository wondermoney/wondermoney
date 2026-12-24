// IndexNow (https://www.indexnow.org/documentation) for the sites WonderMoney builds on Vercel: the
// landing site (apps/landing) and the docs site (apps/docs). Each serves its key at
// INDEXNOW_KEY_PATH and, as the last step of a production build, tells the IndexNow engines which
// URLs the deploy adds, changes or removes, by comparing the sitemap just built with the one the
// live site still serves (the previous deploy's):
//
//   added    a URL only the new sitemap lists
//   changed  a URL whose <lastmod> differs
//   removed  a URL only the live sitemap lists (engines then see its 404 or redirect)
//
// The step never fails the build: a missing key, an unreachable live site or a refused POST logs a
// warning and the deploy carries on. It submits nothing when the live site does not serve the key
// yet (the first deploy after the key is set), since the engines would reject the submission. It
// runs only in production builds (VERCEL_ENV=production) or with INDEXNOW_SUBMIT=1, and never with
// INDEXNOW_SUBMIT=0. Setup: docs/ai-referral-measurement.md, step 4.
//
// Plain Node runs this file directly (type stripping), so it holds erasable TypeScript only and
// imports nothing.

/** The key file's path. At the root, so it covers every URL on the host. */
export const INDEXNOW_KEY_PATH = "/indexnow-key.txt";
export const ENDPOINT = "https://api.indexnow.org/indexnow";
/** The protocol's limit per POST. */
export const MAX_URLS_PER_REQUEST = 10_000;
export const TIMEOUT_MS = 15_000;

export type Env = Record<string, string | undefined>;
/** A sitemap's URLs, each with its <lastmod> (undefined when it has none). */
export type SitemapEntries = Map<string, string | undefined>;
export type Log = Pick<Console, "log" | "warn">;

export interface IndexNowResult {
  submitted: number;
  skipped?: string;
  statuses?: number[];
  urls?: string[];
}

/** The protocol's key format: 8 to 128 letters, digits or dashes. */
export function isIndexNowKey(key: string | undefined): key is string {
  return typeof key === "string" && /^[A-Za-z0-9-]{8,128}$/.test(key);
}

/** The configured key (INDEXNOW_KEY), or undefined when it is missing or malformed. */
export function indexNowKey(env: Env): string | undefined {
  const key = env.INDEXNOW_KEY?.trim();
  return isIndexNowKey(key) ? key : undefined;
}

/**
 * The response of GET INDEXNOW_KEY_PATH, which engines fetch to check that a submission came from
 * the site: the key, or 404 when none is set. Call it at request time so it follows the variable.
 */
export function indexNowKeyResponse(env: Env): Response {
  const key = indexNowKey(env);
  if (!key) return new Response("Not found", { status: 404, headers: { "content-type": "text/plain; charset=utf-8" } });
  return new Response(key, {
    headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "public, max-age=3600" },
  });
}

/** Whether this build submits: production, or INDEXNOW_SUBMIT=1; never with =0. */
export function shouldSubmit(env: Env): boolean {
  if (env.INDEXNOW_SUBMIT === "0") return false;
  return env.INDEXNOW_SUBMIT === "1" || env.VERCEL_ENV === "production";
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
const decode = (text: string) => text.trim().replace(/&(amp|lt|gt|quot|apos);/g, (_, name: string) => ENTITIES[name] ?? "");
const tag = (block: string, name: string) => {
  const match = block.match(new RegExp(`<${name}>([^<]*)</${name}>`));
  return match?.[1] === undefined ? undefined : decode(match[1]);
};

/** The child sitemaps' URLs in a sitemap index. */
export function parseSitemapIndex(xml: string): string[] {
  return [...xml.matchAll(/<sitemap>([\s\S]*?)<\/sitemap>/g)]
    .map(([, block]) => tag(block ?? "", "loc"))
    .filter((loc): loc is string => Boolean(loc));
}

/** A urlset's URLs, each with its <lastmod> (undefined when it has none). */
export function parseUrlset(xml: string): SitemapEntries {
  const entries: SitemapEntries = new Map();
  for (const [, block = ""] of xml.matchAll(/<url>([\s\S]*?)<\/url>/g)) {
    const loc = tag(block, "loc");
    if (loc) entries.set(loc, tag(block, "lastmod"));
  }
  return entries;
}

/**
 * The sitemap at `url`, read through `load`: a urlset, or a sitemap index whose child urlsets are
 * read the same way. Throws when a part cannot be read, an index lists no sitemap, or a document
 * is not a sitemap (an error page, say), so a broken site never reads as one with no URLs.
 */
export async function loadSitemap(load: (url: string) => Promise<string>, url: string): Promise<SitemapEntries> {
  const xml = await load(url);
  if (/<sitemapindex[\s>]/.test(xml)) {
    const children = parseSitemapIndex(xml);
    if (children.length === 0) throw new Error(`${url} lists no sitemap`);
    const entries: SitemapEntries = new Map();
    for (const child of children) {
      const childXml = await load(child);
      if (!/<urlset[\s>]/.test(childXml)) throw new Error(`${child} is not a sitemap`);
      for (const [loc, lastmod] of parseUrlset(childXml)) entries.set(loc, lastmod);
    }
    return entries;
  }
  if (!/<urlset[\s>]/.test(xml)) throw new Error(`${url} is not a sitemap`);
  return parseUrlset(xml);
}

async function fetchText(fetchImpl: typeof fetch, url: string, userAgent: string, init: RequestInit = {}) {
  const response = await fetchImpl(url, {
    ...init,
    headers: { "user-agent": userAgent, ...(init.headers as Record<string, string> | undefined) },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  return { status: response.status, ok: response.ok, text: await response.text() };
}

/** The live site's sitemap at `sitemapUrl`. Throws when any part of it cannot be read. */
export function fetchLiveSitemap(fetchImpl: typeof fetch, sitemapUrl: string, userAgent: string): Promise<SitemapEntries> {
  return loadSitemap(async (url) => {
    const { ok, status, text } = await fetchText(fetchImpl, url, userAgent);
    if (!ok) throw new Error(`${url} answered ${status}`);
    return text;
  }, sitemapUrl);
}

/** The URLs to submit: added, changed (lastmod differs) and removed, each once, sorted. */
export function changedUrls(built: SitemapEntries, live: SitemapEntries): { added: string[]; changed: string[]; removed: string[] } {
  const added: string[] = [];
  const changed: string[] = [];
  for (const [loc, lastmod] of built) {
    if (!live.has(loc)) added.push(loc);
    else if (lastmod !== live.get(loc)) changed.push(loc);
  }
  const removed = [...live.keys()].filter((loc) => !built.has(loc));
  return { added: added.sort(), changed: changed.sort(), removed: removed.sort() };
}

/** POSTs the URLs, at most MAX_URLS_PER_REQUEST at a time. Returns each request's status. */
export async function submitUrls(
  fetchImpl: typeof fetch,
  { key, urls, site, userAgent }: { key: string; urls: readonly string[]; site: string; userAgent: string },
): Promise<number[]> {
  const { host } = new URL(site);
  const statuses: number[] = [];
  for (let start = 0; start < urls.length; start += MAX_URLS_PER_REQUEST) {
    const { status } = await fetchText(fetchImpl, ENDPOINT, userAgent, {
      method: "POST",
      headers: { "content-type": "application/json; charset=utf-8" },
      body: JSON.stringify({
        host,
        key,
        keyLocation: `${site}${INDEXNOW_KEY_PATH}`,
        urlList: urls.slice(start, start + MAX_URLS_PER_REQUEST),
      }),
    });
    statuses.push(status);
  }
  return statuses;
}

export interface RunIndexNowOptions {
  /** The live site's origin, such as https://wonder.money: where the key is checked and submitted for. */
  site: string;
  /** The live sitemap (or sitemap index) to compare with. */
  sitemapUrl: string;
  /** Reads the sitemap the build just wrote. */
  readBuiltSitemap: () => Promise<SitemapEntries>;
  /** Reads the sitemap to compare it with. The live one by default. */
  readPreviousSitemap?: () => Promise<SitemapEntries>;
  /** Sent with every request, naming the build that sends it. */
  userAgent: string;
  env?: Env;
  fetchImpl?: typeof fetch;
  /** Lists the URLs and posts nothing. */
  dryRun?: boolean;
  log?: Log;
}

/** The whole build step. Returns what it did and never throws. */
export async function runIndexNow({
  site,
  sitemapUrl,
  readBuiltSitemap,
  readPreviousSitemap,
  userAgent,
  env = process.env,
  fetchImpl = fetch,
  dryRun = false,
  log = console,
}: RunIndexNowOptions): Promise<IndexNowResult> {
  const skip = (reason: string, level: "log" | "warn" = "log"): IndexNowResult => {
    log[level](`IndexNow: ${reason}`);
    return { submitted: 0, skipped: reason };
  };
  try {
    if (!shouldSubmit(env)) return skip("not a production build, nothing submitted.");
    const key = indexNowKey(env);
    if (!key) {
      return skip(
        env.INDEXNOW_KEY ? "INDEXNOW_KEY is not 8 to 128 letters, digits or dashes; nothing submitted." : "INDEXNOW_KEY is not set; nothing submitted.",
        "warn",
      );
    }

    const liveKey = await fetchText(fetchImpl, `${site}${INDEXNOW_KEY_PATH}`, userAgent).catch((error: unknown) => ({
      ok: false,
      status: error instanceof Error ? error.message : String(error),
      text: "",
    }));
    if (!liveKey.ok || liveKey.text.trim() !== key) {
      return skip(`the live site does not serve this key at ${INDEXNOW_KEY_PATH} yet (${liveKey.ok ? "different key" : liveKey.status}); the next deploy submits.`, "warn");
    }

    const built = await readBuiltSitemap();
    const live = await (readPreviousSitemap?.() ?? fetchLiveSitemap(fetchImpl, sitemapUrl, userAgent));
    const { added, changed, removed } = changedUrls(built, live);
    const urls = [...added, ...changed, ...removed];
    const summary = `${added.length} added, ${changed.length} changed, ${removed.length} removed`;
    if (urls.length === 0) return skip(`no URL changed since the live deploy (${built.size} in the sitemap).`);
    if (dryRun) {
      log.log(`IndexNow: dry run, would submit ${urls.length} URLs (${summary}):\n${urls.join("\n")}`);
      return { submitted: 0, skipped: "dry run", urls };
    }

    const statuses = await submitUrls(fetchImpl, { key, urls, site, userAgent });
    // 200 OK and 202 Accepted (key check pending) both mean received.
    const refused = statuses.filter((status) => status !== 200 && status !== 202);
    if (refused.length > 0) {
      log.warn(`IndexNow: ${ENDPOINT} answered ${statuses.join(", ")} for ${urls.length} URLs (${summary}); the deploy carries on.`);
      return { submitted: 0, statuses, urls };
    }
    log.log(`IndexNow: submitted ${urls.length} URLs (${summary}), ${ENDPOINT} answered ${statuses.join(", ")}.`);
    return { submitted: urls.length, statuses, urls };
  } catch (error) {
    return skip(`${error instanceof Error ? error.message : String(error)}; nothing submitted, the deploy carries on.`, "warn");
  }
}
