/**
 * "Self-hosted personal finance apps, compared" (`pageSelfHostedApps`), drawn by
 * `src/components/pages/SelfHostedAppsPage.astro`: the open-source apps people run on their own
 * server, WonderMoney among them, in alphabetical order and never ranked.
 *
 * The rules are the comparison pages' (`comparisons.ts`, #1320). Every statement about another app
 * is read on its own site, docs or repository (`sources`) on the `checked` date, never from a third
 * party, and a row its pages don't settle is listed in `notStated` rather than guessed. Re-check
 * every entry each quarter: update the copy in all six locales and bump `checked`, which the page
 * prints. `selfHostedApps.test.ts` fails once it is more than COMPARISON_STALE_AFTER_DAYS old.
 *
 * A row the comparison pages also have prints their cell, WonderMoney's included, so the two can't
 * disagree. The rest, and the apps without a comparison page, have their own cells under
 * `lp.selfHostedApps.apps.<key>.rows.<row>`.
 *
 * GnuCash is not in the table: it is a desktop program with no server to run. The page says so and
 * links it (`GNUCASH_URL`) and its comparison page.
 */
import { getComparison, type ComparisonRow, type ComparisonRouteId, type ComparisonSource } from "./comparisons"

/** The page's copy namespace, under `lp`. */
export const SELF_HOSTED_NS = "selfHostedApps"

/** The rows a comparison page may also have: label and WonderMoney's cell are `lp.comparison.rows.<row>`. */
const SHARED_ROWS = [
	"openSource",
	"budgeting",
	"investments",
	"household",
	"platforms",
	"importExport",
] as const satisfies ReadonlyArray<ComparisonRow>

type SharedRow = (typeof SHARED_ROWS)[number]

/** The table's rows, in the order it shows them: first what running it takes, then what it does. */
export const SELF_HOSTED_ROWS = [
	"openSource",
	"install",
	"update",
	"needs",
	"bankSync",
	"budgeting",
	"investments",
	"household",
	"platforms",
	"languages",
	"importExport",
] as const satisfies ReadonlyArray<SharedRow | "install" | "update" | "needs" | "bankSync" | "languages">

export type SelfHostedRow = (typeof SELF_HOSTED_ROWS)[number]

/** What WonderMoney doesn't do, as `lp.selfHostedApps.missing.<key>`, each checked against its docs. */
export const SELF_HOSTED_MISSING = ["offline", "brokers", "prices", "bankSetup", "method", "reports", "memory"] as const

/** GnuCash's own site, linked from the line that says why it isn't in the table. */
export const GNUCASH_URL = "https://www.gnucash.org/"

export type SelfHostedApp = Readonly<{
	/** Its copy is `lp.selfHostedApps.apps.<key>`. */
	key: string
	name: string
	/** Its own site or repository, for the structured data. */
	url: string
	/** Its comparison page with WonderMoney, when it has one. */
	routeId: ComparisonRouteId | null
	/** Its bank sync cell is the comparison page's European one: there is no cost to add. */
	sharesBankSync?: true
	/** The rows its own pages don't settle: the table says so. */
	notStated: ReadonlyArray<SelfHostedRow>
	/** The day everything the page says about it was last read on `sources` (YYYY-MM-DD). */
	checked: string
	/** Its own pages the statements were read on. */
	sources: ReadonlyArray<ComparisonSource>
}>

/** Every app but WonderMoney. */
export const SELF_HOSTED_COMPETITORS: ReadonlyArray<SelfHostedApp> = [
	{
		key: "actualBudget",
		name: "Actual Budget",
		url: "https://actualbudget.org",
		routeId: "compareActualBudget",
		notStated: [],
		checked: "2027-01-01",
		sources: [
			{ title: "Actual Budget on GitHub (licence and README)", url: "https://github.com/actualbudget/actual" },
			{ title: "Actual Budget docs: Installing Actual", url: "https://actualbudget.org/docs/install/" },
			{ title: "Actual Budget docs: Docker", url: "https://actualbudget.org/docs/install/docker" },
			{ title: "Actual Budget docs: Syncing across devices", url: "https://actualbudget.org/docs/getting-started/sync" },
			{ title: "Actual Budget docs: Connecting Your Bank", url: "https://actualbudget.org/docs/advanced/bank-sync" },
			{ title: "Actual Budget docs: Enable Banking", url: "https://actualbudget.org/docs/advanced/bank-sync/enable-banking" },
			{ title: "Actual Budget docs: Budgeting", url: "https://actualbudget.org/docs/budgeting/" },
			{ title: "Actual Budget docs: Multi-currency", url: "https://actualbudget.org/docs/budgeting/multi-currency" },
			{ title: "Actual Budget docs: Accounts", url: "https://actualbudget.org/docs/accounts/" },
			{ title: "Actual Budget docs: Managing Multi-User Support", url: "https://actualbudget.org/docs/config/multi-user" },
			{ title: "Actual Budget docs: Internationalization", url: "https://actualbudget.org/docs/contributing/i18n" },
			{ title: "Actual Budget docs: Importing transactions", url: "https://actualbudget.org/docs/transactions/importing" },
			{ title: "Actual Budget docs: Settings (export)", url: "https://actualbudget.org/docs/settings/" },
			{ title: "Actual Budget blog: Release 26.12.0", url: "https://actualbudget.org/blog/release-26.12.0" },
		],
	},
	{
		key: "fava",
		name: "Fava + Beancount",
		url: "https://beancount.github.io/fava/",
		routeId: null,
		// Neither project's pages describe sharing a ledger between people, or a login of its own.
		notStated: ["household"],
		checked: "2027-01-01",
		sources: [
			{ title: "Fava on GitHub (licence, version 1.31)", url: "https://github.com/beancount/fava" },
			{ title: "Beancount on GitHub (licence)", url: "https://github.com/beancount/beancount" },
			{ title: "Fava: Getting Started", url: "https://beancount.github.io/fava/usage.html" },
			{ title: "Fava on GitHub: Deploying with Docker", url: "https://github.com/beancount/fava/blob/v1.31/contrib/docker/README.md" },
			{ title: "Fava help: Budgets", url: "https://github.com/beancount/fava/blob/v1.31/src/fava/help/budgets.md" },
			{ title: "Fava help: Import", url: "https://github.com/beancount/fava/blob/v1.31/src/fava/help/import.md" },
			{ title: "Fava help: Options (languages)", url: "https://github.com/beancount/fava/blob/v1.31/src/fava/help/options.md" },
			{ title: "Beancount docs: Importing external data", url: "https://beancount.github.io/docs/importing_external_data/" },
			{ title: "Beancount docs: Trading with Beancount", url: "https://beancount.github.io/docs/trading_with_beancount/" },
			{ title: "Beancount docs: Fetching prices", url: "https://beancount.github.io/docs/fetching_prices_in_beancount/" },
		],
	},
	{
		key: "fireflyIii",
		name: "Firefly III",
		url: "https://www.firefly-iii.org",
		routeId: "compareFireflyIii",
		notStated: [],
		checked: "2027-01-01",
		sources: [
			{ title: "Firefly III on GitHub (licence and languages)", url: "https://github.com/firefly-iii/firefly-iii" },
			{ title: "Firefly III Data Importer on GitHub (file formats)", url: "https://github.com/firefly-iii/data-importer" },
			{ title: "Firefly III docs: Introduction", url: "https://docs.firefly-iii.org/explanation/firefly-iii/about/introduction/" },
			{ title: "Firefly III docs: What it's not", url: "https://docs.firefly-iii.org/explanation/more-information/what-its-not/" },
			{ title: "Firefly III docs: Install with Docker", url: "https://docs.firefly-iii.org/how-to/firefly-iii/installation/docker/" },
			{ title: "Firefly III docs: Self-managed server", url: "https://docs.firefly-iii.org/how-to/firefly-iii/installation/self-managed/" },
			{ title: "Firefly III docs: Upgrade with Docker", url: "https://docs.firefly-iii.org/how-to/firefly-iii/upgrade/docker/" },
			{ title: "Firefly III docs: The Data Importer", url: "https://docs.firefly-iii.org/explanation/data-importer/introduction/" },
			{ title: "Firefly III docs: Third-party bank data providers", url: "https://docs.firefly-iii.org/how-to/data-importer/import/third-party-providers/" },
			{ title: "Firefly III docs: Enable Banking", url: "https://docs.firefly-iii.org/tutorials/data-importer/eb/" },
			{ title: "Firefly III docs: Budgets", url: "https://docs.firefly-iii.org/explanation/financial-concepts/budgets/" },
			{ title: "Firefly III docs: Multi-user", url: "https://docs.firefly-iii.org/how-to/firefly-iii/features/multi-user/" },
			{ title: "Firefly III docs: Third-party apps", url: "https://docs.firefly-iii.org/references/firefly-iii/third-parties/apps/" },
			{ title: "Firefly III docs: Exporting data", url: "https://docs.firefly-iii.org/tutorials/firefly-iii/exporting-data/" },
		],
	},
	{
		key: "ghostfolio",
		name: "Ghostfolio",
		url: "https://ghostfol.io",
		routeId: "compareGhostfolio",
		sharesBankSync: true,
		notStated: [],
		checked: "2027-01-01",
		sources: [
			{ title: "Ghostfolio on GitHub (licence, install and upgrade)", url: "https://github.com/ghostfolio/ghostfolio" },
			{ title: "Ghostfolio on GitHub: portfolio risk rules", url: "https://github.com/ghostfolio/ghostfolio/tree/main/apps/api/src/models/rules" },
			{ title: "Ghostfolio on GitHub: Changelog (shared access)", url: "https://github.com/ghostfolio/ghostfolio/blob/main/CHANGELOG.md" },
			{ title: "Ghostfolio: Features", url: "https://ghostfol.io/en/features" },
			{ title: "Ghostfolio: Frequently asked questions", url: "https://ghostfol.io/en/faq" },
			{ title: "Ghostfolio: Self-hosting questions", url: "https://ghostfol.io/en/faq/self-hosting" },
			{ title: "Ghostfolio: Cloud questions (Android app)", url: "https://ghostfol.io/en/faq/saas" },
		],
	},
	{
		key: "sure",
		name: "Sure",
		url: "https://sure.am",
		routeId: "compareSure",
		notStated: [],
		checked: "2027-01-01",
		sources: [
			{ title: "Sure on GitHub (licence, README and languages)", url: "https://github.com/we-promise/sure" },
			{ title: "Sure on GitHub: Releases", url: "https://github.com/we-promise/sure/releases" },
			{ title: "Sure on GitHub: Hosting with Docker", url: "https://github.com/we-promise/sure/blob/main/docs/hosting/docker.md" },
			{ title: "Sure on GitHub: Sure Clients", url: "https://github.com/we-promise/sure/blob/main/docs/clients.md" },
			{ title: "Sure docs: Providers overview", url: "https://docs.sure.am/providers/overview" },
			{ title: "Sure docs: Enable Banking", url: "https://docs.sure.am/providers/enable-banking" },
			{ title: "Sure docs: Lunch Flow", url: "https://docs.sure.am/providers/lunchflow" },
			{ title: "Sure docs: Budgets", url: "https://docs.sure.am/guides/app-features/budgets" },
			{ title: "Sure docs: Managing investment accounts", url: "https://docs.sure.am/guides/key-concepts/investment-accounts" },
			{ title: "Sure docs: Market data providers", url: "https://docs.sure.am/providers/market-data" },
			{ title: "Sure docs: Family Sharing", url: "https://docs.sure.am/guides/app-features/family-sharing" },
			{ title: "Sure docs: CSV imports", url: "https://docs.sure.am/guides/app-features/csv-imports" },
			{ title: "Sure docs: Settings (data exports)", url: "https://docs.sure.am/guides/app-features/settings" },
		],
	},
]

/** The copy key of WonderMoney's own entry under `lp.selfHostedApps.apps`. */
export const SELF_HOSTED_WONDERMONEY_KEY = "wonderMoney"

/** An app on the page: one of SELF_HOSTED_COMPETITORS, or WonderMoney, which has no entry there. */
export type SelfHostedListing = Readonly<{ key: string; name: string; competitor: SelfHostedApp | null }>

/** Every app on the page, WonderMoney included, in alphabetical order. */
export function selfHostedListings(): SelfHostedListing[] {
	return [
		...SELF_HOSTED_COMPETITORS.map((app): SelfHostedListing => ({ key: app.key, name: app.name, competitor: app })),
		{ key: SELF_HOSTED_WONDERMONEY_KEY, name: "WonderMoney", competitor: null },
	].sort((a, b) => a.name.localeCompare(b.name, "en", { sensitivity: "base" }))
}

const isSharedRow = (row: SelfHostedRow): row is SharedRow => (SHARED_ROWS as ReadonlyArray<SelfHostedRow>).includes(row)

/** The copy key of a row's label: the comparison pages' for a row they share, or the page's own. */
export function selfHostedLabelKey(row: SelfHostedRow): string {
	return isSharedRow(row) ? `lp.comparison.rows.${row}.label` : `lp.${SELF_HOSTED_NS}.rows.${row}`
}

/**
 * The copy key of an app's cell: the comparison pages' own where they have the row, this page's
 * otherwise; null when the app's own pages don't settle it. WonderMoney's bank sync is the
 * comparison pages' European one, which already says what it costs, and so is Ghostfolio's, which
 * has none.
 */
export function selfHostedCellKey({ key, competitor }: SelfHostedListing, row: SelfHostedRow): string | null {
	const own = `lp.${SELF_HOSTED_NS}.apps.${key}.rows.${row}`
	if (!competitor) {
		if (row === "bankSync") return "lp.comparison.rows.europeanBanks.wonderMoney"
		return isSharedRow(row) ? `lp.comparison.rows.${row}.wonderMoney` : own
	}
	if (competitor.notStated.includes(row)) return null
	if (competitor.routeId && row === "bankSync" && competitor.sharesBankSync) {
		return `lp.${getComparison(competitor.routeId).ns}.rows.europeanBanks`
	}
	if (competitor.routeId && isSharedRow(row)) {
		const { ns, rows } = getComparison(competitor.routeId)
		if ((rows as ReadonlyArray<ComparisonRow>).includes(row)) return `lp.${ns}.rows.${row}`
	}
	return own
}

/** The oldest `checked` date (YYYY-MM-DD) among the apps. */
export function selfHostedOldestChecked(): string {
	return SELF_HOSTED_COMPETITORS.map(({ checked }) => checked).reduce((oldest, date) => (date < oldest ? date : oldest))
}
