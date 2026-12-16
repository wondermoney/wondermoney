#!/usr/bin/env node
// The docs build's last step: tells search engines, through IndexNow, which URLs this production
// deploy adds, changes or removes, by comparing the sitemap `next build` just wrote with the one
// docs.wonder.money still serves (the previous deploy's). A docs page's <lastmod> is the date its
// source last changed (content/lastmod.json, lib/lastmod.ts), so a deploy submits the pages it
// changed and nothing else.
//
// The step itself is packages/indexnow, which the landing site shares; this file gives it the docs
// site, its sitemap and the build output. The key comes from INDEXNOW_KEY (Vercel, the docs
// project) and the site serves it at /indexnow-key.txt (app/indexnow-key.txt/route.ts). Setup:
// docs/ai-referral-measurement.md at the repository root, step 4.
//
// It never fails the build, submits nothing until the live site serves the key, and runs only in
// production builds (VERCEL_ENV=production) or when asked:
//
//   INDEXNOW_SUBMIT=1   submit from any build          INDEXNOW_SUBMIT=0   never submit
//
//   node scripts/indexnow-submit.mjs [--dry-run]   (--dry-run lists the URLs and posts nothing)

import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { loadSitemap, runIndexNow } from '@wondermoney/indexnow';

export const DEFAULT_SITE = 'https://docs.wonder.money';
export const SITEMAP_PATH = '/sitemap.xml';
export const USER_AGENT = 'WonderMoneyDocsBuild/1.0 (+https://docs.wonder.money)';
/** Where `next build` writes prerendered route bodies: /sitemap.xml is `sitemap.xml.body`. */
export const NEXT_APP_DIR = fileURLToPath(new URL('../.next/server/app', import.meta.url));

/**
 * The site's origin, as lib/metadata.ts builds the sitemap's URLs (never throws).
 * @param {Record<string, string | undefined>} [env]
 */
export function siteOrigin(env = process.env) {
  return URL.parse(env.NEXT_PUBLIC_SITE_URL ?? DEFAULT_SITE)?.origin ?? DEFAULT_SITE;
}

/**
 * The sitemap of the build in `appDir`: every URL with its lastmod.
 * @param {{ appDir?: string; site?: string }} [options]
 */
export function readBuiltSitemap({ appDir = NEXT_APP_DIR, site = siteOrigin() } = {}) {
  return loadSitemap((url) => readFile(join(appDir, `${new URL(url).pathname}.body`), 'utf8'), `${site}${SITEMAP_PATH}`);
}

/**
 * The whole step. Returns what it did and never throws.
 * @param {{ env?: Record<string, string | undefined>; fetchImpl?: typeof fetch; appDir?: string; dryRun?: boolean; log?: Pick<Console, 'log' | 'warn'> }} [options]
 */
export function runDocsIndexNow({ env = process.env, fetchImpl = fetch, appDir = NEXT_APP_DIR, dryRun = false, log = console } = {}) {
  const site = siteOrigin(env);
  return runIndexNow({
    site,
    sitemapUrl: `${site}${SITEMAP_PATH}`,
    readBuiltSitemap: () => readBuiltSitemap({ appDir, site }),
    userAgent: USER_AGENT,
    env,
    fetchImpl,
    dryRun,
    log,
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await runDocsIndexNow({ dryRun: process.argv.includes('--dry-run') });
}
