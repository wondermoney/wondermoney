import { existsSync, readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { describe, expect, it } from "vitest"
import {
	ROUNDUP_NS,
	ROUNDUP_TABLE_ROWS,
	WONDERMONEY_KEY,
	leftOutComparisons,
	oldestChecked,
	roundupApps,
	roundupCellKey,
	roundupComparisons,
	roundupGroups,
} from "./bestBudgetingApps"
import { COMPARISON_ROUTE_IDS, ROUNDUP_GROUPS, ROUNDUP_GROUP_ROW, getComparison } from "./comparisons"
import { SUPPORTED_LANGS, getLocalizedSlug, toLocalizedPath, toLocalizedPathname } from "./routes"
import { isSitemapPage } from "./sitemap"
import { getTranslations } from "./translations"

const ROUTE_ID = "pageBestBudgetingApps"
const k = (key: string) => `lp.${ROUNDUP_NS}.${key}`
const CRITERIA = ["available", "europeanBanks", "price", "openSource", "apps", "budgeting", "investments"]

describe("the roundup's registry fields", () => {
	it.each(COMPARISON_ROUTE_IDS)("%s is in a group only when someone in Europe can budget with it, read off its own cells", (routeId) => {
		const { availableInEurope, roundupGroup, rows } = getComparison(routeId)
		if (availableInEurope) {
			expect(rows).toContain("europeanBanks")
			expect(rows).toContain("hosting")
		}
		if (roundupGroup) {
			expect(availableInEurope).toBe(true)
			expect(rows).toContain("budgeting")
		}
	})

	it.each(COMPARISON_ROUTE_IDS)("%s is grouped by what its own page says it does better", (routeId) => {
		const { openSource, roundupGroup, selfHostable, rows } = getComparison(routeId)
		const ahead: ReadonlyArray<string> = getComparison(routeId).ahead
		if (rows.includes("openSource")) {
			expect(getTranslations("en")(`lp.${getComparison(routeId).ns}.rows.openSource`)).toMatch(openSource ? /^Yes\b/u : /^No\b/u)
		}
		if (openSource) expect(rows).toContain("openSource")
		if (selfHostable) {
			expect(openSource).toBe(true)
			expect(rows).toContain("hosting")
		}
		if (!roundupGroup) return
		if (roundupGroup === "openSource") {
			expect(openSource).toBe(true)
			expect(selfHostable || ahead.includes("offline")).toBe(true)
		} else expect(ahead).toContain(ROUNDUP_GROUP_ROW[roundupGroup])
	})
})

describe("the roundup", () => {
	it("lists WonderMoney and every comparison in a group, and leaves out the rest", () => {
		const listed = roundupApps().map(({ routeId }) => routeId)
		expect(listed.filter((id) => id === null)).toHaveLength(1)
		expect(listed.filter((id) => id !== null).sort()).toEqual([...roundupComparisons()].sort())
		expect([...roundupComparisons(), ...leftOutComparisons()].sort()).toEqual([...COMPARISON_ROUTE_IDS].sort())
		// Monarch isn't sold in Europe; Ghostfolio is, but lists no budgets; Finanzguru is made for Germany and Bankin' for France.
		expect(leftOutComparisons()).toEqual(["compareMonarch", "compareGhostfolio", "compareFinanzguru", "compareBankin"])
	})

	it("lists apps alphabetically, never WonderMoney first by default", () => {
		const names = roundupApps().map(({ name }) => name)
		expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b, "en", { sensitivity: "base" })))
		const groups = roundupGroups()
		expect(groups.map(({ group }) => group)).toEqual(ROUNDUP_GROUPS.filter((group) => groups.some((g) => g.group === group)))
		expect(groups[0]?.apps[0]?.key).not.toBe(WONDERMONEY_KEY)
		for (const { apps } of groups) {
			const inGroup = apps.map(({ name }) => name)
			expect(inGroup).toEqual([...inGroup].sort((a, b) => a.localeCompare(b, "en", { sensitivity: "base" })))
		}
		expect(groups.flatMap(({ apps }) => apps)).toHaveLength(roundupApps().length)
	})

	it("dates the page with the oldest check among the comparisons it uses", () => {
		const dates = roundupComparisons().map((routeId) => getComparison(routeId).checked)
		expect(oldestChecked()).toBe([...dates].sort()[0])
	})

	it("prints each comparison page's own cell, or its shorter price, or none where that page leaves the row out", () => {
		for (const app of roundupApps()) {
			for (const row of ROUNDUP_TABLE_ROWS) {
				const key = roundupCellKey(app, row)
				if (!app.routeId) {
					expect(key).toBe(`lp.comparison.rows.${row}.wonderMoney`)
					continue
				}
				const { ns, rows, shortRoundupPrice } = getComparison(app.routeId)
				if (row === "price" && shortRoundupPrice) {
					expect(key).toBe(`lp.bestBudgetingApps.apps.${ns}.price`)
					continue
				}
				expect(key).toBe((rows as readonly string[]).includes(row) ? `lp.${ns}.rows.${row}` : null)
			}
		}
	})

	describe.each(SUPPORTED_LANGS)("%s", (locale) => {
		const t = getTranslations(locale)

		it("gives no amount in a shorter price that the comparison page's price cell doesn't", () => {
			const short = roundupComparisons().map(getComparison).filter((comparison) => comparison.shortRoundupPrice)
			expect(short.map(({ ns }) => ns)).toEqual(["compareToshl", "compareSpendee"])
			const amounts = (text: string) => text.match(/\d+[.,]\d+/gu) ?? []
			for (const { ns } of short) {
				const line = t(`lp.bestBudgetingApps.apps.${ns}.price`)
				const cell = t(`lp.${ns}.rows.price`)
				expect(line.length, ns).toBeLessThan(cell.length)
				expect(amounts(line), ns).not.toEqual([])
				expect(amounts(cell), ns).toEqual(expect.arrayContaining(amounts(line)))
			}
		})

		it("has the page's copy, with a best-for and a pick-something-else line for every app", () => {
			for (const key of [
				"metaTitle", "metaDescription", "heroTitle", "heroSubtitle", "disclosure", "criteriaTitle", "criteriaNote",
				"groupsTitle", "bestForLabel", "skipIfLabel", "tableTitle", "notStated", "correctionNote",
			]) {
				expect(t(k(key)).trim(), key).not.toBe("")
			}
			for (const criterion of CRITERIA) expect(t(k(`criteria.${criterion}`)).trim()).not.toBe("")
			for (const { group } of roundupGroups()) expect(t(k(`groups.${group}`)).trim()).not.toBe("")
			for (const app of roundupApps()) {
				expect(t(k(`apps.${app.key}.bestFor`)).trim(), `${app.key}.bestFor`).not.toBe("")
				expect(t(k(`apps.${app.key}.skipIf`)).trim(), `${app.key}.skipIf`).not.toBe("")
			}
			for (const routeId of leftOutComparisons()) {
				const { ns, competitor } = getComparison(routeId)
				expect(t(k(`leftOut.${ns}`))).toContain(competitor)
			}
		})

		it("says WonderMoney wrote it, and fills in the check date and the names", () => {
			expect(t(k("disclosure"))).toContain("WonderMoney")
			expect(t(k("tableSubtitle"), { date: "DATE" })).toContain("DATE")
			expect(t(k("sourcesNote"), { date: "DATE" })).toContain("DATE")
			expect(t(k("checkedOn"), { date: "DATE" })).toContain("DATE")
			expect(t(k("trademark"), { names: "NAMES" })).toContain("NAMES")
		})

		it("is served under its localized slug, in the sitemap, and keeps it when switching language", () => {
			const path = toLocalizedPath(ROUTE_ID, locale)
			expect(getLocalizedSlug(ROUTE_ID, locale)).toMatch(/^[a-z0-9]+(?:-[a-z0-9]+)*$/u)
			expect(path).toBe(`/${locale}/${getLocalizedSlug(ROUTE_ID, locale)}`)
			expect(isSitemapPage(`https://wonder.money${path}`)).toBe(true)
			for (const other of SUPPORTED_LANGS) expect(toLocalizedPathname(path, other)).toBe(toLocalizedPath(ROUTE_ID, other))

			const file = fileURLToPath(new URL(`../pages/${locale}/${getLocalizedSlug(ROUTE_ID, locale)}.astro`, import.meta.url))
			expect(existsSync(file)).toBe(true)
			expect(readFileSync(file, "utf8")).toContain(`<BestBudgetingAppsPage locale="${locale}" />`)
		})
	})

	it("is linked from every comparison page", () => {
		const page = readFileSync(fileURLToPath(new URL("../components/pages/ComparisonPage.astro", import.meta.url)), "utf8")
		expect(page).toContain(`toLocalizedPath("${ROUTE_ID}", locale)`)
	})
})
