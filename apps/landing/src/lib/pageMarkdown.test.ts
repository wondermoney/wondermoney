import { readFileSync } from "node:fs"
import { getTransformedRoutes } from "@vercel/routing-utils"
import { describe, expect, it } from "vitest"
import { llmsFullTxtPath, markdownPath, pagePathOfMarkdown } from "./markdownCopies"
import { buildLlmsFullTxt, pageMarkdown, wordsMissingFromPage } from "./pageMarkdown"

const page = (main: string) =>
	`<!doctype html><html><head><title>T</title></head><body><header><nav aria-label="Global"><a href="/en">Home</a></nav></header><main class="relative">${main}</main><footer>Footer</footer></body></html>`

describe("markdownPath", () => {
	it("puts .md after the page's path, a locale home included", () => {
		expect(markdownPath("/en")).toBe("/en.md")
		expect(markdownPath("/en/features/budgeting")).toBe("/en/features/budgeting.md")
		expect(pagePathOfMarkdown("/pt/ferramentas.md")).toBe("/pt/ferramentas")
		expect(() => markdownPath("/")).toThrow()
		expect(() => markdownPath("/en/")).toThrow()
		expect(llmsFullTxtPath()).toBe("/llms-full.txt")
		expect(llmsFullTxtPath("de")).toBe("/de/llms-full.txt")
	})
})

describe("pageMarkdown", () => {
	it("is the page's <main>, nothing else", () => {
		expect(pageMarkdown(page("<h1>Title</h1><p>Body text.</p>"), "/en/x")).toBe("# Title\n\nBody text.\n")
	})

	it("leaves out the breadcrumb trail, decorative, hidden and screen-reader-only marks, buttons, images and scripts", () => {
		const markdown = pageMarkdown(
			page(
				'<nav aria-label="Breadcrumb"><ol><li><a href="/en">Home</a></li></ol></nav>' +
					'<p>Read on <span aria-hidden="true">→</span><span class="sr-only">opens a menu</span></p>' +
					'<div hidden>Hidden</div><div class="hidden print:block">Printed</div><div class="hidden md:block">Wide screens</div>' +
					'<button type="button">Copy link</button><img src="/a.png" alt="A chart"><script>x()</script><svg><text>Icon</text></svg>',
			),
			"/en/x",
		)
		expect(markdown).toBe("Read on\n\nWide screens\n")
	})

	it("writes a calculator's fields as the values they show, never their placeholders", () => {
		const markdown = pageMarkdown(
			page(
				'<label for="a">Loan amount</label><div><span>€</span><input id="a" type="text" value="200000"><span>years</span></div>' +
					'<input type="text" placeholder="e.g. 3.5"><input type="hidden" value="secret"><input type="checkbox" checked>' +
					'<select><option value="a">Mainland</option><option value="b" selected>Azores</option></select>',
			),
			"/en/x",
		)
		expect(markdown).toContain("€ 200000 years")
		expect(markdown).toContain("Azores")
		expect(markdown).not.toMatch(/Mainland|3\.5|secret|\[x\]/u)
	})

	it("makes links absolute, against the page", () => {
		const markdown = pageMarkdown(page('<p><a href="/en/tools">Tools</a> and <a href="#guide">the guide</a></p>'), "/en/tools/mortgage-calculator")
		expect(markdown).toContain("[Tools](https://wonder.money/en/tools)")
		expect(markdown).toContain("[the guide](https://wonder.money/en/tools/mortgage-calculator#guide)")
	})

	it("keeps touching elements apart, emphasis and links without a trailing space, and lists tight", () => {
		const markdown = pageMarkdown(
			page('<div><span>Housing</span><span>€1,200</span></div><p><strong>Start </strong>now and <a href="/en">read </a>more</p><ul><li>One</li><li>Two</li></ul>'),
			"/en/x",
		)
		expect(markdown).toContain("Housing €1,200")
		expect(markdown).toContain("**Start** now and [read](https://wonder.money/en) more")
		expect(markdown).toContain("- One\n- Two")
	})

	it("keeps a table on one line per row, whatever its cells hold", () => {
		const markdown = pageMarkdown(
			page(
				"<table><thead><tr><th>Product</th><th>Fees</th></tr></thead><tbody><tr><th>Plan A</th>" +
					'<td><details><summary><span>Redemption fees</span></summary><div><p>Original conditions</p><ul><li>1% in year 1</li><li>none after</li></ul></div></details></td></tr></tbody></table>',
			),
			"/en/x",
		)
		expect(markdown).toBe("| Product | Fees |\n| - | - |\n| Plan A | Redemption fees Original conditions 1% in year 1 none after |\n")
	})

	it("fails on a page without <main>", () => {
		expect(() => pageMarkdown("<html><body><p>No main</p></body></html>", "/en/x")).toThrow(/no <main>/u)
	})
})

describe("wordsMissingFromPage", () => {
	const html = page('<h1>Mortgage <b>calc</b>ulator</h1><ol><li><a href="/en/tools">Tools</a></li></ol><p>Rate &lt; 30 anos</p><input type="text" value="200000">')

	it("is empty for the page's own copy", () => {
		expect(wordsMissingFromPage(pageMarkdown(html, "/en/x"), html)).toEqual([])
	})

	it("names a word the page does not show", () => {
		expect(wordsMissingFromPage("# Mortgage calculator\n\nThe best rates in Europe.\n", html)).toEqual(["The", "best", "rates", "in", "Europe"])
	})

	it("does not count link targets, list numbers or a field's value as added words", () => {
		expect(wordsMissingFromPage("1. [Tools](https://wonder.money/en/tools/elsewhere)\n\nRate < 30 anos 200000\n\n<https://wonder.money/x>\n", html)).toEqual([])
	})

	it("does not join the words of two blocks", () => {
		expect(wordsMissingFromPage("Toolsx\n", page("<h1>Tools</h1><p>x</p>"))).toEqual(["Toolsx"])
	})

	it("counts only what <main> shows", () => {
		expect(wordsMissingFromPage("Footer\n", html)).toEqual(["Footer"])
	})
})

describe("buildLlmsFullTxt", () => {
	const llmsTxt = [
		"# WonderMoney",
		"",
		"> Summary.",
		"",
		"About.",
		"",
		"## Start here",
		"",
		"- [Home](https://wonder.money/en.md): Home page",
		"- [Web app](https://app.wonder.money): Sign up",
		"",
		"## Features",
		"",
		"- [Budgets](https://wonder.money/en/features/budgeting.md): Budgets",
		"- [Tools](https://wonder.money/en/tools.md): Tools",
		"- [Budgets again](https://wonder.money/en/features/budgeting.md): Budgets",
		"",
		"## More",
		"",
		"- [llms.txt (Deutsch)](https://wonder.money/de/llms.txt)",
	].join("\n")
	const copies = new Map([
		["/en.md", "# Home\n"],
		["/en/features/budgeting.md", "# Budgets\n\nText.\n"],
		["/en/tools.md", "# Tools\n"],
	])

	it("holds the llms.txt heading, then every listed copy but the home page's, in order, under its page's URL", () => {
		const { text, paths, missing } = buildLlmsFullTxt(llmsTxt, (path) => copies.get(path))
		expect(missing).toEqual([])
		expect(paths).toEqual(["/en/features/budgeting.md", "/en/tools.md"])
		expect(text).toBe(
			"# WonderMoney\n\n> Summary.\n\nAbout.\n\n---\n\nhttps://wonder.money/en/features/budgeting\n\n# Budgets\n\nText.\n\n---\n\nhttps://wonder.money/en/tools\n\n# Tools\n",
		)
	})

	it("reports a listed copy that was not built", () => {
		expect(buildLlmsFullTxt(llmsTxt, (path) => (path === "/en/tools.md" ? undefined : copies.get(path))).missing).toEqual(["/en/tools.md"])
	})
})

describe("vercel.json", () => {
	const config = JSON.parse(readFileSync(new URL("../../vercel.json", import.meta.url), "utf8")) as { headers: Parameters<typeof getTransformedRoutes>[0]["headers"] }
	const { routes, error } = getTransformedRoutes({ headers: config.headers })
	// What Vercel sends with a response for `path`, from the routes it builds out of vercel.json.
	const headersFor = (path: string): Record<string, string> =>
		Object.fromEntries(
			(routes ?? []).flatMap((route) => {
				const { src, headers } = route as { src?: string; headers?: Record<string, string> }
				const match = src && headers ? new RegExp(src).exec(path) : null
				return match && headers
					? Object.entries(headers).map(([key, value]) => [key, value.replace(/\$(\d+)/gu, (_: string, index: string) => match[Number(index)] ?? "")])
					: []
			}),
		)

	it("serves a Markdown copy as text/markdown, canonical to its page", () => {
		expect(error).toBeNull()
		expect(headersFor("/en/features/budgeting.md")).toEqual({
			"Content-Type": "text/markdown; charset=utf-8",
			Link: '<https://wonder.money/en/features/budgeting>; rel="canonical"',
		})
		expect(headersFor("/pt.md").Link).toBe('<https://wonder.money/pt>; rel="canonical"')
	})

	it("leaves the pages themselves alone", () => {
		expect(headersFor("/en/features/budgeting")).toEqual({})
		expect(headersFor("/llms.txt")).toEqual({})
	})
})
