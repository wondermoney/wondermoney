import { existsSync, readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { describe, expect, it } from "vitest"
import { COMPARISON_STALE_AFTER_DAYS, daysSinceChecked, getComparison } from "./comparisons"
import { SUPPORTED_LANGS, getLocalizedSlug, toLocalizedPath, toLocalizedPathname } from "./routes"
import {
	YNAB_ALTERNATIVES,
	YNAB_ALTERNATIVES_LEFT_OUT,
	YNAB_ALTERNATIVES_MISSING,
	YNAB_ALTERNATIVES_NS,
	YNAB_ALTERNATIVES_ROWS,
	YNAB_ALTERNATIVES_WONDERMONEY_KEY,
	YNAB_IMPORT_STEPS,
	ynabAlternativesCellKey,
	ynabAlternativesLabelKey,
	ynabAlternativeListings,
	ynabAlternativesOldestChecked,
} from "./ynabAlternatives"
import { isSitemapPage } from "./sitemap"
import { getTranslations } from "./translations"

const ROUTE_ID = "pageYnabAlternatives"
const k = (key: string) => `lp.${YNAB_ALTERNATIVES_NS}.${key}`

/** The hosts an app's own site, docs and repository are on: a source anywhere else is a third party. */
const OWN_HOSTS: Record<string, ReadonlyArray<string>> = {
	actualBudget: ["actualbudget.org"],
	fireflyIii: ["docs.firefly-iii.org", "github.com/firefly-iii"],
	gnucash: ["www.gnucash.org", "wiki.gnucash.org"],
	goodbudget: ["goodbudget.com", "apps.apple.com/pt/app/goodbudget-budget-planner"],
	spendee: ["www.spendee.com", "apps.apple.com/us/app/spendee-budget-expenses"],
	sure: ["docs.sure.am", "github.com/we-promise"],
	toshl: ["toshl.com"],
}

describe("the registry", () => {
	it.each(YNAB_ALTERNATIVES)("$name has only its own pages as sources", ({ key, sources }) => {
		expect(sources.length).toBeGreaterThan(0)
		expect(new Set(sources.map(({ url }) => url)).size).toBe(sources.length)
		for (const { url } of sources) {
			expect(OWN_HOSTS[key]?.some((host) => url.startsWith(`https://${host}/`)), url).toBe(true)
		}
	})

	it.each(YNAB_ALTERNATIVES)("$name was checked in the last quarter", ({ checked }) => {
		expect(checked).toMatch(/^\d{4}-\d{2}-\d{2}$/u)
		expect(daysSinceChecked(checked, new Date())).toBeLessThanOrEqual(COMPARISON_STALE_AFTER_DAYS)
	})

	it.each(YNAB_ALTERNATIVES.filter(({ routeId }) => routeId))("$name matches its comparison page", ({ name, routeId }) => {
		const comparison = getComparison(routeId!)
		expect(comparison.competitor).toBe(name)
		expect(comparison.availableInEurope).toBe(true)
	})

	it("lists WonderMoney once, in alphabetical order with the others", () => {
		const names = ynabAlternativeListings().map(({ name }) => name)
		expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b, "en", { sensitivity: "base" })))
		expect(names.filter((name) => name === "WonderMoney")).toHaveLength(1)
		expect(names).toHaveLength(YNAB_ALTERNATIVES.length + 1)
	})

	it("dates the page with the oldest check", () => {
		expect(ynabAlternativesOldestChecked()).toBe(YNAB_ALTERNATIVES.map(({ checked }) => checked).sort()[0])
	})

	it("prints the comparison pages' cell where they have the row, and says so where an app's pages don't settle it", () => {
		const app = (key: string) => ynabAlternativeListings().find((listing) => listing.key === key)!
		expect(ynabAlternativesCellKey(app("sure"), "platforms")).toBe("lp.compareSure.rows.platforms")
		expect(ynabAlternativesCellKey(app("toshl"), "europeanBanks")).toBe("lp.compareToshl.rows.europeanBanks")
		expect(ynabAlternativesCellKey(app("toshl"), "free")).toBe(k("apps.toshl.rows.free"))
		expect(ynabAlternativesCellKey(app("goodbudget"), "platforms")).toBe(k("apps.goodbudget.rows.platforms"))
		expect(ynabAlternativesCellKey(app("gnucash"), "goals")).toBeNull()
		expect(ynabAlternativesCellKey(app(YNAB_ALTERNATIVES_WONDERMONEY_KEY), "free")).toBe("lp.comparison.rows.price.wonderMoney")
		expect(ynabAlternativesCellKey(app(YNAB_ALTERNATIVES_WONDERMONEY_KEY), "europeanBanks")).toBe("lp.comparison.rows.europeanBanks.wonderMoney")
		expect(ynabAlternativesCellKey(app(YNAB_ALTERNATIVES_WONDERMONEY_KEY), "everyEuro")).toBe(k("apps.wonderMoney.rows.everyEuro"))
	})
})

describe.each(SUPPORTED_LANGS)("the page's copy in %s", (locale) => {
	const t = getTranslations(locale)
	const copy = (
		JSON.parse(readFileSync(fileURLToPath(new URL(`../locales/${locale}/common.json`, import.meta.url)), "utf8")) as {
			lp: Record<typeof YNAB_ALTERNATIVES_NS, { apps: Record<string, { rows: Record<string, string> }>; importSteps: Record<string, string>; leftOut: Record<string, string> }>
		}
	).lp[YNAB_ALTERNATIVES_NS]

	it("has every text, and a cell of its own for exactly the rows it prints", () => {
		for (const key of [
			"metaTitle", "metaDescription", "heroTitle", "heroSubtitle", "disclosure", "answerTitle", "answerBody", "methodTitle",
			"methodBody", "textsTitle", "chooseOther", "chooseUs", "missingTitle", "importTitle", "importNote", "importLink",
			"sourcesNote", "linkLine",
		]) {
			expect(t(k(key)).trim(), key).not.toBe("")
		}
		for (const row of YNAB_ALTERNATIVES_ROWS) expect(t(ynabAlternativesLabelKey(row)).trim(), row).not.toBe("")
		const listings = ynabAlternativeListings()
		expect(Object.keys(copy.apps).sort()).toEqual(listings.map(({ key }) => key).sort())
		for (const app of listings) {
			for (const key of ["answer", "chooseIf", "skipIf"]) expect(t(k(`apps.${app.key}.${key}`)).trim(), `${app.key}.${key}`).not.toBe("")
			const cells = YNAB_ALTERNATIVES_ROWS.map((row) => ynabAlternativesCellKey(app, row)).filter((key) => key !== null)
			for (const key of cells) expect(t(key).trim(), key).not.toBe("")
			const prefix = k(`apps.${app.key}.rows.`)
			const own = cells.filter((key) => key.startsWith(prefix)).map((key) => key.slice(prefix.length))
			expect(Object.keys(copy.apps[app.key]?.rows ?? {}).sort(), app.key).toEqual(own.sort())
		}
		for (const key of YNAB_ALTERNATIVES_MISSING) expect(t(key).trim(), key).not.toBe("")
		expect(Object.keys(copy.importSteps)).toEqual([...YNAB_IMPORT_STEPS])
		expect(Object.keys(copy.leftOut)).toEqual([...YNAB_ALTERNATIVES_LEFT_OUT])
	})

	it("says WonderMoney wrote it, that its bank sync needs a key, and what the import leaves behind", () => {
		expect(t(k("disclosure"))).toContain("WonderMoney")
		expect(YNAB_ALTERNATIVES_MISSING.map((key) => t(key)).join(" ")).toMatch(/Enable[ -]Banking/u)
		expect(t(k("tableSubtitle"), { date: "DATE" })).toContain("DATE")
		expect(t(k("importSteps.export"))).toContain("Register.csv")
	})

	it("names as many apps as the table has", () => {
		const count = { pt: "Oito", en: "Eight", es: "Ocho", fr: "Huit", de: "Acht", it: "Otto" }[locale]
		expect(ynabAlternativeListings()).toHaveLength(8)
		for (const key of ["metaDescription", "heroSubtitle"]) expect(t(k(key))).toContain(count)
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
		expect(readFileSync(file, "utf8")).toContain(`<YnabAlternativesPage locale="${locale}" />`)
	})
})
