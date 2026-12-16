/**
 * The Markdown copy of a built page (`<page path>.md`), for coding agents and AI assistants that
 * read `/llms.txt` and fetch the pages it lists, and `/llms-full.txt`, those copies in one file.
 *
 * A copy is converted from the page's own built HTML after `astro build`
 * (`scripts/build-markdown-copies.mjs`), so it says what the page says: the `<main>` element, with
 * the breadcrumb trail, buttons, images, decorative (`aria-hidden`), hidden and screen-reader-only
 * marks and scripts left out, and a calculator's fields as the values they show. Nothing is added:
 * `wordsMissingFromPage` fails the build on a word the page does not show. Links become absolute,
 * so a copy also reads correctly inside `/llms-full.txt`.
 *
 * Imported by a Node script as well as by Astro, so it imports packages and `.ts` files only, never
 * `@/` paths.
 */
import { fromHtml } from "hast-util-from-html"
import { toMdast } from "hast-util-to-mdast"
import { gfmToMarkdown } from "mdast-util-gfm"
import { toMarkdown } from "mdast-util-to-markdown"

import { MARKDOWN_SITE_URL, pagePathOfMarkdown } from "./markdownCopies.ts"

type HastRoot = ReturnType<typeof fromHtml>
type HastNode = HastRoot["children"][number]
type HastElement = Extract<HastNode, { type: "element" }>
type HastParent = HastRoot | HastElement

const DROPPED_TAGS = new Set([
	"script", "style", "template", "noscript", "svg", "canvas",
	"img", "picture", "video", "audio", "iframe", "object",
	// Buttons act on the page; a field shows its value instead (`controlText`).
	"button", "textarea", "datalist",
])
// The fields whose value the page shows as text in a box.
const TEXT_INPUT_TYPES = new Set(["text", "number", "search", "email", "tel", "url", "date", "month"])
// Tailwind's `hidden` with no screen breakpoint that shows it again (`hidden md:block` is shown;
// `hidden print:block`, the printable summary, is not).
const SHOWN_AGAIN = /^(?:sm|md|lg|xl|2xl):(?:block|inline|inline-block|flex|inline-flex|grid|inline-grid|table|table-row|table-cell|contents|list-item|flow-root)$/u

function classesOf(node: HastElement): string[] {
	const className: unknown = node.properties.className
	return Array.isArray(className) ? className.map(String) : typeof className === "string" ? className.split(/\s+/u) : []
}

function isDropped(node: HastElement): boolean {
	if (DROPPED_TAGS.has(node.tagName)) return true
	const { ariaHidden, ariaLabel, hidden } = node.properties
	if (String(ariaHidden) === "true" || (hidden !== undefined && hidden !== false && hidden !== null)) return true
	// The breadcrumb trail repeats the site's structure, not the page's content.
	if (node.tagName === "nav" && ariaLabel === "Breadcrumb") return true
	const classes = classesOf(node)
	// Screen-reader-only text ("Monthly breakdown" after "Year 1") is not shown either.
	if (classes.includes("sr-only")) return true
	return classes.includes("hidden") && !classes.some((name) => SHOWN_AGAIN.test(name))
}

// Where trailing space moves out of an element: Markdown emphasis cannot end in a space (it would
// be written as `&#x20;`), and a link's text reads better without one.
const TRIMMED_TAGS = new Set(["strong", "em", "b", "i", "a"])

/** `<strong>Start </strong>now` → `<strong>Start</strong> now`. Returns the space moved out, if any. */
function outerSpace(node: HastNode): HastNode[] {
	if (node.type !== "element" || !TRIMMED_TAGS.has(node.tagName)) return []
	const last = node.children.at(-1)
	if (last?.type !== "text" || !/\s$/u.test(last.value)) return []
	last.value = last.value.trimEnd()
	return [{ type: "text", value: " " }]
}

/**
 * What a calculator field shows: a text field its value (never its placeholder), a drop-down its
 * selected option. Checkboxes, radio buttons and hidden fields show no text of their own.
 */
function controlText(node: HastElement): HastNode[] | undefined {
	if (node.tagName === "input") {
		const { type, value } = node.properties
		const shown = TEXT_INPUT_TYPES.has(String(type ?? "text")) && value !== undefined && value !== null ? String(value).trim() : ""
		return shown ? [shownAs(shown)] : []
	}
	if (node.tagName === "select") {
		const options = node.children.filter((child): child is HastElement => child.type === "element" && child.tagName === "option")
		const selected = options.find((option) => option.properties.selected !== undefined && option.properties.selected !== false) ?? options[0]
		const shown = selected ? textOf(selected).trim() : ""
		return shown ? [shownAs(shown)] : []
	}
	return undefined
}

// A span, so the value is set apart from the label and unit around it like any other element.
const shownAs = (value: string): HastElement => ({ type: "element", tagName: "span", properties: {}, children: [{ type: "text", value }] })

function textOf(node: HastNode): string {
	if (node.type === "text") return node.value
	return "children" in node ? node.children.map((child) => textOf(child as HastNode)).join("") : ""
}

/**
 * Drops what the copy leaves out, and puts a space between two elements that touch
 * (`<span>Housing</span><span>€1,200</span>`, or two `<div>`s in a table cell): the page's CSS sets
 * them apart, and Markdown would run them together. Between blocks the space is ignored.
 */
function prune(node: HastParent): void {
	const kept = node.children
		.filter((child) => !(child.type === "comment" || (child.type === "element" && isDropped(child))))
		.flatMap((child) => (child.type === "element" ? (controlText(child) ?? [child]) : [child]))
	node.children = kept.flatMap((child, index) => {
		const spaced = [child, ...outerSpace(child)]
		return index > 0 && child.type === "element" && kept[index - 1]?.type === "element" ? [{ type: "text" as const, value: " " }, ...spaced] : spaced
	}) as typeof node.children
	for (const child of node.children) if (child.type === "element") prune(child)
}

// What stays itself in a table cell; any other element there becomes a span (below).
const CELL_PHRASING = new Set(["a", "strong", "em", "b", "i", "code", "del", "s", "span", "td", "th"])

/**
 * A Markdown table cell holds one line of text, so the blocks inside a cell (a list, a `<details>`
 * with its summary, two `<div>`s) become spans, set apart by the spaces `prune` puts between
 * touching elements, rather than lines that would break the table or words run together.
 */
function flattenCells(node: HastElement, inCell = false): void {
	const cell = inCell || node.tagName === "td" || node.tagName === "th"
	// A row's label can be a button that opens the row; anything else dropped stays dropped.
	if (inCell && !CELL_PHRASING.has(node.tagName) && (node.tagName === "button" || !DROPPED_TAGS.has(node.tagName))) node.tagName = "span"
	for (const child of node.children) if (child.type === "element") flattenCells(child, cell)
}

/** Every link as an absolute URL, resolved against the page's own URL. */
function absolutizeLinks(node: HastElement, base: string): void {
	const { href } = node.properties
	if (typeof href === "string") {
		try {
			node.properties.href = new URL(href, base).href
		} catch {
			// Left as written: the page links it the same way.
		}
	}
	for (const child of node.children) if (child.type === "element") absolutizeLinks(child, base)
}

/** The page's `<main>` element as written, parsed on its own (much faster than the whole page). */
function mainHtml(html: string): string | undefined {
	return /<main\b[\s\S]*<\/main>/u.exec(html)?.[0]
}

type MdastNode = ReturnType<typeof toMdast> | { type: string; spread?: boolean | null; children?: MdastNode[] }

/** Lists without a blank line between items, as the page shows them. */
function tighten(node: MdastNode): void {
	if ((node.type === "list" || node.type === "listItem") && "spread" in node) node.spread = false
	if ("children" in node && Array.isArray(node.children)) for (const child of node.children) tighten(child as MdastNode)
}

/** The `<main>` of the page at `path` as GitHub-flavoured Markdown; throws when the page has none. */
export function pageMarkdown(html: string, path: string): string {
	const source = mainHtml(html)
	const main = source === undefined ? undefined : fromHtml(source, { fragment: true }).children.find((node) => node.type === "element" && node.tagName === "main")
	if (main?.type !== "element") throw new Error(`${path} has no <main> to convert`)
	flattenCells(main)
	prune(main)
	absolutizeLinks(main, `${MARKDOWN_SITE_URL}${path}`)
	const tree = toMdast({ type: "root", children: main.children })
	tighten(tree)
	return toMarkdown(tree, {
		// Cells unpadded: aligning the columns of the comparators' wide tables would double their size.
		extensions: [gfmToMarkdown({ tablePipeAlign: false })],
		bullet: "-",
		emphasis: "_",
		rule: "-",
		fences: true,
	})
		.replace(/\n{3,}/gu, "\n\n")
		.trim()
		.concat("\n")
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: "\u00a0" }
const decode = (text: string) =>
	text.replace(/&(?:#(\d+)|#x([\da-f]+)|(\w+));/giu, (entity, dec, hex, name) =>
		dec ? String.fromCodePoint(Number(dec)) : hex ? String.fromCodePoint(Number.parseInt(hex, 16)) : (ENTITIES[name] ?? entity),
	)
const WORD = /[\p{L}\p{N}]+/gu
const INLINE_TAG = /<\/?(?:a|abbr|b|bdi|code|data|del|em|i|kbd|mark|q|s|small|span|strong|sub|sup|time|u)\b[^>]*>/giu
const wordsOf = (text: string) => text.match(WORD) ?? []

/**
 * The words of `markdown` that the page's `<main>` does not show, in order and without repeats.
 * A word is a run of letters and digits; link targets and list numbers are not words. Empty for a
 * faithful copy.
 */
export function wordsMissingFromPage(markdown: string, html: string): string[] {
	const text = (mainHtml(html) ?? "").replace(/<!--[\s\S]*?-->/gu, "").replace(/<(script|style|template|svg)\b[\s\S]*?<\/\1>/giu, " ")
	// Inline tags read both as nothing (a word split by `<b>`) and as a space (two touching spans);
	// any other tag ends a word.
	// A field shows its value; a drop-down's options are text of the page already.
	const values = [...text.matchAll(/<input\b[^>]*?\svalue="([^"]*)"/gu)].map((match) => match[1]!).join(" ")
	const shown = new Set([
		...wordsOf(decode(text.replace(INLINE_TAG, "").replace(/<[^>]+>/gu, " "))),
		...wordsOf(decode(text.replace(/<[^>]+>/gu, " "))),
		...wordsOf(decode(values)),
	])
	const prose = decode(
		markdown
			// An ordered list's numbers, which the page draws with CSS.
			.replace(/^(\s*)\d+[.)](?=\s)/gmu, "$1")
			.replace(/\]\([^)\s]*(?:\s+"[^"]*")?\)/gu, "]")
			.replace(/<https?:\/\/[^>\s]+>/gu, " ")
			.replace(/\\(.)/gu, "$1"),
	)
	return [...new Set(wordsOf(prose).filter((word) => !shown.has(word)))]
}

/**
 * `/llms-full.txt` from an `/llms.txt`: its heading, summary and paragraph, then the Markdown copy
 * of every page of this site it lists except the locale home pages (so the features, comparisons,
 * tools and guides), in the same order, each under its page's URL. `markdownOf` reads a copy by
 * its path (`/en/tools.md`); `missing` holds the listed copies it could not read, and the build
 * fails on any.
 */
export function buildLlmsFullTxt(
	llmsTxt: string,
	markdownOf: (path: string) => string | undefined,
): { text: string; paths: string[]; missing: string[] } {
	const head = llmsTxt.split(/\n## /u)[0]!.trimEnd()
	const copyUrl = new RegExp(`\\]\\(${MARKDOWN_SITE_URL.replaceAll(".", "\\.")}(/[^)\\s]+\\.md)\\)`, "gu")
	const isHome = (path: string) => /^\/[^/]+\.md$/u.test(path)
	const paths = [...new Set([...llmsTxt.matchAll(copyUrl)].map((match) => match[1]!))].filter((path) => !isHome(path))
	const missing: string[] = []
	const parts = paths.flatMap((path) => {
		const markdown = markdownOf(path)
		if (markdown === undefined) {
			missing.push(path)
			return []
		}
		return ["---", "", `${MARKDOWN_SITE_URL}${pagePathOfMarkdown(path)}`, "", markdown.trimEnd(), ""]
	})
	return { text: [head, "", ...parts].join("\n"), paths, missing }
}
