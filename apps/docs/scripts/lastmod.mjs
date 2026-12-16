#!/usr/bin/env node
// Keeps content/lastmod.json current: for every file a sitemap page is rendered from, the SHA-256
// of its content and the date that content was first seen. app/sitemap.ts reads the dates from it
// (lib/lastmod.ts), so a page's <lastmod> moves only when its own source changes, two builds of
// the same commit write the same sitemap, and the IndexNow step (scripts/indexnow-submit.mjs)
// submits exactly the pages that changed. Vercel builds from a shallow clone, so the build never
// asks git; this script runs where the history is, and its output is committed.
//
//   pnpm --filter @wondermoney/docs lastmod     update the manifest after changing pages
//   node scripts/lastmod.mjs --check            exit 1 when it is stale (the docs lint runs it)
//
// A file whose content changed gets today's date (UTC). A file the manifest has never seen gets
// the date of the last commit that touched it when that commit holds its current content, or today
// when it is uncommitted. Entries of deleted files are dropped. On a merge conflict in the
// manifest, take either side and run the script again.
//
// The tracked files are the docs pages (content/docs, each locale its own file) and the pages
// under app/: the home page (one file for every locale) and the legal pages. Components, layouts
// and the OpenAPI document the API reference renders are not tracked: a change to them is not a
// change to one page's content.

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

/** @typedef {{ date: string; sha256: string }} LastmodEntry */
/** @typedef {Record<string, LastmodEntry>} LastmodManifest */

export const DOCS_ROOT = fileURLToPath(new URL('..', import.meta.url));
export const MANIFEST_FILE = 'content/lastmod.json';
export const UPDATE_COMMAND = 'pnpm --filter @wondermoney/docs lastmod';

/** Files under `dir` (relative to `root`) whose path matches `pattern`, root-relative with `/`. */
function filesUnder(root, dir, pattern) {
  const absolute = join(root, dir);
  if (!existsSync(absolute)) return [];
  return readdirSync(absolute, { recursive: true, encoding: 'utf8' })
    .map((file) => relative(root, join(absolute, file)).split(sep).join('/'))
    .filter((file) => pattern.test(file));
}

/**
 * The files the sitemap's pages are rendered from, relative to the docs app and sorted: every
 * docs page (`content/docs/<locale>/<path>.mdx`) and every `page.tsx` or `page.mdx` under `app/` but
 * the docs catch-all, which renders the content files.
 * @param {string} [root]
 * @returns {string[]}
 */
export function pageSources(root = DOCS_ROOT) {
  return [
    ...filesUnder(root, 'content/docs', /\.mdx?$/).filter((file) => !file.endsWith('/AGENTS.md')),
    ...filesUnder(root, 'app', /(^|\/)page\.(tsx|mdx)$/).filter((file) => !file.includes('/[[...slug]]/')),
  ].sort();
}

/**
 * SHA-256 of a file's content, line endings normalised so a checkout with CRLF hashes the same.
 * @param {string} file
 * @param {string} [root]
 */
export function contentHash(file, root = DOCS_ROOT) {
  return createHash('sha256')
    .update(readFileSync(join(root, file), 'utf8').replace(/\r\n/g, '\n'))
    .digest('hex');
}

/**
 * @param {string} [root]
 * @returns {LastmodManifest}
 */
export function readManifest(root = DOCS_ROOT) {
  const path = join(root, MANIFEST_FILE);
  return existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : {};
}

/** One entry per line, so concurrent changes to different pages merge cleanly. */
export function formatManifest(/** @type {LastmodManifest} */ manifest) {
  const lines = Object.keys(manifest)
    .sort()
    .map((file) => `  ${JSON.stringify(file)}: ${JSON.stringify({ date: manifest[file].date, sha256: manifest[file].sha256 })}`);
  return `{\n${lines.join(',\n')}\n}\n`;
}

/**
 * What the manifest gets wrong: files with no entry or a different hash, and entries for files
 * that are no longer pages.
 * @param {LastmodManifest} manifest
 * @param {string} [root]
 */
export function staleEntries(manifest, root = DOCS_ROOT) {
  const sources = pageSources(root);
  const stale = sources.filter((file) => manifest[file]?.sha256 !== contentHash(file, root));
  const listed = new Set(sources);
  const removed = Object.keys(manifest).filter((file) => !listed.has(file));
  return { stale, removed };
}

const utcToday = () => new Date().toISOString().slice(0, 10);

/** The date of the last commit of `file`, when that commit holds the file's current content. */
export function committedDate(/** @type {string} */ file, root = DOCS_ROOT) {
  const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  try {
    const date = git('log', '-1', '--format=%cs', '--', file);
    if (!date) return undefined;
    git('diff', '--quiet', 'HEAD', '--', file); // throws when the working copy differs
    return date;
  } catch {
    return undefined;
  }
}

/**
 * The manifest with every page's entry current: unchanged entries kept, changed ones dated
 * `today`, new ones dated by `firstSeen` (or `today`), and entries of deleted files dropped.
 * @param {LastmodManifest} manifest
 * @param {{ root?: string; today?: string; firstSeen?: (file: string) => string | undefined }} [options]
 * @returns {LastmodManifest}
 */
export function updateManifest(manifest, { root = DOCS_ROOT, today = utcToday(), firstSeen = (file) => committedDate(file, root) } = {}) {
  /** @type {LastmodManifest} */
  const updated = {};
  for (const file of pageSources(root)) {
    const sha256 = contentHash(file, root);
    const entry = manifest[file];
    if (entry?.sha256 === sha256) updated[file] = entry;
    else updated[file] = { date: entry ? today : (firstSeen(file) ?? today), sha256 };
  }
  return updated;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const manifest = readManifest();
  if (process.argv.includes('--check')) {
    const { stale, removed } = staleEntries(manifest);
    if (stale.length + removed.length > 0) {
      console.error(`${MANIFEST_FILE} is stale: run \`${UPDATE_COMMAND}\` and commit the result.`);
      for (const file of stale) console.error(`  changed or new: ${file}`);
      for (const file of removed) console.error(`  no longer a page: ${file}`);
      process.exit(1);
    }
    console.log(`${MANIFEST_FILE} is current.`);
  } else {
    const updated = updateManifest(manifest);
    writeFileSync(join(DOCS_ROOT, MANIFEST_FILE), formatManifest(updated));
    const changed = Object.keys(updated).filter((file) => manifest[file]?.sha256 !== updated[file].sha256);
    const removed = Object.keys(manifest).filter((file) => !(file in updated));
    console.log(`${MANIFEST_FILE}: ${Object.keys(updated).length} pages, ${changed.length} new or changed, ${removed.length} removed.`);
  }
}
