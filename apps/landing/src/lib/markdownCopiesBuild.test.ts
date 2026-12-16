import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { buildMarkdownCopies } from "../../scripts/build-markdown-copies.mjs"

// A built site in miniature: the files `astro build` leaves in dist/client.
const SITE = "https://wonder.money"
const page = (path: string, main: string, head = `<link rel="alternate" type="text/markdown" href="${SITE}${path}.md">`) =>
	`<!doctype html><html><head><link rel="canonical" href="${SITE}${path}">${head}</head><body><main>${main}</main></body></html>`
const sitemap = (paths: string[]) =>
	`<?xml version="1.0"?><urlset>${paths.map((path) => `<url><loc>${SITE}${path}</loc></url>`).join("")}</urlset>`
const llmsTxt = (links: string[]) =>
	["# WonderMoney", "", "> Summary.", "", "## Pages", "", ...links.map((path) => `- [Page](${SITE}${path}): A page`), ""].join("\n")

let outDir: string
let mirrorDir: string
const write = (file: string, text: string) => {
	mkdirSync(dirname(join(outDir, file)), { recursive: true })
	writeFileSync(join(outDir, file), text)
}

beforeEach(() => {
	const root = mkdtempSync(join(tmpdir(), "markdown-copies-"))
	outDir = join(root, "client")
	mirrorDir = join(root, "static")
	mkdirSync(mirrorDir, { recursive: true })
	write("sitemap-index.xml", `<sitemapindex><sitemap><loc>${SITE}/sitemap-0.xml</loc></sitemap></sitemapindex>`)
	write("sitemap-0.xml", sitemap(["/en", "/en/features/budgeting"]))
	write("en/index.html", page("/en", "<h1>WonderMoney</h1>"))
	write("en/features/budgeting/index.html", page("/en/features/budgeting", "<h1>Budgets</h1><p>Envelopes.</p>"))
	write("en/go/ad/index.html", page("/en/go/ad", "<h1>Ad</h1>", '<meta name="robots" content="noindex, follow">'))
	write("en/llms.txt", llmsTxt(["/en.md", "/en/features/budgeting.md"]))
	write("llms.txt", llmsTxt(["/en.md", "/en/features/budgeting.md"]))
})

afterEach(() => rmSync(dirname(outDir), { recursive: true, force: true }))

describe("build-markdown-copies", () => {
	it("writes each sitemap page's copy and an llms-full.txt beside each llms.txt, into both output folders", () => {
		const result = buildMarkdownCopies({ outDir, mirrorDir })
		expect(result.failures).toEqual([])
		expect(result.copies).toBe(2)
		for (const dir of [outDir, mirrorDir]) {
			expect(readFileSync(join(dir, "en.md"), "utf8")).toBe("# WonderMoney\n")
			expect(readFileSync(join(dir, "en/features/budgeting.md"), "utf8")).toBe("# Budgets\n\nEnvelopes.\n")
			expect(readFileSync(join(dir, "en/llms-full.txt"), "utf8")).toContain(`${SITE}/en/features/budgeting\n\n# Budgets`)
			expect(existsSync(join(dir, "llms-full.txt"))).toBe(true)
		}
		expect(existsSync(join(outDir, "en/go/ad.md"))).toBe(false)
		expect(result.llmsFull.map(({ file, pages }) => [file, pages])).toEqual([["en/llms-full.txt", 1], ["llms-full.txt", 1]])
	})

	it("fails when an llms.txt lists a copy that was not built", () => {
		write("en/llms.txt", llmsTxt(["/en/features/budgeting.md", "/en/tools.md"]))
		expect(buildMarkdownCopies({ outDir, mirrorDir }).failures).toEqual(["/en/llms.txt lists /en/tools.md, which was not written"])
	})

	it("fails when a sitemap page names no copy, or a page outside the sitemap names one", () => {
		write("en/features/budgeting/index.html", page("/en/features/budgeting", "<h1>Budgets</h1>", ""))
		write("en/go/ad/index.html", page("/en/go/ad", "<h1>Ad</h1>"))
		expect(buildMarkdownCopies({ outDir, mirrorDir }).failures).toEqual(
			expect.arrayContaining([
				"/en/features/budgeting is in the sitemap but names no Markdown copy",
				"/en/go/ad names a Markdown copy but the sitemap leaves it out",
			]),
		)
	})

	it("fails when a page names another path as its copy", () => {
		write("en/features/budgeting/index.html", page("/en/features/budgeting", "<h1>Budgets</h1>", `<link rel="alternate" type="text/markdown" href="${SITE}/en/budgeting.md">`))
		expect(buildMarkdownCopies({ outDir, mirrorDir }).failures).toContain(
			`/en/features/budgeting names ${SITE}/en/budgeting.md as its Markdown copy, not ${SITE}/en/features/budgeting.md`,
		)
	})
})
