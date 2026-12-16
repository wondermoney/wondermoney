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
// The step itself is packages/indexnow, which the docs site shares; this file gives it the
// landing's site, sitemap and build output. It never fails the build: a missing key, an
// unreachable live site or a refused POST logs a warning and the deploy carries on. It submits
// nothing when the live site does not serve the key yet (the first deploy after the key is set),
// since the engines would reject the submission; the deploy after it submits.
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

import * as indexNow from "@wondermoney/indexnow";

export { ENDPOINT, MAX_URLS_PER_REQUEST, TIMEOUT_MS, changedUrls, parseSitemapIndex, parseUrlset, shouldSubmit } from "@wondermoney/indexnow";

export const SITE = "https://wonder.money";
export const USER_AGENT = "WonderMoneyLandingBuild/1.0 (+https://wonder.money)";
export const OUT_DIR = fileURLToPath(new URL("../dist/client", import.meta.url));

const sitemapIndexUrl = (site) => `${site}/sitemap-index.xml`;

/** The sitemap of the build in `outDir`: every URL with its lastmod. */
export function readBuiltSitemap(outDir = OUT_DIR) {
  return indexNow.loadSitemap((url) => readFile(join(outDir, new URL(url).pathname), "utf8"), sitemapIndexUrl(SITE));
}

/** The live site's sitemap. Throws when any part of it cannot be read. */
export function fetchLiveSitemap(fetchImpl, site = SITE) {
  return indexNow.fetchLiveSitemap(fetchImpl, sitemapIndexUrl(site), USER_AGENT);
}

/** POSTs the URLs, at most MAX_URLS_PER_REQUEST at a time. Returns each request's status. */
export function submitUrls(fetchImpl, { key, urls, site = SITE }) {
  return indexNow.submitUrls(fetchImpl, { key, urls, site, userAgent: USER_AGENT });
}

/**
 * The whole step. Returns what it did ({ submitted, skipped? , statuses? }) and never throws.
 */
export function runIndexNow({ env = process.env, fetchImpl = fetch, outDir = OUT_DIR, site = SITE, dryRun = false, log = console } = {}) {
  return indexNow.runIndexNow({
    site,
    sitemapUrl: sitemapIndexUrl(site),
    readBuiltSitemap: () => readBuiltSitemap(outDir),
    userAgent: USER_AGENT,
    env,
    fetchImpl,
    dryRun,
    log,
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await runIndexNow({ dryRun: process.argv.includes("--dry-run") });
}
