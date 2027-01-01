import { existsSync, readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { describe, expect, it } from "vitest"
import { COMPARISON_STALE_AFTER_DAYS, daysSinceChecked, getComparison } from "./comparisons"
import { SUPPORTED_LANGS, getLocalizedSlug, toLocalizedPath, toLocalizedPathname } from "./routes"
import {
	SELF_HOSTED_COMPETITORS,
	SELF_HOSTED_MISSING,
	SELF_HOSTED_NS,
	SELF_HOSTED_ROWS,
	SELF_HOSTED_WONDERMONEY_KEY,
	selfHostedCellKey,
	selfHostedLabelKey,
	selfHostedListings,
	selfHostedOldestChecked,
} from "./selfHostedApps"
import { isSitemapPage } from "./sitemap"
import { getTranslations } from "./translations"

const ROUTE_ID = "pageSelfHostedApps"
const k = (key: string) => `lp.${SELF_HOSTED_NS}.${key}`
const readPage = (name: string) => readFileSync(fileURLToPath(new URL(`../components/pages/${name}`, import.meta.url)), "utf8")

/** The hosts an app's own site, docs and repository are on: a source anywhere else is a third party. */
const OWN_HOSTS: Record<string, ReadonlyArray<string>> = {
	actualBudget: ["actualbudget.org", "github.com/actualbudget"],
	fava: ["beancount.github.io", "github.com/beancount"],
	fireflyIii: ["docs.firefly-iii.org", "github.com/firefly-iii"],
	ghostfolio: ["ghostfol.io", "github.com/ghostfolio"],
	sure: ["docs.sure.am", "github.com/we-promise"],
}

describe("the registry", () => {
	it.each(SELF_HOSTED_COMPETITORS)("$name has only its own pages as sources", ({ key, sources }) => {
		expect(sources.length).toBeGreaterThan(0)
		expect(new Set(sources.map(({ url }) => url)).size).toBe(sources.length)
		for (const { url } of sources) {
			expect(OWN_HOSTS[key]?.some((host) => url.startsWith(`https://${host}/`)), url).toBe(true)
		}
	})

	it.each(SELF_HOSTED_COMPETITORS)("$name was checked in the last quarter", ({ checked }) => {
		expect(checked).toMatch(/^\d{4}-\d{2}-\d{2}$/u)
		expect(daysSinceChecked(checked, new Date())).toBeLessThanOrEqual(COMPARISON_STALE_AFTER_DAYS)
	})

	it.each(SELF_HOSTED_COMPETITORS.filter(({ routeId }) => routeId))("$name matches its comparison page", ({ name, routeId }) => {
		const comparison = getComparison(routeId!)
		expect(comparison.competitor).toBe(name)
		expect(comparison.selfHostable).toBe(true)
	})

	it("lists WonderMoney once, in alphabetical order with the others", () => {
		const names = selfHostedListings().map(({ name }) => name)
		expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b, "en", { sensitivity: "base" })))
		expect(names.filter((name) => name === "WonderMoney")).toHaveLength(1)
		expect(names).toHaveLength(SELF_HOSTED_COMPETITORS.length + 1)
	})

	it("dates the page with the oldest check", () => {
		expect(selfHostedOldestChecked()).toBe(SELF_HOSTED_COMPETITORS.map(({ checked }) => checked).sort()[0])
	})

	it("prints the comparison pages' cell where they have the row, and says so where an app's pages don't settle it", () => {
		const app = (key: string) => selfHostedListings().find((listing) => listing.key === key)!
		expect(selfHostedCellKey(app("sure"), "household")).toBe("lp.compareSure.rows.household")
		expect(selfHostedCellKey(app("actualBudget"), "household")).toBe("lp.compareActualBudget.rows.household")
		expect(selfHostedCellKey(app("fireflyIii"), "household")).toBe("lp.compareFireflyIii.rows.household")
		expect(selfHostedCellKey(app("ghostfolio"), "household")).toBe("lp.compareGhostfolio.rows.household")
		expect(selfHostedCellKey(app("ghostfolio"), "bankSync")).toBe("lp.compareGhostfolio.rows.europeanBanks")
		expect(selfHostedCellKey(app("ghostfolio"), "needs")).toBe(k("apps.ghostfolio.rows.needs"))
		expect(selfHostedCellKey(app("sure"), "bankSync")).toBe(k("apps.sure.rows.bankSync"))
		expect(selfHostedCellKey(app("fava"), "household")).toBeNull()
		expect(selfHostedCellKey(app(SELF_HOSTED_WONDERMONEY_KEY), "bankSync")).toBe("lp.comparison.rows.europeanBanks.wonderMoney")
		expect(selfHostedCellKey(app(SELF_HOSTED_WONDERMONEY_KEY), "needs")).toBe(k("apps.wonderMoney.rows.needs"))
	})
})

describe.each(SUPPORTED_LANGS)("the page's copy in %s", (locale) => {
	const t = getTranslations(locale)
	const copy = (
		JSON.parse(readFileSync(fileURLToPath(new URL(`../locales/${locale}/common.json`, import.meta.url)), "utf8")) as {
			lp: Record<typeof SELF_HOSTED_NS, { apps: Record<string, { rows: Record<string, string> }>; missing: Record<string, string> }>
		}
	).lp[SELF_HOSTED_NS]

	it("has every text, and a cell of its own for exactly the rows it prints", () => {
		for (const key of [
			"metaTitle", "metaDescription", "heroTitle", "heroSubtitle", "disclosure", "answerTitle", "textsTitle", "chooseOther",
			"chooseUs", "leftOut", "missingTitle", "installTitle", "installBody", "installLink", "sourcesNote",
		]) {
			expect(t(k(key)).trim(), key).not.toBe("")
		}
		for (const row of SELF_HOSTED_ROWS) expect(t(selfHostedLabelKey(row)).trim(), row).not.toBe("")
		const listings = selfHostedListings()
		expect(Object.keys(copy.apps).sort()).toEqual(listings.map(({ key }) => key).sort())
		for (const app of listings) {
			for (const key of ["answer", "chooseIf", "skipIf"]) expect(t(k(`apps.${app.key}.${key}`)).trim(), `${app.key}.${key}`).not.toBe("")
			const cells = SELF_HOSTED_ROWS.map((row) => selfHostedCellKey(app, row)).filter((key) => key !== null)
			for (const key of cells) expect(t(key).trim(), key).not.toBe("")
			const prefix = k(`apps.${app.key}.rows.`)
			const own = cells.filter((key) => key.startsWith(prefix)).map((key) => key.slice(prefix.length))
			expect(Object.keys(copy.apps[app.key]?.rows ?? {}).sort(), app.key).toEqual(own.sort())
		}
		expect(Object.keys(copy.missing)).toEqual([...SELF_HOSTED_MISSING])
	})

	it("says WonderMoney wrote it, that its bank sync needs a key, and why GnuCash is left out", () => {
		expect(t(k("disclosure"))).toContain("WonderMoney")
		expect(t(k("missing.bankSetup"))).toMatch(/Enable[ -]Banking/u)
		expect(t(k("leftOut"))).toContain("GnuCash")
		expect(t(k("tableSubtitle"), { date: "DATE" })).toContain("DATE")
	})

	it("is served under its localized slug, in the sitemap, and keeps it when switching language", () => {
		const slug = getLocalizedSlug(ROUTE_ID, locale)
		const path = toLocalizedPath(ROUTE_ID, locale)
		expect(slug).toMatch(/^[a-z0-9]+(?:-[a-z0-9]+)*$/u)
		expect(path).toBe(`/${locale}/${slug}`)
		expect(isSitemapPage(`https://wonder.money${path}`)).toBe(true)
		for (const other of SUPPORTED_LANGS) expect(toLocalizedPathname(path, other)).toBe(toLocalizedPath(ROUTE_ID, other))

		const file = fileURLToPath(new URL(`../pages/${locale}/${slug}.astro`, import.meta.url))
		expect(existsSync(file)).toBe(true)
		expect(readFileSync(file, "utf8")).toContain(`<SelfHostedAppsPage locale="${locale}" />`)
	})
})

it("is linked from the Europe roundup and the comparison pages", () => {
	for (const page of ["BestBudgetingAppsPage.astro", "ComparisonPage.astro"]) {
		expect(readPage(page), page).toContain(`toLocalizedPath("${ROUTE_ID}", locale)`)
	}
})
