#!/usr/bin/env node
// The landing build's last step: tells search engines, through IndexNow, which URLs this production
// deploy adds, changes or removes, so Bing (and the AI answers grounded in Bing's index, ChatGPT
// Search among them) re-crawl the tool pages when their data changes rather than weeks later.
//
// It compares the sitemap just built (dist/client) with the one the live site serves, which is
// still the previous deploy's while this build runs:
//
//   added    a URL only the new sitemap lists
//   changed  a URL whose <lastmod> differs (src/lib/sitemap.ts dates the data-snapshot tool pages)
//   removed  a URL only the live sitemap lists (engines then see its 404 or redirect)
//
// and POSTs them to api.indexnow.org, which shares them with every IndexNow engine. The key comes
// from INDEXNOW_KEY (Vercel, the landing project) and the site serves it at /indexnow-key.txt
// (src/pages/indexnow-key.txt.ts). Setup: docs/ai-referral-measurement.md.
//
// It never fails the build: a missing key, an unreachable live site or a refused POST logs a
// warning and the deploy carries on. It submits nothing when the live site does not serve the key
// yet (the first deploy after the key is set), since the engines would reject the submission; the
// deploy after it submits.
//
// It runs only in production builds (VERCEL_ENV=production) or when asked, so preview, CI and
// local builds call nothing:
//
//   INDEXNOW_SUBMIT=1   submit from any build          INDEXNOW_SUBMIT=0   never submit
//
//   node scripts/indexnow-submit.mjs [--dry-run]   (--dry-run lists the URLs and posts nothing)

import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { INDEXNOW_KEY_PATH, indexNowKey } from "../src/lib/indexNow.ts";

export const SITE = "https://wonder.money";
export const ENDPOINT = "https://api.indexnow.org/indexnow";
/** The protocol's limit per POST. */
export const MAX_URLS_PER_REQUEST = 10_000;
export const TIMEOUT_MS = 15_000;
export const USER_AGENT = "WonderMoneyLandingBuild/1.0 (+https://wonder.money)";
export const OUT_DIR = fileURLToPath(new URL("../dist/client", import.meta.url));

/** Whether this build submits: production, or INDEXNOW_SUBMIT=1; never with =0. */
export function shouldSubmit(env) {
  if (env.INDEXNOW_SUBMIT === "0") return false;
  return env.INDEXNOW_SUBMIT === "1" || env.VERCEL_ENV === "production";
}

const ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
const decode = (text) => text.trim().replace(/&(amp|lt|gt|quot|apos);/g, (_, name) => ENTITIES[name]);
const tag = (block, name) => {
  const match = block.match(new RegExp(`<${name}>([^<]*)</${name}>`));
  return match ? decode(match[1]) : undefined;
};

/** The child sitemaps' URLs in a sitemap index. */
export function parseSitemapIndex(xml) {
  return [...xml.matchAll(/<sitemap>([\s\S]*?)<\/sitemap>/g)].map(([, block]) => tag(block, "loc")).filter(Boolean);
}

/** A urlset's URLs, each with its <lastmod> (undefined when it has none). */
export function parseUrlset(xml) {
  const entries = new Map();
  for (const [, block] of xml.matchAll(/<url>([\s\S]*?)<\/url>/g)) {
    const loc = tag(block, "loc");
    if (loc) entries.set(loc, tag(block, "lastmod"));
  }
  return entries;
}

/** The sitemap of the build in `outDir`: every URL with its lastmod. */
export async function readBuiltSitemap(outDir = OUT_DIR) {
  const index = await readFile(join(outDir, "sitemap-index.xml"), "utf8");
  const entries = new Map();
  for (const child of parseSitemapIndex(index)) {
    const xml = await readFile(join(outDir, new URL(child).pathname), "utf8");
    for (const [loc, lastmod] of parseUrlset(xml)) entries.set(loc, lastmod);
  }
  return entries;
}

async function fetchText(fetchImpl, url, init = {}) {
  const response = await fetchImpl(url, {
    ...init,
    headers: { "user-agent": USER_AGENT, ...init.headers },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  return { status: response.status, ok: response.ok, text: await response.text() };
}

/** The live site's sitemap. Throws when any part of it cannot be read. */
export async function fetchLiveSitemap(fetchImpl, site = SITE) {
  const index = await fetchText(fetchImpl, `${site}/sitemap-index.xml`);
  if (!index.ok) throw new Error(`${site}/sitemap-index.xml answered ${index.status}`);
  const children = parseSitemapIndex(index.text);
  if (children.length === 0) throw new Error(`${site}/sitemap-index.xml lists no sitemap`);
  const entries = new Map();
  for (const child of children) {
    const sitemap = await fetchText(fetchImpl, child);
    if (!sitemap.ok) throw new Error(`${child} answered ${sitemap.status}`);
    for (const [loc, lastmod] of parseUrlset(sitemap.text)) entries.set(loc, lastmod);
  }
  return entries;
}

/** The URLs to submit: added, changed (lastmod differs) and removed, each once, sorted. */
export function changedUrls(built, live) {
  const added = [];
  const changed = [];
  for (const [loc, lastmod] of built) {
    if (!live.has(loc)) added.push(loc);
    else if (lastmod !== live.get(loc)) changed.push(loc);
  }
  const removed = [...live.keys()].filter((loc) => !built.has(loc));
  return { added: added.sort(), changed: changed.sort(), removed: removed.sort() };
}

/** POSTs the URLs, at most MAX_URLS_PER_REQUEST at a time. Returns each request's status. */
export async function submitUrls(fetchImpl, { key, urls, site = SITE }) {
  const { host } = new URL(site);
  const statuses = [];
  for (let start = 0; start < urls.length; start += MAX_URLS_PER_REQUEST) {
    const { status } = await fetchText(fetchImpl, ENDPOINT, {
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

/**
 * The whole step. Returns what it did ({ submitted, skipped? , statuses? }) and never throws.
 */
export async function runIndexNow({
  env = process.env,
  fetchImpl = fetch,
  outDir = OUT_DIR,
  site = SITE,
  dryRun = false,
  log = console,
} = {}) {
  const skip = (reason, level = "log") => {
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

    const liveKey = await fetchText(fetchImpl, `${site}${INDEXNOW_KEY_PATH}`).catch((error) => ({ ok: false, status: error.message }));
    if (!liveKey.ok || liveKey.text.trim() !== key) {
      return skip(`the live site does not serve this key at ${INDEXNOW_KEY_PATH} yet (${liveKey.ok ? "different key" : liveKey.status}); the next deploy submits.`, "warn");
    }

    const built = await readBuiltSitemap(outDir);
    const live = await fetchLiveSitemap(fetchImpl, site);
    const { added, changed, removed } = changedUrls(built, live);
    const urls = [...added, ...changed, ...removed];
    const summary = `${added.length} added, ${changed.length} changed, ${removed.length} removed`;
    if (urls.length === 0) return skip(`no URL changed since the live deploy (${built.size} in the sitemap).`);
    if (dryRun) {
      log.log(`IndexNow: dry run, would submit ${urls.length} URLs (${summary}):\n${urls.join("\n")}`);
      return { submitted: 0, skipped: "dry run", urls };
    }

    const statuses = await submitUrls(fetchImpl, { key, urls, site });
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

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await runIndexNow({ dryRun: process.argv.includes("--dry-run") });
}
