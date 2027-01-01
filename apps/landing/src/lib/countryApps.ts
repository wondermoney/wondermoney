/**
 * "The best budgeting apps in <country>": apps someone in one country can budget with, WonderMoney
 * among them, in alphabetical order and never ranked, then what the banks' own apps there do with
 * accounts at other banks. Every country is drawn by `src/components/pages/CountryAppsPage.astro`
 * and holds only what is specific to it: the banks an app names there, its language, its price in
 * that country and what it has for local products.
 *
 * A new country needs a data file like `portugalApps.ts`, its entry in COUNTRY_APPS, its page id and
 * slugs in `routes.ts` and `packages/shared`, its six route files, its copy (`lp.<ns>`) and its
 * expectations in `countryApps.test.ts`. What the pages say alike is `lp.countryApps`.
 *
 * The rules are the comparison pages' (`comparisons.ts`, #1320). Every statement about another app
 * is read on its own site or app store listing (`sources`) on the `checked` date, never from a third
 * party, and a row its pages don't settle is listed in `notStated` rather than guessed. Re-check
 * every entry each quarter: update the copy in all six locales and bump `checked`, which the page
 * prints. The test fails once one is more than COMPARISON_STALE_AFTER_DAYS old.
 *
 * A row the comparison pages also have prints their cell where the app has such a page. The rest is
 * `lp.<ns>.apps.<key>.rows.<row>`. WonderMoney's own banks come from the bank coverage list
 * (`src/content/bank-coverage.json`), whose count the page prints.
 */
import coverage from "@/content/bank-coverage.json"
import { getComparison, type ComparisonRouteId, type ComparisonRow, type ComparisonSource } from "./comparisons"
import { FRANCE_APPS } from "./franceApps"
import { GERMANY_APPS } from "./germanyApps"
import { ITALY_APPS } from "./italyApps"
import { PORTUGAL_APPS } from "./portugalApps"
import type { BankCountry, RouteId } from "./routes"
import { SPAIN_APPS } from "./spainApps"

/** The namespace of what every country's page says alike, under `lp`. */
export const COUNTRY_APPS_NS = "countryApps"

/** The table's rows, in the order it shows them. */
export const COUNTRY_APPS_ROWS = ["price", "banks", "language", "local", "platforms", "budgeting"] as const

export type CountryAppsRow = (typeof COUNTRY_APPS_ROWS)[number]

/** The rows every comparison page also has: their labels are `lp.comparison.rows.<row>.label`. */
const isSharedRow = (row: CountryAppsRow): row is "platforms" | "budgeting" => row === "platforms" || row === "budgeting"

/** The rows of the table of the banks' own apps. */
export const COUNTRY_BANK_ROWS = ["otherBanks", "spending"] as const

export type CountryBankRow = (typeof COUNTRY_BANK_ROWS)[number]

/** What the page cites about one app, or about several under one name. */
export type CitedApp = Readonly<{
	name: string
	/** The day everything the page says about it was last read on `sources` (YYYY-MM-DD). */
	checked: string
	/** Its own pages the statements were read on. */
	sources: ReadonlyArray<ComparisonSource>
	/** Its comparison page with WonderMoney, when it has one. */
	routeId?: ComparisonRouteId | null
}>

export type CountryApp = CitedApp &
	Readonly<{
		/** Its copy is `lp.<ns>.apps.<key>`. */
		key: string
		/** Its own site, for the structured data. */
		url: string
		routeId: ComparisonRouteId | null
		/** The rows its own pages don't settle: the table says so. */
		notStated: ReadonlyArray<CountryAppsRow>
		/**
		 * More rows that print the cell of its comparison page, for an app made for this country, where
		 * both pages say the same: its price there and its banks.
		 */
		comparisonCells?: Readonly<Partial<Record<CountryAppsRow, ComparisonRow>>>
	}>

export type CountryBankApp = CitedApp &
	Readonly<{
		/** Its cells are `lp.<ns>.bankApps.<key>.<row>`. */
		key: string
		notStated: ReadonlyArray<CountryBankRow>
	}>

/** What WonderMoney doesn't do on every page, by the key a country lists it under. */
const SHARED_MISSING: Readonly<Record<string, string>> = {
	bankSetup: "lp.selfHostedApps.missing.bankSetup",
	brokers: "lp.selfHostedApps.missing.brokers",
	payments: `lp.${COUNTRY_APPS_NS}.missing.payments`,
}

export type CountryApps = Readonly<{
	country: BankCountry
	/** The page's copy namespace, under `lp`. */
	ns: string
	routeId: RouteId
	/** What WonderMoney doesn't do, checked against its docs: a shared line, or `lp.<ns>.missing.<key>`. */
	missing: ReadonlyArray<string>
	/** Every app but WonderMoney. */
	apps: ReadonlyArray<CountryApp>
	/** The banks' own apps whose pages say they show accounts at other banks. */
	bankApps: ReadonlyArray<CountryBankApp>
	/** The banks whose App Store pages say nothing about it, for the line under their table. */
	banksWithout: CitedApp
	/** An app that isn't in the table: `lp.<ns>.leftOut.<key>` says why. */
	leftOut: ReadonlyArray<CitedApp & Readonly<{ key: string; routeId: ComparisonRouteId | null }>>
}>

/** Every country with a page. */
export const COUNTRY_APPS: ReadonlyArray<CountryApps> = [PORTUGAL_APPS, SPAIN_APPS, ITALY_APPS, FRANCE_APPS, GERMANY_APPS]

/** A country's page, when it has one. */
export function countryAppsOf(country: BankCountry): CountryApps | undefined {
	return COUNTRY_APPS.find((page) => page.country === country)
}

/** The key of WonderMoney's own entry under `lp.<ns>.apps`. */
export const COUNTRY_APPS_WONDERMONEY_KEY = "wonderMoney"

/** How many names the provider's list has for the country: `{{count}}` in WonderMoney's banks cell. */
export function countryBankCount({ country }: CountryApps): number {
	return coverage.banks[country].length
}

/** An app on the page: one of the country's, or WonderMoney, which has no entry there. */
export type CountryAppListing = Readonly<{ key: string; name: string; competitor: CountryApp | null }>

/** Every app in the first table, WonderMoney included, in alphabetical order. */
export function countryAppListings({ apps }: CountryApps): CountryAppListing[] {
	return [
		...apps.map((app): CountryAppListing => ({ key: app.key, name: app.name, competitor: app })),
		{ key: COUNTRY_APPS_WONDERMONEY_KEY, name: "WonderMoney", competitor: null },
	].sort((a, b) => a.name.localeCompare(b.name, "en", { sensitivity: "base" }))
}

/** The copy key of a row's label: the comparison pages' for a row they share, or the country's own. */
export function countryAppsLabelKey({ ns }: CountryApps, row: CountryAppsRow): string {
	return isSharedRow(row) ? `lp.comparison.rows.${row}.label` : `lp.${ns}.rows.${row}`
}

/**
 * The copy key of an app's cell: the comparison pages' own where they have the row, the country's
 * otherwise; null when the app's own pages don't settle it. WonderMoney's budgets say which day
 * they start on, as some of the local apps' do.
 */
export function countryAppsCellKey({ ns }: CountryApps, { key, competitor }: CountryAppListing, row: CountryAppsRow): string | null {
	const own = `lp.${ns}.apps.${key}.rows.${row}`
	if (!competitor) {
		if (row === "budgeting") return `lp.${COUNTRY_APPS_NS}.wonderMoney.budgeting`
		return row === "platforms" || row === "price" ? `lp.comparison.rows.${row}.wonderMoney` : own
	}
	if (competitor.notStated.includes(row)) return null
	const compared = competitor.comparisonCells?.[row] ?? (isSharedRow(row) ? row : null)
	return competitor.routeId && compared ? `lp.${getComparison(competitor.routeId).ns}.rows.${compared}` : own
}

/** The copy key of a bank app's cell; null when its pages don't settle the row. */
export function countryBankCellKey({ ns }: CountryApps, { key, notStated }: CountryBankApp, row: CountryBankRow): string | null {
	return notStated.includes(row) ? null : `lp.${ns}.bankApps.${key}.${row}`
}

/** The copy keys of what WonderMoney doesn't do. */
export function countryAppsMissingKeys({ ns, missing }: CountryApps): string[] {
	return missing.map((key) => SHARED_MISSING[key] ?? `lp.${ns}.missing.${key}`)
}

/** Everything a page cites, in the order its sources are listed. */
export function countryAppsCited({ apps, bankApps, banksWithout, leftOut }: CountryApps): CitedApp[] {
	return [...apps, ...bankApps, banksWithout, ...leftOut]
}

/** The oldest `checked` date (YYYY-MM-DD) among everything a page cites. */
export function countryAppsOldestChecked(page: CountryApps): string {
	return countryAppsCited(page)
		.map(({ checked }) => checked)
		.reduce((oldest, date) => (date < oldest ? date : oldest))
}
