import { existsSync, readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { describe, expect, it } from "vitest"
import coverage from "@/content/bank-coverage.json"
import { COMPARISON_STALE_AFTER_DAYS, daysSinceChecked, getComparison } from "./comparisons"
import {
	PORTUGAL_APPS,
	PORTUGAL_APPS_CITED,
	PORTUGAL_APPS_LEFT_OUT,
	PORTUGAL_APPS_MISSING,
	PORTUGAL_APPS_NS,
	PORTUGAL_APPS_ROWS,
	PORTUGAL_APPS_WONDERMONEY_KEY,
	PORTUGAL_BANK_APPS,
	PORTUGAL_BANK_COUNT,
	PORTUGAL_BANK_ROWS,
	portugalAppListings,
	portugalAppsCellKey,
	portugalAppsLabelKey,
	portugalAppsOldestChecked,
	portugalBankCellKey,
} from "./portugalApps"
import { SUPPORTED_LANGS, getLocalizedSlug, toLocalizedPath, toLocalizedPathname } from "./routes"
import { isSitemapPage } from "./sitemap"
import { getTranslations } from "./translations"

const ROUTE_ID = "pageBestAppsPortugal"
const k = (key: string) => `lp.${PORTUGAL_APPS_NS}.${key}`

/** The sites and store listings that are an app's own, by name: a source anywhere else is a third party. */
const OWN_PAGES: Record<string, ReadonlyArray<string>> = {
	Guito: ["guito.app/", "apps.apple.com/pt/app/guito/", "play.google.com/store/apps/details?id=pt.guito.app"],
	Navefi: ["navefi.com/"],
	Spendee: ["www.spendee.com/", "apps.apple.com/pt/app/spendee-controlo-de-despesas/"],
	Toshl: ["toshl.com/", "apps.apple.com/pt/app/toshl-finance/"],
	"Wallet by BudgetBakers": ["budgetbakers.com/", "apps.apple.com/pt/app/wallet-daily-budget-profit/"],
	ActivoBank: ["apps.apple.com/pt/app/activobank/"],
	BPI: ["bancobpi.pt/", "www.bancobpi.pt/", "apps.apple.com/pt/app/bpi-app/"],
	"Caixadirecta (CGD)": ["apps.apple.com/pt/app/caixadirecta/"],
	"Millennium BCP": ["www.millenniumbcp.pt/", "apps.apple.com/pt/app/millennium/"],
	"moey!": ["apps.apple.com/pt/app/moey-conta-100-digital/"],
	novobanco: ["www.novobanco.pt/", "apps.apple.com/pt/app/novobanco/"],
	Santander: ["www.santander.pt/"],
	"Banco CTT, Banco Montepio, Bankinter, Crédito Agrícola": ["apps.apple.com/pt/app/"],
	YNAB: ["apps.apple.com/pt/app/ynab-budget-money-planner/"],
	Finary: ["finary.com/", "apps.apple.com/pt/app/finary-budget-money-tracker/"],
	Boonzi: ["www.boonzi.pt/", "apps.apple.com/pt/app/boonzi-finan%C3%A7as-pessoais/"],
}

describe("the registry", () => {
	it.each(PORTUGAL_APPS_CITED)("$name has only its own pages as sources", ({ name, sources }) => {
		expect(sources.length).toBeGreaterThan(0)
		expect(new Set(sources.map(({ url }) => url)).size).toBe(sources.length)
		for (const { url } of sources) {
			expect(OWN_PAGES[name]?.some((page) => url.startsWith(`https://${page}`)), url).toBe(true)
		}
	})

	it.each(PORTUGAL_APPS_CITED)("$name was checked in the last quarter", ({ checked }) => {
		expect(checked).toMatch(/^\d{4}-\d{2}-\d{2}$/u)
		expect(daysSinceChecked(checked, new Date())).toBeLessThanOrEqual(COMPARISON_STALE_AFTER_DAYS)
	})

	it.each([...PORTUGAL_APPS, ...PORTUGAL_APPS_LEFT_OUT].filter(({ routeId }) => routeId))("$name matches its comparison page", ({ name, routeId }) => {
		expect(getComparison(routeId!).competitor).toBe(name)
	})

	it("lists the apps, the banks and WonderMoney in alphabetical order", () => {
		const names = portugalAppListings().map(({ name }) => name)
		expect(names.filter((name) => name === "WonderMoney")).toHaveLength(1)
		expect(names).toHaveLength(PORTUGAL_APPS.length + 1)
		for (const list of [names, PORTUGAL_BANK_APPS.map(({ name }) => name)]) {
			expect(list).toEqual([...list].sort((a, b) => a.localeCompare(b, "en", { sensitivity: "base" })))
		}
	})

	it("dates the page with the oldest check", () => {
		expect(portugalAppsOldestChecked()).toBe(PORTUGAL_APPS_CITED.map(({ checked }) => checked).sort()[0])
	})

	it("prints the comparison pages' cell where they have the row, and says so where an app's pages don't settle it", () => {
		const app = (key: string) => portugalAppListings().find((listing) => listing.key === key)!
		expect(portugalAppsCellKey(app("spendee"), "budgeting")).toBe("lp.compareSpendee.rows.budgeting")
		expect(portugalAppsCellKey(app("spendee"), "price")).toBe(k("apps.spendee.rows.price"))
		expect(portugalAppsCellKey(app("guito"), "budgeting")).toBe(k("apps.guito.rows.budgeting"))
		expect(portugalAppsCellKey(app("toshl"), "local")).toBeNull()
		expect(portugalAppsCellKey(app(PORTUGAL_APPS_WONDERMONEY_KEY), "price")).toBe("lp.comparison.rows.price.wonderMoney")
		expect(portugalAppsCellKey(app(PORTUGAL_APPS_WONDERMONEY_KEY), "banks")).toBe(k("apps.wonderMoney.rows.banks"))
		expect(portugalAppsCellKey(app(PORTUGAL_APPS_WONDERMONEY_KEY), "budgeting")).toBe(k("apps.wonderMoney.rows.budgeting"))
	})

	// WonderMoney's banks cell and its Banco CTT limit are true only while the provider's list says so.
	it("names only banks on the provider's list, and misses Banco CTT as the page says", () => {
		const banks: ReadonlyArray<string> = coverage.banks.PT
		for (const bank of ["Caixa Geral de Depósitos", "Banco Comercial Portugues", "novobanco", "Santander Totta", "BANCO BPI", "Caixa Económica Montepio Geral"]) {
			expect(banks).toContain(bank)
		}
		expect(banks.filter((bank) => /\bCTT\b/iu.test(bank))).toEqual([])
		const local = banks.filter((bank) => /cr[ée]dito agr[ií]cola|C\.C\.A\.M/iu.test(bank))
		expect(local.length).toBeGreaterThan(banks.length / 2)
	})
})

describe.each(SUPPORTED_LANGS)("the page's copy in %s", (locale) => {
	const t = getTranslations(locale)
	const copy = (
		JSON.parse(readFileSync(fileURLToPath(new URL(`../locales/${locale}/common.json`, import.meta.url)), "utf8")) as {
			lp: Record<
				typeof PORTUGAL_APPS_NS,
				{ apps: Record<string, { rows: Record<string, string> }>; bankApps: Record<string, Record<string, string>>; leftOut: Record<string, string> }
			>
		}
	).lp[PORTUGAL_APPS_NS]

	it("has every text, and a cell of its own for exactly the rows it prints", () => {
		for (const key of [
			"metaTitle", "metaDescription", "heroTitle", "heroSubtitle", "disclosure", "answerTitle", "answerBody", "tableTitle",
			"textsTitle", "chooseOther", "chooseUs", "missingTitle", "sourcesNote", "linkLine", "banksTitle", "banksBody", "banksNote",
		]) {
			expect(t(k(key)).trim(), key).not.toBe("")
		}
		for (const row of PORTUGAL_APPS_ROWS) expect(t(portugalAppsLabelKey(row)).trim(), row).not.toBe("")
		const listings = portugalAppListings()
		expect(Object.keys(copy.apps).sort()).toEqual(listings.map(({ key }) => key).sort())
		for (const app of listings) {
			for (const key of ["answer", "chooseIf", "skipIf"]) expect(t(k(`apps.${app.key}.${key}`)).trim(), `${app.key}.${key}`).not.toBe("")
			const cells = PORTUGAL_APPS_ROWS.map((row) => portugalAppsCellKey(app, row)).filter((key) => key !== null)
			for (const key of cells) expect(t(key, { count: PORTUGAL_BANK_COUNT }).trim(), key).not.toBe("")
			const prefix = k(`apps.${app.key}.rows.`)
			const own = cells.filter((key) => key.startsWith(prefix)).map((key) => key.slice(prefix.length))
			expect(Object.keys(copy.apps[app.key]?.rows ?? {}).sort(), app.key).toEqual(own.sort())
		}
		expect(Object.keys(copy.bankApps).sort()).toEqual(PORTUGAL_BANK_APPS.map(({ key }) => key).sort())
		for (const bank of PORTUGAL_BANK_APPS) {
			const stated = PORTUGAL_BANK_ROWS.filter((row) => portugalBankCellKey(bank, row) !== null)
			expect(Object.keys(copy.bankApps[bank.key] ?? {}), bank.key).toEqual(stated)
		}
		for (const key of PORTUGAL_APPS_MISSING) expect(t(key).trim(), key).not.toBe("")
		expect(Object.keys(copy.leftOut)).toEqual(PORTUGAL_APPS_LEFT_OUT.map(({ key }) => key))
	})

	it("says WonderMoney wrote it, that its bank sync needs a key, and how many banks the list has", () => {
		expect(t(k("disclosure"))).toContain("WonderMoney")
		expect(t(k("answerBody"))).toMatch(/Enable[ -]Banking/u)
		expect(t(k("tableSubtitle"), { date: "DATE" })).toContain("DATE")
		expect(t(k("apps.wonderMoney.rows.banks"), { count: PORTUGAL_BANK_COUNT })).toContain(String(coverage.banks.PT.length))
	})

	// Navefi's cell says how often to link a bank again, so WonderMoney's does too.
	it("says how often each app that states it asks for bank access again", () => {
		expect(t(k("apps.navefi.rows.banks"))).toContain("90")
		expect(t(k("apps.wonderMoney.rows.banks"), { count: PORTUGAL_BANK_COUNT })).toContain("180")
	})

	it("names as many apps and banks as the tables have", () => {
		const six = { pt: "Seis", en: "Six", es: "Seis", fr: "Six", de: "Sechs", it: "Sei" }[locale]
		const seven = { pt: "sete", en: "seven", es: "siete", fr: "sept", de: "sieben", it: "sette" }[locale]
		expect(portugalAppListings()).toHaveLength(6)
		for (const key of ["metaDescription", "heroSubtitle"]) expect(t(k(key))).toContain(six)
		expect(PORTUGAL_BANK_APPS).toHaveLength(7)
		expect(t(k("banksBody"))).toContain(seven)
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
		expect(readFileSync(file, "utf8")).toContain(`<PortugalAppsPage locale="${locale}" />`)
	})
})
