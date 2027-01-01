/**
 * The "WonderMoney vs <competitor>" pages (`/{lang}/compare/{slug}`), drawn by
 * `src/components/pages/ComparisonPage.astro`. One entry per COMPARISON_ROUTE_IDS route.
 *
 * Copy: the shared labels and WonderMoney's column are `lp.comparison.*`; each page's own copy,
 * including the competitor's column (`rows.<row>`), is `lp.<ns>.*`, in all six locales.
 *
 * Every statement about a competitor must be read on its own site, docs, pricing page, app store
 * listing or repository (listed in `sources`) on the `checked` date, never from a third party;
 * quote its prices as it publishes them, in its currency, with the billing period. Re-check every
 * entry each quarter, and when a competitor announces a change: update the copy in all six locales
 * and bump `checked`, which the page prints. `comparisons.test.ts` fails once `checked` is more
 * than COMPARISON_STALE_AFTER_DAYS old.
 */
import { GITHUB_URL } from "./openSource"
import { COMPARISON_ROUTE_IDS, type ComparisonRouteId } from "./routes"

/**
 * A row of the comparison table, in the order the page shows them: its label and WonderMoney's
 * cell are `lp.comparison.rows.<row>`. Keep the keys: every page's copy is keyed by them.
 * `bookkeeping` is for a competitor with double-entry books: leave it out of the others' rows.
 */
export const COMPARISON_ROWS = [
	"price",
	"openSource",
	"since",
	"hosting",
	"platforms",
	"offline",
	"europeanBanks",
	"northAmericanBanks",
	"bookkeeping",
	"budgeting",
	"rules",
	"reports",
	"investments",
	"multiCurrency",
	"household",
	"importExport",
	"api",
] as const

export type ComparisonRow = (typeof COMPARISON_ROWS)[number]

/** How old `checked` may get before the tests ask for the competitor's sources to be read again. */
export const COMPARISON_STALE_AFTER_DAYS = 100

const DAY_MS = 24 * 60 * 60 * 1000

/** Whole days from `checked` (YYYY-MM-DD) to `today`, both read as UTC dates. */
export function daysSinceChecked(checked: string, today: Date): number {
	const todayUtc = Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate())
	return Math.floor((todayUtc - Date.parse(`${checked}T00:00:00Z`)) / DAY_MS)
}

/** The issue form a reader, or the competitor's team, reports a mistake on a page with. */
export const COMPARISON_CORRECTION_TEMPLATE = "comparison-correction.yml"

/** A new issue on the correction form, with the page's address filled in. */
export function comparisonCorrectionUrl(pageUrl: string): string {
	const params = new URLSearchParams({ template: COMPARISON_CORRECTION_TEMPLATE, page: pageUrl })
	return `${GITHUB_URL}/issues/new?${params.toString()}`
}

/** The rows a page shows, in table order; `rows` may list them in any order. */
function inTableOrder(rows: ReadonlyArray<ComparisonRow>): ReadonlyArray<ComparisonRow> {
	return COMPARISON_ROWS.filter((row) => rows.includes(row))
}

export type ComparisonSource = Readonly<{
	title: string
	url: string
	/**
	 * The day this page was read, when that is later than the entry's own `checked` (a row added
	 * between two full checks): the page prints it beside the link. Drop it at the next full check.
	 */
	checked?: string
}>

/**
 * The headings the roundup ("The best budgeting apps for Europe", `bestBudgetingApps.ts`) lists
 * apps under, in the order it shows them: what each app does best. A competitor's group is backed
 * by its own page: the row in ROUNDUP_GROUP_ROW must be one where it is `ahead`, and
 * `openSource` needs `openSource: true`, and `selfHostable` or, for a program that runs whole on
 * your own computer, `offline` among its `ahead` rows.
 */
export const ROUNDUP_GROUPS = ["budgetingMethod", "investments", "multiCurrency", "openSource"] as const

export type RoundupGroup = (typeof ROUNDUP_GROUPS)[number]

/** The `ahead` row a competitor needs to be listed under a group; `openSource` is backed by the fields it names instead. */
export const ROUNDUP_GROUP_ROW = {
	budgetingMethod: "budgeting",
	investments: "investments",
	multiCurrency: "multiCurrency",
} as const satisfies Record<Exclude<RoundupGroup, "openSource">, ComparisonRow>

export type Comparison = Readonly<{
	/** The translation namespace under `lp`. */
	ns: string
	/** The competitor's name as it publishes it; not translated. */
	competitor: string
	/**
	 * The rows the page shows, in table order; the competitor's cells are `lp.<ns>.rows.<row>`.
	 * A row the competitor's own pages don't settle is left out, rather than guessed.
	 */
	rows: ReadonlyArray<ComparisonRow>
	/** The rows where the competitor is ahead: every page has at least one, and its verdict says so. */
	ahead: ReadonlyArray<ComparisonRow>
	/** The day every statement about the competitor was last read on `sources` (YYYY-MM-DD). */
	checked: string
	/** The competitor's own pages the statements were read on. */
	sources: ReadonlyArray<ComparisonSource>
	/**
	 * The page prints its own trademark line, `lp.<ns>.trademark`, instead of the shared
	 * "{{name}} is a trademark of its owner": for a competitor whose own pages say otherwise.
	 */
	ownTrademarkLine?: true
	/**
	 * Whether someone living in Europe can sign up and use it, as its own `europeanBanks` and
	 * `hosting` cells say. The roundup lists no other, and says why it leaves one out.
	 */
	availableInEurope: boolean
	/** Whether the app itself is open source, as its own `openSource` cell says. */
	openSource: boolean
	/** Open source and runs on your own server, as its own `openSource` and `hosting` cells say. */
	selfHostable: boolean
	/**
	 * What the roundup lists it under (see ROUNDUP_GROUPS); null when it isn't available in Europe,
	 * has no budgets to be a budgeting app, or is made for a country or two and is on their own pages. The roundup then says why it leaves it out.
	 */
	roundupGroup: RoundupGroup | null
	/**
	 * Set when the page's price cell is too long for the roundup's table, which then prints
	 * `lp.bestBudgetingApps.apps.<ns>.price`: the same amounts, fewer of them.
	 */
	shortRoundupPrice?: true
}>

/** The translation key of the trademark line under a page's sources. */
export function comparisonTrademarkKey(comparison: Pick<Comparison, "ns" | "ownTrademarkLine">): string {
	return comparison.ownTrademarkLine ? `lp.${comparison.ns}.trademark` : "lp.comparison.trademark"
}

export const COMPARISONS = {
	compareActualBudget: {
		ns: "compareActualBudget",
		competitor: "Actual Budget",
		rows: inTableOrder([
			"price", "openSource", "since", "hosting", "platforms", "offline", "europeanBanks", "northAmericanBanks",
			"budgeting", "rules", "reports", "investments", "multiCurrency", "household", "importExport", "api",
		]),
		ahead: ["since", "offline", "reports"],
		checked: "2026-12-11",
		sources: [
			{ title: "Actual Budget on GitHub (licence, README and contributors)", url: "https://github.com/actualbudget/actual" },
			{ title: "Actual Budget blog: Roadmap for 2025", url: "https://actualbudget.org/blog/roadmap-for-2025" },
			{ title: "Actual Budget blog: Release 26.12.0", url: "https://actualbudget.org/blog/release-26.12.0" },
			{ title: "Actual Budget docs: Frequently Asked Questions", url: "https://actualbudget.org/docs/faq" },
			{ title: "Actual Budget docs: Installing Actual", url: "https://actualbudget.org/docs/install/" },
			{ title: "Actual Budget docs: Syncing across devices", url: "https://actualbudget.org/docs/getting-started/sync" },
			{ title: "Actual Budget docs: Connecting Your Bank", url: "https://actualbudget.org/docs/advanced/bank-sync" },
			{ title: "Actual Budget docs: Enable Banking", url: "https://actualbudget.org/docs/advanced/bank-sync/enable-banking" },
			{ title: "Actual Budget docs: GoCardless", url: "https://actualbudget.org/docs/advanced/bank-sync/gocardless" },
			{ title: "Actual Budget docs: Pluggy.ai", url: "https://actualbudget.org/docs/advanced/bank-sync/pluggyai" },
			{ title: "Actual Budget docs: Budgeting", url: "https://actualbudget.org/docs/budgeting/" },
			{ title: "Actual Budget docs: Rules", url: "https://actualbudget.org/docs/budgeting/rules/" },
			{ title: "Actual Budget docs: Reports", url: "https://actualbudget.org/docs/reports/" },
			{ title: "Actual Budget docs: Accounts", url: "https://actualbudget.org/docs/accounts/" },
			{ title: "Actual Budget docs: Multi-currency", url: "https://actualbudget.org/docs/budgeting/multi-currency" },
			{ title: "Actual Budget docs: Importing transactions", url: "https://actualbudget.org/docs/transactions/importing" },
			{ title: "Actual Budget docs: Migration", url: "https://actualbudget.org/docs/migration/" },
			{ title: "Actual Budget docs: Settings (export)", url: "https://actualbudget.org/docs/settings/" },
			{ title: "Actual Budget docs: API", url: "https://actualbudget.org/docs/api/" },
			{ title: "Actual Budget docs: Managing Multi-User Support", url: "https://actualbudget.org/docs/config/multi-user", checked: "2027-01-01" },
		],
		// Open source (MIT) and run on your own server, or on one device: hosting cell.
		availableInEurope: true,
		openSource: true,
		selfHostable: true,
		roundupGroup: "openSource",
	},
	compareFireflyIii: {
		ns: "compareFireflyIii",
		competitor: "Firefly III",
		// No offline row: its docs don't say how it behaves without a connection.
		rows: inTableOrder([
			"price", "openSource", "since", "hosting", "platforms", "europeanBanks", "northAmericanBanks",
			"bookkeeping", "budgeting", "rules", "reports", "investments", "multiCurrency", "household", "importExport", "api",
		]),
		ahead: ["since", "bookkeeping", "rules", "api"],
		checked: "2026-12-11",
		sources: [
			{ title: "Firefly III on GitHub (licence and contributors)", url: "https://github.com/firefly-iii/firefly-iii" },
			{ title: "Firefly III docs: Introduction", url: "https://docs.firefly-iii.org/explanation/firefly-iii/about/introduction/" },
			{ title: "Firefly III docs: Support", url: "https://docs.firefly-iii.org/explanation/support/" },
			{ title: "Firefly III docs: General FAQ", url: "https://docs.firefly-iii.org/references/faq/firefly-iii/general/" },
			{ title: "Firefly III docs: What it's not", url: "https://docs.firefly-iii.org/explanation/more-information/what-its-not/" },
			{ title: "Firefly III docs: Third-party hosting", url: "https://docs.firefly-iii.org/references/firefly-iii/third-parties/host/" },
			{ title: "Firefly III docs: Third-party apps", url: "https://docs.firefly-iii.org/references/firefly-iii/third-parties/apps/" },
			{ title: "Firefly III docs: The data importer", url: "https://docs.firefly-iii.org/explanation/data-importer/introduction/" },
			{ title: "Firefly III docs: Third-party data providers", url: "https://docs.firefly-iii.org/how-to/data-importer/import/third-party-providers/" },
			{ title: "Firefly III docs: Budgets", url: "https://docs.firefly-iii.org/explanation/financial-concepts/budgets/" },
			{ title: "Firefly III docs: Zero-based budgeting", url: "https://docs.firefly-iii.org/explanation/firefly-iii/background/zero-based-budgeting/" },
			{ title: "Firefly III docs: Rules", url: "https://docs.firefly-iii.org/how-to/firefly-iii/features/rules/" },
			{ title: "Firefly III docs: Reports", url: "https://docs.firefly-iii.org/how-to/firefly-iii/finances/reports/" },
			{ title: "Firefly III docs: Currencies", url: "https://docs.firefly-iii.org/how-to/firefly-iii/features/currencies/" },
			{ title: "Firefly III docs: Exchange rates", url: "https://docs.firefly-iii.org/explanation/financial-concepts/exchange-rates/" },
			{ title: "Firefly III docs: Exporting data", url: "https://docs.firefly-iii.org/tutorials/firefly-iii/exporting-data/" },
			{ title: "Firefly III docs: The API", url: "https://docs.firefly-iii.org/how-to/firefly-iii/features/api/" },
			{ title: "Firefly III docs: Webhooks", url: "https://docs.firefly-iii.org/how-to/firefly-iii/features/webhooks/" },
			{ title: "Firefly III docs: Multi-user", url: "https://docs.firefly-iii.org/how-to/firefly-iii/features/multi-user/", checked: "2027-01-01" },
			{ title: "Firefly III docs on GitHub: Transactions", url: "https://github.com/firefly-iii/docs/blob/main/docs/docs/explanation/financial-concepts/transactions.md", checked: "2027-01-01" },
			{ title: "Firefly III docs on GitHub: Reconciling accounts", url: "https://github.com/firefly-iii/docs/blob/main/docs/docs/how-to/firefly-iii/finances/reconcile.md", checked: "2027-01-01" },
			{ title: "Firefly III docs on GitHub: Recurring transactions", url: "https://github.com/firefly-iii/docs/blob/main/docs/docs/explanation/financial-concepts/recurring.md", checked: "2027-01-01" },
		],
		// AGPL, on your own server or a third-party host: openSource and hosting cells.
		availableInEurope: true,
		openSource: true,
		selfHostable: true,
		roundupGroup: "openSource",
	},
	compareMonarch: {
		ns: "compareMonarch",
		competitor: "Monarch Money",
		// No offline row: Monarch's pages don't say how it behaves without a connection.
		rows: inTableOrder([
			"price", "openSource", "since", "hosting", "platforms", "europeanBanks", "northAmericanBanks",
			"budgeting", "rules", "reports", "investments", "multiCurrency", "household", "importExport", "api",
		]),
		ahead: ["since", "northAmericanBanks", "rules", "reports", "investments"],
		checked: "2026-12-11",
		sources: [
			{ title: "Monarch: Pricing", url: "https://www.monarch.com/pricing" },
			{ title: "Monarch: Home page", url: "https://www.monarch.com/" },
			{ title: "Monarch: About", url: "https://www.monarch.com/about" },
			{ title: "Monarch: Monarch now available in Canada", url: "https://www.monarch.com/canada" },
			{ title: "Monarch: Mint alternative", url: "https://www.monarch.com/compare/mint-alternative" },
			{ title: "Monarch: Budgeting", url: "https://www.monarch.com/features/budgeting" },
			{ title: "Monarch: Tracking", url: "https://www.monarch.com/features/tracking" },
			{ title: "Monarch Money on the App Store", url: "https://apps.apple.com/us/app/monarch-money/id1459319842" },
			{ title: "Monarch help center: Monarch FAQs", url: "https://help.monarch.com/hc/en-us/articles/19985735202068-Monarch-FAQs" },
			{ title: "Monarch help center: Pricing", url: "https://help.monarch.com/hc/en-us/articles/9136169422996-Pricing" },
			{ title: "Monarch help center: Understanding data providers and connections", url: "https://help.monarch.com/hc/en-us/articles/33707613533972-Understanding-Data-Providers-and-Connections" },
			{ title: "Monarch help center: Using the Retail Sync extension", url: "https://help.monarch.com/hc/en-us/articles/36463599367188-Using-the-Retail-Sync-Extension" },
			{ title: "Monarch help center: Transaction rules", url: "https://help.monarch.com/hc/en-us/articles/360048393372-Transaction-Rules" },
			{ title: "Monarch help center: AI in Monarch", url: "https://help.monarch.com/hc/en-us/articles/37526856682260-AI-in-Monarch" },
			{ title: "Monarch help center: Using reports", url: "https://help.monarch.com/hc/en-us/articles/21846787088916-Using-Reports" },
			{ title: "Monarch help center: Investments in Monarch", url: "https://help.monarch.com/hc/en-us/articles/41855507661076-Investments-in-Monarch" },
			{ title: "Monarch help center: International accounts and currency", url: "https://help.monarch.com/hc/en-us/articles/360048393552-International-Accounts-and-Currency" },
			{ title: "Monarch help center: Working with a financial professional", url: "https://help.monarch.com/hc/en-us/articles/50397064205588-Working-with-a-Financial-Professional-in-Monarch" },
			{ title: "Monarch help center: Importing balances and transactions", url: "https://help.monarch.com/hc/en-us/articles/41843105489300-Importing-Balances-and-Transactions-Manually" },
			{ title: "Monarch help center: Downloading transaction or account history", url: "https://help.monarch.com/hc/en-us/articles/15526600975764-Downloading-Transaction-or-Account-History" },
			{ title: "Monarch help center: Monarch MCP connector", url: "https://help.monarch.com/hc/en-us/articles/50207234679956-Monarch-MCP-Connector" },
		],
		// "Not offered: Monarch is available in the United States and Canada": europeanBanks cell.
		availableInEurope: false,
		openSource: false,
		selfHostable: false,
		roundupGroup: null,
	},
	compareWalletBudgetbakers: {
		ns: "compareWalletBudgetbakers",
		competitor: "Wallet by BudgetBakers",
		// Every row but bookkeeping is settled by its own pages. They publish no monthly or yearly price (the help
		// center says the app shows them), so the price cell quotes only the App Store's Lifetime
		// Premium, the one in-app purchase whose name carries its period; and no list of the
		// countries its bank sync covers, so the bank rows name none.
		rows: inTableOrder([
			"price", "openSource", "since", "hosting", "platforms", "offline", "europeanBanks", "northAmericanBanks",
			"budgeting", "rules", "reports", "investments", "multiCurrency", "household", "importExport", "api",
		]),
		ahead: ["since", "offline", "europeanBanks", "northAmericanBanks", "multiCurrency"],
		checked: "2026-12-11",
		sources: [
			{ title: "BudgetBakers: Wallet", url: "https://budgetbakers.com/en/products/wallet/" },
			{ title: "BudgetBakers: Bank sync", url: "https://budgetbakers.com/en/products/wallet/features/bank-sync/" },
			{ title: "BudgetBakers: Cash flow insights", url: "https://budgetbakers.com/en/products/wallet/features/cashflow-insights/" },
			{ title: "BudgetBakers: AISP open banking", url: "https://budgetbakers.com/en/products/aisp-open-banking/" },
			{ title: "BudgetBakers: Wallet REST API", url: "https://budgetbakers.com/en/products/wallet/integrations/rest-api/" },
			{ title: "BudgetBakers: Wallet MCP", url: "https://budgetbakers.com/en/products/wallet/integrations/mcp/" },
			{ title: "BudgetBakers: About us", url: "https://budgetbakers.com/en/about-us/" },
			{ title: "BudgetBakers: Security", url: "https://budgetbakers.com/en/security/" },
			{ title: "BudgetBakers: Account information service terms (Salt Edge)", url: "https://budgetbakers.com/en/legal/budgetbakers-ais-terms/" },
			{ title: "BudgetBakers: Yodlee terms", url: "https://budgetbakers.com/en/legal/yodlee-terms/" },
			{ title: "Wallet on the App Store (Portugal)", url: "https://apps.apple.com/pt/app/wallet-daily-budget-profit/id1032467659", checked: "2027-01-01" },
			{ title: "Wallet Help Center: Everything about Premium", url: "https://support.budgetbakers.com/hc/en-us/articles/7151349344018-Everything-about-Premium" },
			{ title: "Wallet Help Center: Wallet Web App", url: "https://support.budgetbakers.com/hc/en-us/articles/7181432342034-Wallet-Web-App" },
			{ title: "Wallet Help Center: Backup measures and data loss", url: "https://support.budgetbakers.com/hc/en-us/articles/10105401036690-Backup-Measures-and-Data-Loss" },
			{ title: "Wallet Help Center: Connect, disconnect or reconnect your bank", url: "https://support.budgetbakers.com/hc/en-us/articles/7076796545554-Connect-disconnect-or-reconnect-your-bank" },
			{ title: "Wallet Help Center: Setup budgets", url: "https://support.budgetbakers.com/hc/en-us/articles/7076953735314-Setup-Budgets" },
			{ title: "Wallet Help Center: Automatic rules", url: "https://support.budgetbakers.com/hc/en-us/articles/7149319175826-Automatic-Rules" },
			{ title: "Wallet Help Center: Investments (stocks/ETF)", url: "https://support.budgetbakers.com/hc/en-us/articles/14785418453522-Investments-Stocks-ETF" },
			{ title: "Wallet Help Center: Multiple currencies and exchange rates", url: "https://support.budgetbakers.com/hc/en-us/articles/7149418777746-Multiple-Currencies-Exchange-Rates" },
			{ title: "Wallet Help Center: Everything about Group Sharing", url: "https://support.budgetbakers.com/hc/en-us/articles/7149394922002-Everything-about-Group-Sharing" },
			{ title: "Wallet Help Center: Import your transactions or files", url: "https://support.budgetbakers.com/hc/en-us/articles/7077275632274-Import-your-transactions-or-files" },
			{ title: "Wallet Help Center: How to export transactions from Wallet", url: "https://support.budgetbakers.com/hc/en-us/articles/7151606064018-How-to-export-transactions-from-Wallet" },
			{ title: "Wallet Help Center: REST API/MCP", url: "https://support.budgetbakers.com/hc/en-us/articles/10761479741586-Rest-API-MCP" },
		],
		// From a Prague company, with bank sync for European banks in Premium: since and europeanBanks cells.
		availableInEurope: true,
		openSource: false,
		selfHostable: false,
		roundupGroup: "multiCurrency",
	},
	compareYnab: {
		ns: "compareYnab",
		competitor: "YNAB",
		// YNAB's own pages settle every row but bookkeeping. The offline cell says only what its help
		// centre states, that the phone apps open plans already downloaded to the device.
		rows: inTableOrder([
			"price", "openSource", "since", "hosting", "platforms", "offline", "europeanBanks", "northAmericanBanks",
			"budgeting", "rules", "reports", "investments", "multiCurrency", "household", "importExport", "api",
		]),
		ahead: ["since", "offline", "europeanBanks", "northAmericanBanks", "budgeting"],
		checked: "2026-12-11",
		sources: [
			{ title: "YNAB: Pricing", url: "https://www.ynab.com/pricing" },
			{ title: "YNAB: Our app lineup", url: "https://www.ynab.com/apps" },
			{ title: "YNAB: Origin story timeline", url: "https://www.ynab.com/about/timeline" },
			{ title: "YNAB: Terms of Service", url: "https://www.ynab.com/terms" },
			{ title: "YNAB help: The YNAB app", url: "https://support.ynab.com/en_us/the-ynab-app-SyP94gTjkx" },
			{ title: "YNAB help: Navigating multiple plans (offline)", url: "https://support.ynab.com/en_us/navigating-multiple-plans-r1qeOvbC5" },
			{ title: "YNAB help: How Direct Import works", url: "https://support.ynab.com/en_us/how-direct-import-works-H1IGYLgnxl" },
			{ title: "YNAB help: Direct Import in Europe", url: "https://support.ynab.com/en_us/direct-import-in-europe-Syae1z_A9" },
			{ title: "YNAB help: Apple Wallet authorized bank connections", url: "https://support.ynab.com/en_us/apple-third-party-H1gE_0CRyg" },
			{ title: "YNAB help: YNAB glossary", url: "https://support.ynab.com/en_us/ynab-glossary-a-guide-BJd80SORq" },
			{ title: "YNAB help: When the month rolls over", url: "https://support.ynab.com/en_us/when-the-month-rolls-over-a-guide-rkyyd6qC9" },
			{ title: "YNAB help: Renaming rules", url: "https://support.ynab.com/en_us/how-to-rename-payees-BkotNUSyo" },
			{ title: "YNAB help: Categorizing transactions", url: "https://support.ynab.com/en_us/categorizing-transactions-a-guide-HyRl60sks" },
			{ title: "YNAB help: Account types", url: "https://support.ynab.com/en_us/account-types-an-overview-BkmGM0qCq" },
			{ title: "YNAB help: Net worth", url: "https://support.ynab.com/en_us/net-worth-BkwQO5WA5" },
			{ title: "YNAB help: How to export reflection data", url: "https://support.ynab.com/en_us/how-to-export-reflection-data-Bykou09" },
			{ title: "YNAB help: Using multiple currencies", url: "https://support.ynab.com/en_us/using-multiple-currencies-in-ynab-a-guide-SyBF6PHno" },
			{ title: "YNAB help: YNAB Together", url: "https://support.ynab.com/en_us/ynab-together-B1nS78Cki" },
			{ title: "YNAB help: File-based import", url: "https://support.ynab.com/en_us/file-based-import-a-guide-Bkj4Sszyo" },
			{ title: "YNAB help: How to export plan data", url: "https://support.ynab.com/en_us/how-to-export-plan-data-Sy_CouWA9" },
			{ title: "YNAB API", url: "https://api.ynab.com/" },
			{ title: "YNAB help: YNAB's MCP server", url: "https://support.ynab.com/en_us/mcp-S1wvNaXAMe" },
		],
		// Plaid reaches banks in 18 European countries: europeanBanks cell.
		availableInEurope: true,
		openSource: false,
		selfHostable: false,
		roundupGroup: "budgetingMethod",
	},
	compareFinary: {
		ns: "compareFinary",
		competitor: "Finary",
		// No offline row: Finary's pages don't say how it behaves without a connection. No
		// importExport row: they describe a few imports and exports, but not whether you can export
		// all your data.
		rows: inTableOrder([
			"price", "openSource", "since", "hosting", "platforms", "europeanBanks", "northAmericanBanks",
			"budgeting", "rules", "reports", "investments", "multiCurrency", "household", "api",
		]),
		ahead: ["since", "europeanBanks", "northAmericanBanks", "reports", "investments"],
		checked: "2026-12-11",
		sources: [
			{ title: "Finary: Pricing", url: "https://finary.com/en/pricing" },
			{ title: "Finary help center: Subscribe to Finary, monthly plan (French)", url: "https://help.finary.com/fr/articles/11906434-s-abonner-a-finary-abonnement-mensuel" },
			{ title: "Finary: About us", url: "https://finary.com/en/about-us" },
			{ title: "Finary: General terms of use", url: "https://finary.com/en/terms" },
			{ title: "Finary: Security", url: "https://finary.com/en/security" },
			{ title: "Finary: Track your wealth", url: "https://finary.com/en/wealth-tracking" },
			{ title: "Finary: Budget", url: "https://finary.com/en/budget" },
			{ title: "Finary: AI connector", url: "https://finary.com/en/mcp" },
			{ title: "Finary on the App Store", url: "https://apps.apple.com/fr/app/finary-patrimoine-budget/id1569413444" },
			{ title: "Finary on Google Play", url: "https://play.google.com/store/apps/details?id=com.finary.main" },
			{ title: "Finary help center: How does synchronization via Powens work?", url: "https://help.finary.com/en/articles/6519095-how-does-synchronization-via-powens-work" },
			{ title: "Finary help center: How does synchronization via Plaid work?", url: "https://help.finary.com/en/articles/11641228-how-does-synchronization-via-plaid-work" },
			{ title: "Finary help center: Limitations on adding assets with the free version", url: "https://help.finary.com/en/articles/9767248-limitations-on-adding-assets-with-the-free-version" },
			{ title: "Finary help center: Create and manage smart rules for my budget", url: "https://help.finary.com/en/articles/8998964-create-and-manage-smart-rules-for-my-budget" },
			{ title: "Finary help center: Generate a wealth statement", url: "https://help.finary.com/en/articles/7845481-generate-a-wealth-statement" },
			{ title: "Finary help center: List of available assets you can add on Finary", url: "https://help.finary.com/en/articles/6525213-list-of-available-assets-you-can-add-on-finary" },
			{ title: "Finary help center: Manage my account's default currency", url: "https://help.finary.com/en/articles/6521853-manage-my-finary-account-s-default-currency" },
			{ title: "Finary help center: Managing family members and their assets", url: "https://help.finary.com/en/articles/6521889-managing-family-members-and-their-assets" },
			{ title: "Finary help center: Separate logins per member in family mode (French)", url: "https://help.finary.com/fr/articles/11898562-identifiants-et-comptes-finary-par-membre-en-mode-famille" },
		],
		// A Paris company whose bank sync is built in for European banks: since and europeanBanks cells.
		availableInEurope: true,
		openSource: false,
		selfHostable: false,
		roundupGroup: "investments",
	},
	compareSure: {
		ns: "compareSure",
		competitor: "Sure",
		// No offline row: Sure's pages disagree on what its test mobile app does without a connection.
		// No reports row: its docs don't describe its reports.
		rows: inTableOrder([
			"price", "openSource", "since", "hosting", "platforms", "europeanBanks", "northAmericanBanks",
			"budgeting", "rules", "investments", "multiCurrency", "household", "importExport", "api",
		]),
		ahead: ["since", "europeanBanks", "northAmericanBanks", "rules", "investments", "multiCurrency", "api"],
		checked: "2026-12-11",
		// Sure's README: "'Maybe' is a trademark of Maybe Finance, Inc." and "'Sure' is not".
		ownTrademarkLine: true,
		sources: [
			{ title: "Sure on GitHub (licence, README and contributors)", url: "https://github.com/we-promise/sure" },
			{ title: "Sure on GitHub: the YNAB import, in v2026.12.31", url: "https://github.com/we-promise/sure/blob/v2026.12.31/app/models/ynab_import.rb", checked: "2027-01-01" },
			{ title: "Sure on GitHub: Releases", url: "https://github.com/we-promise/sure/releases" },
			{ title: "Sure on GitHub: Sure Clients", url: "https://github.com/we-promise/sure/blob/main/docs/clients.md" },
			{ title: "Sure on GitHub: Sure Mobile", url: "https://github.com/we-promise/sure/blob/main/mobile/README.md" },
			{ title: "Sure on GitHub: Sure Desktop (macOS)", url: "https://github.com/we-promise/sure/blob/main/desktop/README.md" },
			{ title: "Maybe Finance on GitHub: final release v0.6.0", url: "https://github.com/maybe-finance/maybe/releases/tag/v0.6.0" },
			{ title: "Sure: Pricing", url: "https://sure.am/pricing_free" },
			{ title: "Sure: Demo sign-in", url: "https://app.sure.am/sessions/new" },
			{ title: "Sure docs: Self-hosting with Docker", url: "https://docs.sure.am/self-hosting" },
			{ title: "Sure docs: Providers overview", url: "https://docs.sure.am/providers/overview" },
			{ title: "Sure docs: Enable Banking", url: "https://docs.sure.am/providers/enable-banking" },
			{ title: "Sure docs: Lunch Flow", url: "https://docs.sure.am/providers/lunchflow" },
			{ title: "Sure docs: SimpleFIN", url: "https://docs.sure.am/providers/simplefin" },
			{ title: "Sure docs: Plaid", url: "https://docs.sure.am/providers/plaid" },
			{ title: "Sure docs: Sophtron", url: "https://docs.sure.am/providers/sophtron" },
			{ title: "Sure docs: Budgets", url: "https://docs.sure.am/guides/app-features/budgets" },
			{ title: "Sure docs: Transactions (rules)", url: "https://docs.sure.am/guides/app-features/transactions" },
			{ title: "Sure docs: LLM support", url: "https://docs.sure.am/llm-support" },
			{ title: "Sure docs: Managing investment accounts", url: "https://docs.sure.am/guides/key-concepts/investment-accounts" },
			{ title: "Sure docs: Market data providers", url: "https://docs.sure.am/providers/market-data" },
			{ title: "Sure docs: FAQ (currencies)", url: "https://docs.sure.am/guides/knowledge-base/faq" },
			{ title: "Sure docs: Family Sharing", url: "https://docs.sure.am/guides/app-features/family-sharing" },
			{ title: "Sure docs: CSV imports", url: "https://docs.sure.am/guides/app-features/csv-imports" },
			{ title: "Sure docs: Settings (data exports)", url: "https://docs.sure.am/guides/app-features/settings" },
			{ title: "Sure docs: API keys", url: "https://docs.sure.am/guides/app-features/api-keys" },
			{ title: "Sure docs: Model Context Protocol", url: "https://docs.sure.am/development/mcp" },
		],
		// AGPL, on your own server or a third-party host, with Enable Banking for European banks:
		// openSource, hosting and europeanBanks cells. Listed for investments: synced brokers and exchanges.
		availableInEurope: true,
		openSource: true,
		selfHostable: true,
		roundupGroup: "investments",
	},
	compareLunchMoney: {
		ns: "compareLunchMoney",
		competitor: "Lunch Money",
		// No offline row: Lunch Money's pages don't say how it behaves without a connection.
		// Prices are the euro ones /netherlands and /pricing publish; the App Store's one in-app
		// purchase is the top of the annual range, not the price.
		rows: inTableOrder([
			"price", "openSource", "since", "hosting", "platforms", "europeanBanks", "northAmericanBanks",
			"budgeting", "rules", "reports", "investments", "multiCurrency", "household", "importExport", "api",
		]),
		ahead: ["since", "northAmericanBanks", "budgeting", "reports", "multiCurrency", "api"],
		checked: "2026-12-11",
		sources: [
			{ title: "Lunch Money: Pricing", url: "https://lunchmoney.app/pricing" },
			{ title: "Lunch Money in the Netherlands (euro pricing)", url: "https://lunchmoney.app/netherlands" },
			{ title: "Lunch Money: About", url: "https://lunchmoney.app/about" },
			{ title: "Lunch Money: Web-first", url: "https://lunchmoney.app/features/web-first" },
			{ title: "Lunch Money on the App Store", url: "https://apps.apple.com/us/app/lunch-money/id6739028463" },
			{ title: "Lunch Money on GitHub", url: "https://github.com/lunch-money" },
			{ title: "Lunch Money knowledge base: Automatic imports", url: "https://support.lunchmoney.app/guides/automatic-imports" },
			{ title: "Lunch Money knowledge base: Adding accounts", url: "https://support.lunchmoney.app/setup/accounts/adding-accounts" },
			{ title: "Lunch Money knowledge base: Migrating to Budgeting v2", url: "https://support.lunchmoney.app/migrating-to-budgeting-v2" },
			{ title: "Lunch Money knowledge base: Rules", url: "https://support.lunchmoney.app/setup/rules" },
			{ title: "Lunch Money knowledge base: Analyze", url: "https://support.lunchmoney.app/finances/analyze" },
			{ title: "Lunch Money knowledge base: Multicurrency", url: "https://support.lunchmoney.app/settings/multicurrency" },
			{ title: "Lunch Money knowledge base: Collaborators", url: "https://support.lunchmoney.app/settings/collaborators" },
			{ title: "Lunch Money knowledge base: Transactions, other features (export)", url: "https://support.lunchmoney.app/finances/transactions/other-features" },
			{ title: "Lunch Money knowledge base: Net Worth Tracker", url: "https://support.lunchmoney.app/home/net-worth" },
			{ title: "Lunch Money: Developers", url: "https://lunchmoney.app/developers" },
		],
		// Plaid for banks in 17 European countries, and its own service only: europeanBanks and
		// hosting cells. Listed for currencies: it converts more than 160.
		availableInEurope: true,
		openSource: false,
		selfHostable: false,
		roundupGroup: "multiCurrency",
	},
	compareGhostfolio: {
		ns: "compareGhostfolio",
		competitor: "Ghostfolio",
		// No offline or rules row: its pages don't say how it behaves without a connection, and it has
		// no spending transactions to sort.
		// Prices are the ones its pricing page shows, per year.
		rows: inTableOrder([
			"price", "openSource", "since", "hosting", "platforms", "europeanBanks", "northAmericanBanks",
			"budgeting", "reports", "investments", "multiCurrency", "household", "importExport", "api",
		]),
		ahead: ["since", "investments"],
		checked: "2027-01-01",
		sources: [
			{ title: "Ghostfolio on GitHub (licence, README, API and contributors)", url: "https://github.com/ghostfolio/ghostfolio" },
			{ title: "Ghostfolio on GitHub: Changelog", url: "https://github.com/ghostfolio/ghostfolio/blob/main/CHANGELOG.md" },
			{ title: "Ghostfolio on GitHub: portfolio risk rules", url: "https://github.com/ghostfolio/ghostfolio/tree/main/apps/api/src/models/rules" },
			{ title: "Ghostfolio on GitHub: the allocations page", url: "https://github.com/ghostfolio/ghostfolio/blob/main/apps/client/src/app/pages/portfolio/allocations/allocations-page.html" },
			{ title: "Ghostfolio on GitHub: the analysis page", url: "https://github.com/ghostfolio/ghostfolio/blob/main/apps/client/src/app/pages/portfolio/analysis/analysis-page.html" },
			{ title: "Ghostfolio on GitHub: the portfolio summary (cash, liabilities and net worth)", url: "https://github.com/ghostfolio/ghostfolio/blob/main/apps/client/src/app/components/portfolio-summary/portfolio-summary.component.html" },
			{ title: "Ghostfolio on GitHub: the portfolio API (what Basic leaves out in its cloud)", url: "https://github.com/ghostfolio/ghostfolio/blob/main/apps/api/src/app/endpoints/portfolio/portfolio.controller.ts" },
			{ title: "Ghostfolio on GitHub: default settings (price and exchange-rate sources)", url: "https://github.com/ghostfolio/ghostfolio/blob/main/apps/api/src/services/configuration/configuration.service.ts" },
			{ title: "Ghostfolio: Features", url: "https://ghostfol.io/en/features" },
			{ title: "Ghostfolio: Pricing", url: "https://ghostfol.io/en/pricing" },
			{ title: "Ghostfolio: About", url: "https://ghostfol.io/en/about" },
			{ title: "Ghostfolio: Frequently asked questions", url: "https://ghostfol.io/en/faq" },
			{ title: "Ghostfolio: Self-hosting questions", url: "https://ghostfol.io/en/faq/self-hosting" },
			{ title: "Ghostfolio: Cloud questions (Premium, Android app)", url: "https://ghostfol.io/en/faq/saas" },
		],
		// Someone in Europe can use it, but it lists no budgets, so the budgeting apps roundup leaves it out.
		availableInEurope: true,
		openSource: true,
		selfHostable: true,
		roundupGroup: null,
	},
	compareGnucash: {
		ns: "compareGnucash",
		competitor: "GnuCash",
		rows: inTableOrder([
			"price", "openSource", "since", "hosting", "platforms", "offline", "europeanBanks", "northAmericanBanks",
			"bookkeeping", "budgeting", "rules", "reports", "investments", "multiCurrency", "household", "importExport", "api",
		]),
		ahead: ["since", "offline", "bookkeeping", "reports", "multiCurrency"],
		checked: "2027-01-01",
		sources: [
			{ title: "GnuCash", url: "https://www.gnucash.org/" },
			{ title: "GnuCash: Features", url: "https://www.gnucash.org/features.phtml" },
			{ title: "GnuCash: News (releases)", url: "https://www.gnucash.org/news.phtml" },
			{ title: "GnuCash on GitHub: Licence", url: "https://github.com/Gnucash/gnucash/blob/stable/LICENSE" },
			{ title: "GnuCash on GitHub: the command-line tool", url: "https://github.com/Gnucash/gnucash/blob/stable/gnucash/gnucash-cli.cpp" },
			{ title: "GnuCash guide: Storing your financial data", url: "https://www.gnucash.org/docs/v5/C/gnucash-guide/basics-files1.html" },
			{ title: "GnuCash guide: Creating a Budget", url: "https://www.gnucash.org/docs/v5/C/gnucash-guide/budget_creation1.html" },
			{ title: "GnuCash guide: Budget Reporting", url: "https://www.gnucash.org/docs/v5/C/gnucash-guide/budget_reporting1.html" },
			{ title: "GnuCash guide: Setting Share Price", url: "https://www.gnucash.org/docs/v5/C/gnucash-guide/invest-stockprice1.html" },
			{ title: "GnuCash guide: Multiple Currencies", url: "https://www.gnucash.org/docs/v5/C/gnucash-guide/currency_concepts1.html" },
			{ title: "GnuCash guide: Trading Accounts", url: "https://www.gnucash.org/docs/v5/C/gnucash-guide/currency_trading_accts.html" },
			{ title: "GnuCash guide: Standard Reports", url: "https://www.gnucash.org/docs/v5/C/gnucash-guide/rpt_standardrpts.html" },
			{ title: "GnuCash guide: Saved Reports Configurations", url: "https://www.gnucash.org/docs/v5/C/gnucash-guide/rpt_savedconfigsinfo.html" },
			{ title: "GnuCash manual: Importing Transactions from Files", url: "https://www.gnucash.org/docs/v5/C/gnucash-manual/trans-import.html" },
			{ title: "GnuCash manual: Exporting Transactions", url: "https://www.gnucash.org/docs/v5/C/gnucash-manual/trans-export.html" },
			{ title: "GnuCash manual: Online Banking Setup (protocols and countries)", url: "https://www.gnucash.org/docs/v5/C/gnucash-manual/tools-on-line-banking.html" },
			{ title: "GnuCash manual: Setting Up the Quote Retrieval", url: "https://www.gnucash.org/docs/v5/C/gnucash-manual/finance-quote.html" },
			{ title: "GnuCash manual: Reports Listed By Class (cost basis)", url: "https://www.gnucash.org/docs/v5/C/gnucash-manual/report-classes.html" },
			{ title: "GnuCash wiki: FAQ (phones, several users)", url: "https://wiki.gnucash.org/wiki/FAQ" },
			{ title: "GnuCash wiki: AqBanking", url: "https://wiki.gnucash.org/wiki/AqBanking" },
			{ title: "GnuCash wiki: Online-Banking (in German)", url: "https://wiki.gnucash.org/wiki/De/Online-Banking" },
			{ title: "GnuCash wiki: OFX Direct Connect", url: "https://wiki.gnucash.org/wiki/Setting_up_OFXDirectConnect" },
			{ title: "GnuCash wiki: Online Quotes", url: "https://wiki.gnucash.org/wiki/Online_Quotes" },
			{ title: "GnuCash wiki: Budgets (envelopes)", url: "https://wiki.gnucash.org/wiki/Budgets" },
			{ title: "GnuCash wiki: Python Bindings", url: "https://wiki.gnucash.org/wiki/Python_Bindings" },
		],
		// A desktop program: nothing to run on a server, so the self-hosted comparison leaves it out of its
		// table. Listed for open source: GNU GPL, and it runs whole on your own computer (offline).
		availableInEurope: true,
		openSource: true,
		selfHostable: false,
		roundupGroup: "openSource",
	},
	compareToshl: {
		ns: "compareToshl",
		competitor: "Toshl",
		// No offline row: its pages don't say how it behaves without a connection. Its support site refuses
		// automated reading, so nothing here rests on it. Older posts on its blog give lower prices than its
		// pricing page and its US store listings, which agree; its Portuguese App Store page differs.
		rows: inTableOrder([
			"price", "openSource", "since", "hosting", "platforms", "europeanBanks", "northAmericanBanks",
			"budgeting", "rules", "reports", "investments", "multiCurrency", "household", "importExport", "api",
		]),
		ahead: ["since", "europeanBanks", "northAmericanBanks", "budgeting", "multiCurrency"],
		checked: "2027-01-01",
		sources: [
			{ title: "Toshl: Pricing (plans, trial and file formats)", url: "https://toshl.com/pricing/" },
			{ title: "Toshl on the US App Store (prices, brokers and platforms)", url: "https://apps.apple.com/us/app/toshl-finance-budget-planner/id921590251" },
			{ title: "Toshl on the Portuguese App Store (prices)", url: "https://apps.apple.com/pt/app/toshl-finance/id921590251" },
			{ title: "Toshl on Google Play (prices)", url: "https://play.google.com/store/apps/details?id=com.thirdframestudios.android.expensoor" },
			{ title: "Toshl: Bank connections (list by country)", url: "https://toshl.com/bank-connections/" },
			{ title: "Toshl: Budgeting", url: "https://toshl.com/budgeting/" },
			{ title: "Toshl: Currencies", url: "https://toshl.com/currencies/" },
			{ title: "Toshl: Terms of Service (Toshl Inc. and its Slovenian subsidiary)", url: "https://toshl.com/terms/" },
			{ title: "Toshl blog: Press kit (history)", url: "https://toshl.com/blog/toshl-finance-press-kit/" },
			{ title: "Toshl blog: Frequently Asked Questions (banks, tablets, several people, API, languages)", url: "https://toshl.com/blog/frequently-asked-questions-faq/" },
			{ title: "Toshl blog: How to Set Up Your Finances with Bank Connections", url: "https://toshl.com/blog/how-to-set-up-your-finances-with-bank-connections-web-app/" },
			{ title: "Toshl blog: How to Set Up Your Budgets", url: "https://toshl.com/blog/how-to-set-up-your-budgets-and-control-your-spending-web-app/" },
			{ title: "Toshl blog: Spending Categories That Learn from You", url: "https://toshl.com/blog/spending-categories-that-learn-from-you/" },
			{ title: "Toshl blog: The River Flow Graph", url: "https://toshl.com/blog/the-river-flow-graph-how-your-money-flows-each-month-web-app/" },
			{ title: "Toshl blog: Financial Planning (estimates and net worth, in Pro)", url: "https://toshl.com/blog/financial-planning-web-app/" },
			{ title: "Toshl blog: Email Reports and File Exports", url: "https://toshl.com/blog/email-reports-file-exports-and-the-unbearable-lightness-of-being-informed/" },
			{ title: "Toshl blog: How to Import Financial Data", url: "https://toshl.com/blog/how-to-import-financial-data-web-app/" },
			{ title: "Toshl Developer: API documentation", url: "https://developer.toshl.com/docs/" },
		],
		// Bank sync for more than 30 European countries: europeanBanks cell. Listed for currencies: it
		// converts about 200 (its own pages say from "almost 200" to "300+").
		availableInEurope: true,
		openSource: false,
		selfHostable: false,
		roundupGroup: "multiCurrency",
		shortRoundupPrice: true,
	},
	compareSpendee: {
		ns: "compareSpendee",
		competitor: "Spendee",
		// No offline row: its pages don't say how it behaves without a connection. Bank sync covers the
		// countries of its bank list, 31 of them European, not the higher count its About page gives.
		// Its pricing page and the US App Store give different monthly prices: the cell quotes the first.
		// Its Apple Watch app is from version 6.0.15, 5 December 2026, in the App Store's release notes.
		// Its YNAB page, which still says there is none, is out of date.
		rows: inTableOrder([
			"price", "openSource", "since", "hosting", "platforms", "europeanBanks", "northAmericanBanks",
			"budgeting", "rules", "reports", "investments", "multiCurrency", "household", "importExport", "api",
		]),
		ahead: ["since", "europeanBanks", "northAmericanBanks", "multiCurrency"],
		checked: "2027-01-01",
		sources: [
			{ title: "Spendee: Pricing (United States)", url: "https://www.spendee.com/pricing/" },
			{ title: "Spendee: Pricing (Germany)", url: "https://www.spendee.com/de/preise/" },
			{ title: "Spendee: Pricing (Portugal)", url: "https://www.spendee.com/pt/precos/" },
			{ title: "Spendee Help: Is Spendee free?", url: "https://www.spendee.com/help/is-spendee-free/" },
			{ title: "Spendee Help: Lifetime Premium", url: "https://www.spendee.com/help/lifetime-premium/" },
			{ title: "Spendee: About (history)", url: "https://www.spendee.com/about/" },
			{ title: "Spendee: Terms of use", url: "https://www.spendee.com/terms-of-use/" },
			{ title: "Spendee Help: Security (hosting)", url: "https://www.spendee.com/help/security/" },
			{ title: "Spendee on the US App Store (platforms, Apple Watch, languages and Apple Pay)", url: "https://apps.apple.com/us/app/spendee-budget-expenses/id635861140" },
			{ title: "Spendee on Google Play (Google Wallet)", url: "https://play.google.com/store/apps/details?id=com.cleevio.spendee" },
			{ title: "Spendee: Banks by country", url: "https://www.spendee.com/banks/" },
			{ title: "Spendee Help: Anti-money laundering law", url: "https://www.spendee.com/help/anti-money-laundering/" },
			{ title: "Spendee Help: Budgets", url: "https://www.spendee.com/help/budgets/" },
			{ title: "Spendee Help: Automatic categorization", url: "https://www.spendee.com/help/automatic-categorization/" },
			{ title: "Spendee Help: All Wallets Overview", url: "https://www.spendee.com/help/all-wallets-overview/" },
			{ title: "Spendee Help: Currency and exchange rate", url: "https://www.spendee.com/help/currency-exchange-rate/" },
			{ title: "Spendee Help: Shared wallets", url: "https://www.spendee.com/help/shared-wallets/" },
			{ title: "Spendee Help: Import transactions", url: "https://www.spendee.com/help/import-transactions/" },
			{ title: "Spendee Help: Export data", url: "https://www.spendee.com/help/export-data/" },
		],
		// Bank sync for 31 European countries: europeanBanks cell. Listed for currencies: each wallet
		// has its own, and a transaction can use a rate you set.
		availableInEurope: true,
		openSource: false,
		selfHostable: false,
		roundupGroup: "multiCurrency",
		shortRoundupPrice: true,
	},
	compareFinanzguru: {
		ns: "compareFinanzguru",
		competitor: "Finanzguru",
		// No offline or multiCurrency row: its pages say nothing about either. Price, banks, platforms
		// and budgets are also its column on the Germany page, which prints these cells. Its site gives
		// one price for Plus; the App Store lists several, and its help says it tests others.
		rows: inTableOrder([
			"price", "openSource", "since", "hosting", "platforms", "europeanBanks",
			"budgeting", "rules", "reports", "investments", "household", "importExport", "api",
		]),
		ahead: ["since", "europeanBanks"],
		checked: "2027-01-01",
		sources: [
			{ title: "Finanzguru: Free version, Plus and features (in German)", url: "https://finanzguru.de/" },
			{ title: "Finanzguru help: What Plus adds (in German)", url: "https://hilfe.finanzguru.de/de/articles/1509506" },
			{ title: "Finanzguru: Bank status (names of banks, in German)", url: "https://finanzguru.de/status" },
			{ title: "Finanzguru: Security (where it's available, hosting, Macs, in German)", url: "https://finanzguru.de/sicherheit" },
			{ title: "Finanzguru: Privacy policy (data centre, in German)", url: "https://finanzguru.de/datenschutz" },
			{ title: "Finanzguru: Terms (transfers, in German)", url: "https://finanzguru.de/agb" },
			{ title: "Finanzguru: Press (since 2017, in German)", url: "https://finanzguru.de/presse" },
			{ title: "Finanzguru: Legal notice (company, in German)", url: "https://finanzguru.de/impressum" },
			{ title: "Finanzguru on the German App Store (features, languages)", url: "https://apps.apple.com/de/app/finanzguru-konten-vertr%C3%A4ge/id1214803607" },
			{ title: "Finanzguru on Google Play (contracts, insurance advice)", url: "https://play.google.com/store/apps/details?id=de.dwins.financeguru" },
			{ title: "Finanzguru help: Linking accounts (in German)", url: "https://hilfe.finanzguru.de/de/articles/1558594" },
			{ title: "Finanzguru help: Approving bank access again (in German)", url: "https://hilfe.finanzguru.de/de/articles/1491970" },
			{ title: "Finanzguru help: Banks in Austria (in German)", url: "https://hilfe.finanzguru.de/de/articles/1558338" },
			{ title: "Finanzguru help: Use on a Mac (in German)", url: "https://hilfe.finanzguru.de/de/articles/11678786" },
			{ title: "Finanzguru help: How budgets work (in German)", url: "https://hilfe.finanzguru.de/de/articles/1527874" },
			{ title: "Finanzguru help: Setting up a budget (in German)", url: "https://hilfe.finanzguru.de/de/articles/1527426" },
			{ title: "Finanzguru help: What is left until your next salary (in German)", url: "https://hilfe.finanzguru.de/de/articles/1535426" },
			{ title: "Finanzguru help: Changing a category (in German)", url: "https://hilfe.finanzguru.de/de/articles/1332930" },
			{ title: "Finanzguru help: Your own categories (in German)", url: "https://hilfe.finanzguru.de/de/articles/1333186" },
			{ title: "Finanzguru help: Splitting a transaction (in German)", url: "https://hilfe.finanzguru.de/de/articles/1333634" },
			{ title: "Finanzguru help: Creating an analysis (in German)", url: "https://hilfe.finanzguru.de/de/articles/1518146" },
			{ title: "Finanzguru help: Net worth over time (in German)", url: "https://hilfe.finanzguru.de/de/articles/1518466" },
			{ title: "Finanzguru help: Investment accounts in analyses (in German)", url: "https://hilfe.finanzguru.de/de/articles/3130498" },
			{ title: "Finanzguru help: Joint accounts (in German)", url: "https://hilfe.finanzguru.de/de/articles/1333698" },
			{ title: "Finanzguru help: Several devices (in German)", url: "https://hilfe.finanzguru.de/de/articles/1516738" },
			{ title: "Finanzguru help: Excel export, and no import (in German)", url: "https://hilfe.finanzguru.de/de/articles/1491650" },
		],
		// Made for Germany, with the larger Austrian banks: the Germany page lists it, the roundup doesn't.
		availableInEurope: true,
		openSource: false,
		selfHostable: false,
		roundupGroup: null,
	},
	compareBankin: {
		ns: "compareBankin",
		competitor: "Bankin'",
		// No offline or multiCurrency row: its pages say nothing about either. Its blog and its help
		// centre refuse automated reading, so nothing here rests on them. Price, banks, platforms and
		// budgets are also its column on the France page, which prints these cells. Its two store
		// listings disagree on the countries (four or five), so the cell gives no number.
		rows: inTableOrder([
			"price", "openSource", "since", "hosting", "platforms", "europeanBanks",
			"budgeting", "rules", "reports", "investments", "household", "importExport", "api",
		]),
		ahead: ["since", "europeanBanks"],
		checked: "2027-01-01",
		sources: [
			{ title: "Bankin': Plus and Pro (in French)", url: "https://bankin.com/fr/pluspro.html" },
			{ title: "Bankin': Terms of use (free services, its website, transfers, source code, in French)", url: "https://bankin.com/fr/cgu.html" },
			{ title: "Bankin': Commitments (history, servers, in French)", url: "https://bankin.com/fr/nos-engagements.html" },
			{ title: "Bankin': Legal notice (company, hosting, in French)", url: "https://bankin.com/public/cgu/cgu-ml.html" },
			{ title: "Bankin' on the French App Store (prices, banks, features)", url: "https://apps.apple.com/fr/app/bankin-g%C3%A9rer-son-budget/id447040033" },
			{ title: "Bankin' on Google Play (ads, cashback, countries)", url: "https://play.google.com/store/apps/details?id=com.bankeen" },
		],
		// Made for France, with banks in a few other countries: the France page lists it, the roundup doesn't.
		availableInEurope: true,
		openSource: false,
		selfHostable: false,
		roundupGroup: null,
	},
} as const satisfies Record<ComparisonRouteId, Comparison>

export function getComparison(routeId: ComparisonRouteId): Comparison {
	return COMPARISONS[routeId]
}

export { COMPARISON_ROUTE_IDS, type ComparisonRouteId }
