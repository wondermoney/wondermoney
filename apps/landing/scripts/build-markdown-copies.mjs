// After `astro build`: writes the Markdown copy of every page that names one
// (`<link rel="alternate" type="text/markdown">`, from `SEO.astro`) next to it as `<page path>.md`,
// and an `llms-full.txt` beside every `llms.txt` (`src/lib/pageMarkdown.ts`). The build fails when
// a sitemap page has no copy, a page outside the sitemap names one, a copy holds a word its page
// does not show, or an llms.txt lists a copy that was not written. The files go into `dist/client`
// and, as the Vercel adapter copied that folder before this step ran, into `.vercel/output/static`.
// `vercel.json` serves them as `text/markdown` with a canonical `Link` to the page.
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs"
import { dirname, join, sep } from "node:path"
import { fileURLToPath } from "node:url"

import { MARKDOWN_SITE_URL, markdownPath } from "../src/lib/markdownCopies.ts"
import { buildLlmsFullTxt, pageMarkdown, wordsMissingFromPage } from "../src/lib/pageMarkdown.ts"

export const OUT_DIR = fileURLToPath(new URL("../dist/client", import.meta.url))
export const VERCEL_STATIC_DIR = fileURLToPath(new URL("../.vercel/output/static", import.meta.url))

const locs = (xml) => [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((match) => match[1])

/** The paths the built sitemap lists. */
export function sitemapPaths(outDir) {
  return new Set(
    locs(readFileSync(join(outDir, "sitemap-index.xml"), "utf8")).flatMap((sitemapUrl) =>
      locs(readFileSync(join(outDir, new URL(sitemapUrl).pathname), "utf8")).map((url) => new URL(url).pathname),
    ),
  )
}

/** The `href` of a page's `<link rel="alternate" type="text/markdown">`, if it has one. */
export function markdownAlternateOf(html) {
  return /<link rel="alternate" type="text\/markdown" href="([^"]+)"/.exec(html)?.[1]
}

/**
 * Writes the copies and the llms-full.txt files into `outDir` (and `mirrorDir`, when it exists).
 * Returns what it wrote and every failure; it never throws on a page.
 */
export function buildMarkdownCopies({ outDir = OUT_DIR, mirrorDir = VERCEL_STATIC_DIR } = {}) {
  const started = Date.now()
  const failures = []
  const mirror = mirrorDir && existsSync(mirrorDir) ? mirrorDir : undefined
  const write = (file, text) => {
    for (const dir of mirror ? [outDir, mirror] : [outDir]) {
      mkdirSync(dirname(join(dir, file)), { recursive: true })
      writeFileSync(join(dir, file), text)
    }
  }
  const sitemap = sitemapPaths(outDir)
  const copies = new Map()
  let bytes = 0

  for (const file of readdirSync(outDir, { recursive: true, encoding: "utf8" })) {
    if (!file.endsWith(".html")) continue
    const path = `/${file.split(sep).join("/")}`.replace(/(\/index)?\.html$/, "") || "/"
    const html = readFileSync(join(outDir, file), "utf8")
    const alternate = markdownAlternateOf(html)
    if (!alternate) {
      if (sitemap.has(path)) failures.push(`${path} is in the sitemap but names no Markdown copy`)
      continue
    }
    if (!sitemap.has(path)) {
      failures.push(`${path} names a Markdown copy but the sitemap leaves it out`)
      continue
    }
    const copyPath = markdownPath(path)
    if (alternate !== `${MARKDOWN_SITE_URL}${copyPath}`) {
      failures.push(`${path} names ${alternate} as its Markdown copy, not ${MARKDOWN_SITE_URL}${copyPath}`)
      continue
    }
    let markdown
    try {
      markdown = pageMarkdown(html, path)
    } catch (error) {
      failures.push(`${path}: ${error.message}`)
      continue
    }
    const missing = wordsMissingFromPage(markdown, html)
    if (missing.length > 0) {
      failures.push(`${copyPath} says ${missing.slice(0, 10).map((word) => `"${word}"`).join(", ")}, which ${path} does not show`)
      continue
    }
    write(copyPath.slice(1), markdown)
    copies.set(copyPath, markdown)
    bytes += Buffer.byteLength(markdown)
  }

  const llmsFull = []
  const llmsFiles = readdirSync(outDir, { recursive: true, encoding: "utf8" })
    .map((file) => file.split(sep).join("/"))
    .filter((file) => file === "llms.txt" || /^[^/]+\/llms\.txt$/.test(file))
    .sort()
  if (!llmsFiles.includes("llms.txt")) failures.push("/llms.txt was not built")
  for (const file of llmsFiles) {
    const { text, paths, missing } = buildLlmsFullTxt(readFileSync(join(outDir, file), "utf8"), (path) => copies.get(path))
    for (const path of missing) failures.push(`/${file} lists ${path}, which was not written`)
    if (paths.length === 0) failures.push(`/${file} lists no Markdown copy for its llms-full.txt`)
    const fullFile = file.replace(/llms\.txt$/, "llms-full.txt")
    write(fullFile, text)
    llmsFull.push({ file: fullFile, pages: paths.length - missing.length, bytes: Buffer.byteLength(text) })
  }

  return { copies: copies.size, bytes, llmsFull, failures, ms: Date.now() - started, mirrored: Boolean(mirror) }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const result = buildMarkdownCopies()
  if (result.failures.length > 0) {
    console.error(`Markdown copies failed:\n${result.failures.join("\n")}`)
    process.exit(1)
  }
  const mb = (n) => `${(n / 1024 / 1024).toFixed(1)} MB`
  const full = result.llmsFull.reduce((sum, { bytes }) => sum + bytes, 0)
  console.log(
    `Markdown copies: ${result.copies} pages (${mb(result.bytes)}) and ${result.llmsFull.length} llms-full.txt files (${mb(full)}) in ${(result.ms / 1000).toFixed(1)} s${result.mirrored ? "" : ", not mirrored: no Vercel output"}.`,
  )
}
