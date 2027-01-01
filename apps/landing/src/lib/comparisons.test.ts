import { existsSync, readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { describe, expect, it } from "vitest"
import {
	COMPARISON_CORRECTION_TEMPLATE,
	COMPARISON_ROUTE_IDS,
	COMPARISON_ROWS,
	COMPARISON_STALE_AFTER_DAYS,
	COMPARISONS,
	comparisonCorrectionUrl,
	comparisonTrademarkKey,
	daysSinceChecked,
	getComparison,
} from "./comparisons"
import { getComparisonStaticPaths } from "./pageStaticPaths"
import { SUPPORTED_LANGS, getLocalizedSlug, toLocalizedPath, toLocalizedPathname } from "./routes"
import { isSitemapPage } from "./sitemap"
import { getTranslations } from "./translations"

const PAGE_KEYS = [
	"metaTitle",
	"metaDescription",
	"heroTitle",
	"heroSubtitle",
	"verdict",
	"chooseThem1",
	"chooseThem2",
	"chooseThem3",
	"chooseUs1",
	"chooseUs2",
	"chooseUs3",
] as const

const SHARED_KEYS = [
	"eyebrow",
	"disclosure",
	"tableTitle",
	"tableSubtitle",
	"featureLabel",
	"chooseTitle",
	"chooseThem",
	"chooseUs",
	"verdictTitle",
	"sourcesTitle",
	"sourcesNote",
	"howFreeTitle",
	"howFree",
	"correction",
	"correctionLink",
	"correctionNote",
	"moreTitle",
	"roundup",
	"trademark",
	"ctaHeadline",
	"ctaBody",
] as const

describe("comparison pages", () => {
	it("has one registry entry per comparison route", () => {
		expect(Object.keys(COMPARISONS).sort()).toEqual([...COMPARISON_ROUTE_IDS].sort())
	})

	it.each(COMPARISON_ROUTE_IDS)("%s names its sources and the day they were read", (routeId) => {
		const { sources, checked, rows } = getComparison(routeId)
		expect(sources.length).toBeGreaterThan(0)
		for (const { title, url } of sources) {
			expect(title.trim()).not.toBe("")
			expect(new URL(url).protocol).toBe("https:")
		}
		expect(checked).toMatch(/^\d{4}-\d{2}-\d{2}$/u)
		expect(Number.isNaN(Date.parse(checked))).toBe(false)
		expect(new Set(rows).size).toBe(rows.length)
		expect(rows.every((row) => (COMPARISON_ROWS as readonly string[]).includes(row))).toBe(true)
		expect(rows).toContain("price")
		expect(rows).toContain("platforms")
		expect(rows).toEqual(COMPARISON_ROWS.filter((row) => (rows as readonly string[]).includes(row)))
	})

	it.each(COMPARISON_ROUTE_IDS)("%s names at least one row where the competitor is ahead", (routeId) => {
		const { ahead, rows } = getComparison(routeId)
		expect(ahead.length).toBeGreaterThan(0)
		for (const row of ahead) expect(rows).toContain(row)
	})

	it.each(COMPARISON_ROUTE_IDS)(`%s was checked against its sources in the last ${COMPARISON_STALE_AFTER_DAYS} days`, (routeId) => {
		const { checked, competitor } = getComparison(routeId)
		const age = daysSinceChecked(checked, new Date())
		expect(
			age,
			`${routeId}: ${competitor} was last checked on ${checked}, ${age} days ago. Re-read every page in its sources, ` +
				`correct the copy in all six locales where they changed, and set checked to the day you read them.`,
		).toBeLessThanOrEqual(COMPARISON_STALE_AFTER_DAYS)
		expect(age, `${routeId}: checked ${checked} is in the future`).toBeGreaterThanOrEqual(0)
	})

	it.each(COMPARISON_ROUTE_IDS)("%s dates a source on its own only when it was read after the rest", (routeId) => {
		const { sources, checked } = getComparison(routeId)
		for (const source of sources) {
			if (source.checked === undefined) continue
			expect(source.checked, source.url).toMatch(/^\d{4}-\d{2}-\d{2}$/u)
			expect(source.checked > checked, `${source.url}: drop its date, the whole entry was checked since`).toBe(true)
			expect(daysSinceChecked(source.checked, new Date()), source.url).toBeGreaterThanOrEqual(0)
		}
	})

	it("counts the days since a check in whole UTC days", () => {
		expect(daysSinceChecked("2026-12-11", new Date("2026-12-11T23:59:00Z"))).toBe(0)
		expect(daysSinceChecked("2026-12-11", new Date("2027-03-21T00:00:00Z"))).toBe(100)
		expect(daysSinceChecked("2026-12-11", new Date("2027-03-22T00:00:00Z"))).toBe(COMPARISON_STALE_AFTER_DAYS + 1)
	})

	it("prints the shared trademark line unless a page has its own", () => {
		expect(comparisonTrademarkKey({ ns: "compareExample" })).toBe("lp.comparison.trademark")
		expect(comparisonTrademarkKey({ ns: "compareExample", ownTrademarkLine: true })).toBe("lp.compareExample.trademark")
		// Sure's README says "Sure" is not a trademark; "Maybe" is Maybe Finance, Inc.'s.
		expect(comparisonTrademarkKey(getComparison("compareSure"))).toBe("lp.compareSure.trademark")
		expect(getTranslations("en")("lp.compareSure.trademark")).toBe(
			"Maybe is a trademark of Maybe Finance, Inc. WonderMoney is not affiliated with or endorsed by Sure or Maybe Finance.",
		)
	})

	it("links each page to the correction form, with the page filled in", () => {
		const template = fileURLToPath(new URL(`../../../../.github/ISSUE_TEMPLATE/${COMPARISON_CORRECTION_TEMPLATE}`, import.meta.url))
		const form = readFileSync(template, "utf8")
		for (const id of ["page", "wrong", "source"]) expect(form).toMatch(new RegExp(`^\\s+id: ${id}$`, "mu"))

		const url = new URL(comparisonCorrectionUrl("https://wonder.money/en/compare/actual-budget"))
		expect(`${url.origin}${url.pathname}`).toBe("https://github.com/wondermoney/wondermoney/issues/new")
		expect(url.searchParams.get("template")).toBe(COMPARISON_CORRECTION_TEMPLATE)
		expect(url.searchParams.get("page")).toBe("https://wonder.money/en/compare/actual-budget")
	})

	describe.each(SUPPORTED_LANGS)("%s", (locale) => {
		const t = getTranslations(locale)
		const catalogue = JSON.parse(
			readFileSync(fileURLToPath(new URL(`../locales/${locale}/common.json`, import.meta.url)), "utf8"),
		) as { lp: Record<string, { rows?: Record<string, string> }> }

		it("has the shared labels and WonderMoney's column", () => {
			for (const key of SHARED_KEYS) expect(t(`lp.comparison.${key}`, { name: "Name", date: "Date" }).trim()).not.toBe("")
			for (const row of COMPARISON_ROWS) {
				expect(t(`lp.comparison.rows.${row}.label`).trim()).not.toBe("")
				expect(t(`lp.comparison.rows.${row}.wonderMoney`).trim()).not.toBe("")
			}
		})

		it.each(COMPARISON_ROUTE_IDS)("has the copy of %s, with a cell for exactly the rows it shows", (routeId) => {
			const { ns, rows, competitor } = getComparison(routeId)
			for (const key of PAGE_KEYS) expect(t(`lp.${ns}.${key}`).trim()).not.toBe("")
			expect(t(`lp.${ns}.heroTitle`)).toContain(competitor)
			expect(Object.keys(catalogue.lp[ns]?.rows ?? {}).sort()).toEqual([...rows].sort())
		})

		it.each(COMPARISON_ROUTE_IDS)("has %s's own trademark line exactly when the page prints one", (routeId) => {
			const comparison = getComparison(routeId)
			const own = (catalogue.lp[comparison.ns] as Record<string, unknown> | undefined)?.trademark
			if (comparisonTrademarkKey(comparison) === "lp.comparison.trademark") expect(own).toBeUndefined()
			else expect(typeof own === "string" && own.trim() !== "").toBe(true)
		})

		it("serves each page at /{locale}/compare/{slug} and keeps it when switching language", () => {
			const paths = getComparisonStaticPaths(locale)
			expect(paths.map(({ props }) => props.routeId)).toEqual([...COMPARISON_ROUTE_IDS])
			for (const { params, props } of paths) {
				const path = toLocalizedPath(props.routeId, locale)
				expect(path).toBe(`/${locale}/compare/${params.comparison}`)
				expect(isSitemapPage(`https://wonder.money${path}`)).toBe(true)
				for (const other of SUPPORTED_LANGS) {
					expect(toLocalizedPathname(path, other)).toBe(toLocalizedPath(props.routeId, other))
				}
			}
		})

		it("has the route file in the locale tree", () => {
			const file = fileURLToPath(new URL(`../pages/${locale}/compare/[comparison].astro`, import.meta.url))
			expect(existsSync(file)).toBe(true)
			expect(readFileSync(file, "utf8")).toContain(`getComparisonStaticPaths("${locale}")`)
		})
	})

	it("gives every comparison a slug of lowercase words and hyphens", () => {
		for (const routeId of COMPARISON_ROUTE_IDS) {
			for (const locale of SUPPORTED_LANGS) {
				expect(getLocalizedSlug(routeId, locale)).toMatch(/^[a-z0-9]+(?:-[a-z0-9]+)*$/u)
			}
		}
	})
})
